// ProjectDetail.tsx is a 36,000-line page with no render harness, so how it mounts the Bid pricing panel (Bidding tab)
// and the planned-dates editor (Overview) is pinned here at the source; the pieces themselves are tested in
// components/projects/__tests__/BidPricingPanel.test.tsx and PlannedDatesEditor.test.tsx (playbook #188).
// The checks are booleans with a message on purpose: `expect(src).toContain(...)` would print the whole file when it fails.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs
  .readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')
  .replace(/\r\n/g, '\n')
const squash = (s: string) => s.replace(/\s+/g, ' ')

const between = (from: string, to: string) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a + from.length)
  expect(a, `anchor not found: ${from}`).toBeGreaterThan(-1)
  expect(b, `anchor not found: ${to}`).toBeGreaterThan(a)
  return squash(src.slice(a, b))
}

describe('the Bid pricing panel on the Bidding tab', () => {
  const block = between(
    '{/* ── Bidding tab ── */}',
    "{key === 'bidding' && id && (\n                  <BiddingTab",
  )

  it('is mounted above the Bidding tab, for this project', () => {
    expect(block.includes('<BidPricingPanel projectId={id}'), 'panel with the project id').toBe(
      true,
    )
  })

  it('is hidden from a plain technical member, as the Commercial bid is (it is pricing material)', () => {
    expect(
      block.includes("(isAdmin || projectRole !== 'technical')"),
      'technical members do not see it',
    ).toBe(true)
  })

  it('may be edited by whoever may edit the Bidding tab, no more', () => {
    expect(block.includes('canEdit={canEdit.bidding}'), 'edit right of the Bidding tab').toBe(true)
  })

  it('is labelled with the project currency, not a fixed one', () => {
    expect(
      block.includes("String(p.projectValueCurrency ?? p.budgetCurrency ?? 'IQD')"),
      'project currency',
    ).toBe(true)
  })

  it('is given the project the page already holds, so a save refreshes it without another request', () => {
    expect(block.includes('project={p}'), 'project passed').toBe(true)
  })
})

describe('the planned dates on the Overview', () => {
  const block = between(
    "{infoRow(t('proj.detail.completionDate'), fmtDate(p.plannedEndDate))}",
    "{infoRow(t('proj.detail.projectManager2')",
  )

  it('sit under the Start date and Completion date rows of the Project Information card', () => {
    expect(block.includes('<PlannedDatesEditor projectId={p.id}'), 'editor under the rows').toBe(
      true,
    )
    expect(block.includes('startDate={p.plannedStartDate}'), 'start date').toBe(true)
    expect(block.includes('endDate={p.plannedEndDate}'), 'end date').toBe(true)
  })

  it('may be changed by an administrator, a holder of projects.edit or the project manager', () => {
    expect(block.includes('canEdit={isAdmin || isPM}'), 'edit right').toBe(true)
  })
})

describe('the imports', () => {
  it('bring both components in', () => {
    expect(
      src.includes(
        "import { BidPricingPanel } from '../../../components/projects/BidPricingPanel'",
      ),
    ).toBe(true)
    expect(
      src.includes(
        "import { PlannedDatesEditor } from '../../../components/projects/PlannedDatesEditor'",
      ),
    ).toBe(true)
  })
})
