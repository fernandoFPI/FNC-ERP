import { beforeEach, describe, expect, it, vi } from 'vitest'

// The job is a thin loop around flushSpool (tested in packages/storage). These tests
// cover what the job itself decides: when it writes to the job-run history, and that
// an outage is reported once, not once a minute.
vi.mock('@fnc-erp/db', () => ({ pool: { query: vi.fn() }, recordCompletedJobRun: vi.fn() }))
vi.mock('@fnc-erp/storage', () => ({ flushSpool: vi.fn() }))
vi.mock('@fnc-erp/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return { createServiceLogger: () => log }
})

import { resetSpoolSyncState, syncFileSpool, type SpoolSyncDeps } from '../src/jobs/file-spool-sync.js'

type Flush = SpoolSyncDeps['flush']
type FlushResult = Awaited<ReturnType<Flush>>

function makeDeps(results: FlushResult[]): SpoolSyncDeps & { record: ReturnType<typeof vi.fn> } {
  const queue = [...results]
  let clock = 1_000
  return {
    flush: vi.fn(async () => {
      const next = queue.shift()
      if (!next) throw new Error('unexpected extra run')
      return next
    }) as unknown as Flush,
    contentTypeFor: vi.fn(async () => null),
    record: vi.fn(async () => undefined),
    now: () => (clock += 10),
  }
}

const nothing: FlushResult = { waiting: 0, moved: 0, failed: 0, reachable: true }
const copied = (n: number): FlushResult => ({ waiting: n, moved: n, failed: 0, reachable: true })
const down = (n: number): FlushResult => ({ waiting: n, moved: 0, failed: 0, reachable: false })

beforeEach(() => resetSpoolSyncState())

describe('the spool sync job', () => {
  it('an empty spool writes nothing anywhere', async () => {
    const deps = makeDeps([nothing, nothing])
    await syncFileSpool(deps)
    await syncFileSpool(deps)
    expect(deps.record).not.toHaveBeenCalled()
  })

  it('records a successful run when files were copied', async () => {
    const deps = makeDeps([copied(3)])
    await syncFileSpool(deps)
    expect(deps.record).toHaveBeenCalledTimes(1)
    const [status, , meta, error] = deps.record.mock.calls[0] as unknown[]
    expect(status).toBe('success')
    expect(meta).toEqual({ waiting: 3, moved: 3, failed: 0 })
    expect(error).toBeUndefined()
  })

  it('records "partial" when some files could not be copied, naming how many', async () => {
    const deps = makeDeps([{ waiting: 3, moved: 2, failed: 1, reachable: true }])
    await syncFileSpool(deps)
    const [status, , meta, error] = deps.record.mock.calls[0] as unknown[]
    expect(status).toBe('partial')
    expect(meta).toEqual({ waiting: 3, moved: 2, failed: 1 })
    expect(error).toBe('1 file(s) not copied')
  })

  it('records an outage ONCE, however many minutes it lasts', async () => {
    const deps = makeDeps([down(4), down(4), down(5), down(5)])
    for (let i = 0; i < 4; i += 1) await syncFileSpool(deps)
    expect(deps.record).toHaveBeenCalledTimes(1)
    const [status, , , error] = deps.record.mock.calls[0] as unknown[]
    expect(status).toBe('failed')
    expect(error).toBe('file storage unreachable')
  })

  it('records a new outage after the provider came back and went away again', async () => {
    const deps = makeDeps([down(2), copied(2), down(1)])
    await syncFileSpool(deps) // outage 1
    await syncFileSpool(deps) // recovered
    await syncFileSpool(deps) // outage 2
    const statuses = deps.record.mock.calls.map((c) => (c as unknown[])[0])
    expect(statuses).toEqual(['failed', 'success', 'failed'])
  })

  it('an empty spool also ends an outage (everything was deleted or copied elsewhere)', async () => {
    const deps = makeDeps([down(1), nothing, down(1)])
    await syncFileSpool(deps)
    await syncFileSpool(deps)
    await syncFileSpool(deps)
    expect(deps.record).toHaveBeenCalledTimes(2)
  })

  it('a failure to write the job-run history never stops the job', async () => {
    const deps = makeDeps([copied(1)])
    deps.record.mockRejectedValueOnce(new Error('db down'))
    await expect(syncFileSpool(deps)).resolves.toMatchObject({ moved: 1 })
  })

  it('hands the content-type lookup to the copy', async () => {
    const deps = makeDeps([nothing])
    await syncFileSpool(deps)
    const options = (deps.flush as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      contentTypeFor: unknown
    }
    expect(options.contentTypeFor).toBe(deps.contentTypeFor)
  })
})
