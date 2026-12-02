// The figures at the top of a project's Bidding Stage tab (the shared project-tab frame, playbook #139): how many bid files there are,
// how big they are together, when the last one was added and which areas still have none. They count only the areas the viewer may
// open: Commercial Bid and Cost Analysis are pricing material and are kept from a technical-only member (lib/bidPackageTabs.ts), so
// their files must not show up in a total either.

export interface BidFileLike {
  bidType: string
  sizeBytes: number | null
  createdAt: string
  title: string | null
  filename: string
}

export interface BidFileSummary {
  /** Files in the areas the viewer may open. */
  count: number
  /** How many areas the viewer may open. */
  areas: number
  sizeBytes: number
  /** The newest file, or null when there is none. */
  last: { createdAt: string; name: string } | null
  /** Areas the viewer may open that hold no file yet, in the order they were given. */
  emptyKinds: string[]
}

const time = (iso: string): number => {
  const n = Date.parse(iso)
  return Number.isFinite(n) ? n : 0
}

export function summariseBidFiles(
  files: readonly BidFileLike[],
  visibleKinds: readonly string[],
): BidFileSummary {
  const seen = new Set(visibleKinds)
  const inView = files.filter((f) => seen.has(f.bidType))
  let last: BidFileLike | null = null
  for (const f of inView) if (last === null || time(f.createdAt) > time(last.createdAt)) last = f
  const withFiles = new Set(inView.map((f) => f.bidType))
  return {
    count: inView.length,
    areas: visibleKinds.length,
    sizeBytes: inView.reduce(
      (s, f) => s + (Number.isFinite(f.sizeBytes) ? (f.sizeBytes ?? 0) : 0),
      0,
    ),
    last: last ? { createdAt: last.createdAt, name: last.title ?? last.filename } : null,
    emptyKinds: visibleKinds.filter((k) => !withFiles.has(k)),
  }
}

/** A size as people read it: bytes, KB with one decimal, MB with one decimal. */
export function formatBidBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
