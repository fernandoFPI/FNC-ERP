// ProjectDetail.tsx has no render harness, so how the page gives the Contract Management tab the right to attach contract files
// (playbook #193) is pinned here at the source. Booleans with a message on purpose: `expect(src).toContain(...)` would print
// the whole file when it fails.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')
const norm = (s: string) => s.replace(/\s+/g, ' ')

describe('the page gives the Contract Management tab the right to change files', () => {
  it('works it out from the PROJECT role (the commercial team) and not from the page-wide projects.edit', () => {
    expect(
      norm(src).includes("contracts: cap.can('contracts', 'edit'),"),
      'canEdit has a contracts entry from the capability resolver',
    ).toBe(true)
  })

  it('passes it to the tab as canEditFiles', () => {
    const at = src.indexOf('<ContractManagementTab')
    expect(at, 'the tab is drawn').toBeGreaterThan(-1)
    const block = norm(src.slice(at, src.indexOf('/>', at + 1200) + 2))
    expect(
      block.includes('canEditFiles={canEdit.contracts}'),
      'canEditFiles comes from canEdit.contracts',
    ).toBe(true)
  })
})
