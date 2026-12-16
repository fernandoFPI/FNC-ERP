// First and last day of a calendar month as plain YYYY-MM-DD dates, read from the LOCAL year, month and day.
//
// The Journal Entries page used `date.toISOString().slice(0, 10)`. That converts local midnight to UTC first, so in
// any time zone ahead of UTC (Baghdad is UTC+3) 2026-12-01 00:00 became "2026-11-30": "this month" read Nov 30 to
// Dec 30, and an entry dated the 31st or the 1st landed in the wrong month and the wrong KPI card (playbook #187).
// A date with no time has no zone, so it is built from the numbers, never through UTC.

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** YYYY-MM-DD of a Date's local year, month and day. */
export function localIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The calendar month `offsetMonths` away from `now` (0 = this month, -1 = last month). */
export function monthBounds(
  offsetMonths: number,
  now: Date = new Date(),
): { from: string; to: string } {
  const first = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1)
  const last = new Date(now.getFullYear(), now.getMonth() + offsetMonths + 1, 0)
  return { from: localIsoDate(first), to: localIsoDate(last) }
}
