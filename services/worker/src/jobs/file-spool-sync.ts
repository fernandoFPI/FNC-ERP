import { pool, recordCompletedJobRun } from '@fnc-erp/db'
import { flushSpool, type FlushOptions, type FlushResult } from '@fnc-erp/storage'
import { createServiceLogger } from '@fnc-erp/logger'

const log = createServiceLogger('worker').child({ job: 'file-spool-sync' })

// Copies files that were kept on the server's disk while the storage provider was
// unreachable (packages/storage spool) back to the bucket, once it answers again.
// Runs every minute; with an empty spool it costs one directory read and writes
// nothing anywhere. The copy itself, and the rule that a file leaves the disk only
// after the bucket confirms it, live in flushSpool.

export interface SpoolSyncDeps {
  flush: (options: FlushOptions) => Promise<FlushResult>
  contentTypeFor: (fileKey: string) => Promise<string | null>
  record: (
    status: 'success' | 'partial' | 'failed',
    durationMs: number,
    meta: Record<string, unknown>,
    errorMsg?: string,
  ) => Promise<void>
  now: () => number
}

// Whether the last run that had something to do ended with the provider
// unreachable. The job-run history and the log get one entry when the state
// changes, not one every minute for the length of an outage.
let reportedDown = false
let downSince = 0

export function resetSpoolSyncState(): void {
  reportedDown = false
  downSince = 0
}

const defaultDeps: SpoolSyncDeps = {
  flush: (options) => flushSpool(options),
  contentTypeFor: async (fileKey) => {
    const r = await pool.query<{ mime_type: string }>(
      `SELECT mime_type FROM files WHERE file_key = $1 LIMIT 1`,
      [fileKey],
    )
    return r.rows[0]?.mime_type ?? null
  },
  record: (status, durationMs, meta, errorMsg) =>
    recordCompletedJobRun('file-spool-sync', status, durationMs, meta, errorMsg),
  now: () => Date.now(),
}

export async function syncFileSpool(deps: SpoolSyncDeps = defaultDeps): Promise<FlushResult> {
  const t0 = deps.now()
  const result = await deps.flush({ contentTypeFor: deps.contentTypeFor })
  if (result.waiting === 0) {
    reportedDown = false
    return result
  }

  const durationMs = deps.now() - t0
  const meta = { waiting: result.waiting, moved: result.moved, failed: result.failed }

  if (!result.reachable) {
    if (!reportedDown) {
      reportedDown = true
      downSince = t0
      log.warn(
        { waiting: result.waiting },
        'file storage is unreachable: uploaded files are waiting on the server disk',
      )
      await deps
        .record('failed', durationMs, meta, 'file storage unreachable')
        .catch(() => undefined)
    }
    return result
  }

  if (reportedDown) {
    reportedDown = false
    log.info(
      { waiting: result.waiting, downForMs: t0 - downSince },
      'file storage is reachable again: copying the waiting files',
    )
  }

  if (result.moved > 0 || result.failed > 0) {
    const status = result.failed > 0 ? 'partial' : 'success'
    log.info(meta, 'file spool run finished')
    await deps
      .record(
        status,
        durationMs,
        meta,
        result.failed > 0 ? `${result.failed} file(s) not copied` : undefined,
      )
      .catch(() => undefined)
  }
  return result
}
