// Minimal parser for the INSERT statements of a phpMyAdmin / mysqldump .sql file.
// Used by the legacy PO import (import-legacy-projects-pos.ts). Reads the dump as data only;
// nothing in it is executed. No data is embedded in the repo -- the dump path is a CLI argument.

export interface DumpTable {
  cols: string[]
  rows: (string | null)[][]
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  '0': '\0',
  b: '\b',
  Z: '\x1a',
}

/** Parse "(..),(..),...;" starting at s[i] (the first "("). Returns rows and the index after ";". */
function parseValueList(s: string, start: number): { rows: (string | null)[][]; next: number } {
  const rows: (string | null)[][] = []
  const n = s.length
  let i = start
  for (;;) {
    while (i < n && ' \n\r\t,'.includes(s[i] as string)) i++
    if (i >= n || s[i] === ';') return { rows, next: i + 1 }
    if (s[i] !== '(') throw new Error(`dump parse error near: ${s.slice(i, i + 60)}`)
    i++
    const row: (string | null)[] = []
    for (;;) {
      while (' \n\r\t'.includes(s[i] as string)) i++
      if (s[i] === "'") {
        i++
        let out = ''
        for (;;) {
          // jump to the next quote or backslash
          let j = i
          while (j < n && s[j] !== "'" && s[j] !== '\\') j++
          out += s.slice(i, j)
          i = j
          if (s[i] === '\\') {
            const e = s[i + 1] as string
            out += ESCAPES[e] ?? e
            i += 2
          } else if (s[i] === "'") {
            if (s[i + 1] === "'") {
              out += "'"
              i += 2
            } else {
              i++
              break
            }
          } else {
            throw new Error('unterminated string in dump')
          }
        }
        row.push(out)
      } else {
        let j = i
        while (s[j] !== ',' && s[j] !== ')') j++
        const tok = s.slice(i, j).trim()
        row.push(tok.toUpperCase() === 'NULL' ? null : tok)
        i = j
      }
      if (s[i] === ',') {
        i++
        continue
      }
      if (s[i] === ')') {
        i++
        break
      }
      throw new Error(`dump parse error near: ${s.slice(i, i + 60)}`)
    }
    rows.push(row)
  }
}

export function parseDumpTables(sql: string, tables: string[]): Record<string, DumpTable> {
  const out: Record<string, DumpTable> = {}
  for (const t of tables) {
    const re = new RegExp('INSERT INTO `' + t + '` \\(([^)]*)\\) VALUES\\s*', 'g')
    let cols: string[] | null = null
    const rows: (string | null)[][] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(sql)) !== null) {
      cols ??= (m[1] as string).split(',').map((c) => c.trim().replace(/`/g, ''))
      const { rows: r, next } = parseValueList(sql, m.index + m[0].length)
      for (const x of r) rows.push(x)
      re.lastIndex = next
    }
    if (!cols) throw new Error(`no INSERT statements found for table ${t}`)
    out[t] = { cols, rows }
  }
  return out
}

export function toObjects(t: DumpTable): Record<string, string | null>[] {
  return t.rows.map((r) => {
    const o: Record<string, string | null> = {}
    t.cols.forEach((c, i) => {
      o[c] = r[i] ?? null
    })
    return o
  })
}
