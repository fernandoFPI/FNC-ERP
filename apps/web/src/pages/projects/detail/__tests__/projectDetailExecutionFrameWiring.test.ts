// How the Execution tab uses the shared project-tab frame (playbook #134). The behaviour is tested by rendering the real tab in
// ExecutionTab.test.tsx; what only the SOURCE can say is pinned here: which lists remember their filter and under which key, that the
// read-only register has no main action, and that the old per-section headers and Add buttons are gone.
// The checks are booleans with a message on purpose: `expect(src).toContain(...)` would print the whole file when it fails.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')
const count = (needle: string) => src.split(needle).length - 1
const between = (from: string, to: string) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a + from.length)
  expect(a, `anchor not found: ${from}`).toBeGreaterThan(-1)
  expect(b, `anchor not found: ${to}`).toBeGreaterThan(a)
  return src.slice(a, b)
}

describe('the Execution tab frame', () => {
  it("keeps each list's status filter for the browser tab under its own key, per project", () => {
    for (const k of ['rfis', 'si', 'itps', 'irs', 'ncrs', 'hse']) {
      expect(
        src.includes('useStatusFilter(`project-exec-' + k + ':${projectId}`)'),
        `the ${k} list remembers its filter`,
      ).toBe(true)
    }
  })

  it('gives the read-only IFC Drawing Register no main action (its drawings are made on the engineering tab)', () => {
    const actions = between('const execActions', 'const execAction =')
    expect(actions.includes('ifc_drawings')).toBe(false)
    expect(
      src.includes('const execAction = isEditable ?'),
      'no action without the edit right',
    ).toBe(true)
  })

  it("has one main action per editable section, each opening that section's own form", () => {
    const actions = between('const execActions', 'const execAction =')
    const pairs: [string, string][] = [
      ['rfis', 'openRfiCreate'],
      ['site_instructions', 'openSICreate'],
      ['itps', 'openITPCreate'],
      ['irs', 'openIRCreate'],
      ['ncrs', 'openNCRCreate'],
      ['hse', 'openHSECreate'],
      ['daily_reports', 'openDailyReportCreate'],
    ]
    for (const [key, opener] of pairs) {
      const line = actions.split('\n').find((l) => l.trim().startsWith(`${key}:`)) ?? ''
      expect(line.includes(`onClick: ${opener}`), `${key} opens ${opener}`).toBe(true)
    }
  })

  it('no longer draws a title-and-Add header inside any section', () => {
    expect(src.includes('execSectionHeader'), 'the shared section header is gone').toBe(false)
    // each opener is now used by the header's action map only (and defined once)
    for (const opener of [
      'openRfiCreate',
      'openSICreate',
      'openITPCreate',
      'openIRCreate',
      'openNCRCreate',
      'openHSECreate',
      'openDailyReportCreate',
    ]) {
      expect(count(opener), `${opener}: its definition and the header action`).toBe(2)
    }
  })

  it('turns the five record lists into lines that open', () => {
    expect(count('{...recHead(r.id)}'), 'RFIs, site instructions, requests, NCRs, HSE').toBe(5)
    expect(
      count("display: isRecOpen(r.id) ? 'flex' : 'none'"),
      'five bodies and five footers',
    ).toBe(10)
  })

  it('draws the lists from the filtered rows, never from the whole list', () => {
    for (const shown of [
      'shownRfis',
      'shownSis',
      'shownItps',
      'shownIrs',
      'shownNcrs',
      'shownHse',
    ]) {
      expect(count(`{${shown}.map((r) => (`), `${shown} is what the list draws`).toBe(1)
    }
    for (const whole of [
      'rfis',
      'siteInstructions',
      'itps',
      'inspectionRequests',
      'ncrs',
      'filteredHSE',
    ]) {
      expect(count(`{${whole}.map((r) => (`), `${whole} is no longer drawn directly`).toBe(0)
    }
  })

  it('uses the shared tabs, the totals and a filter row, and no longer its own tab buttons', () => {
    expect(src.includes('<ExecutionHeader summary={execSummary}')).toBe(true)
    expect(src.includes('<ProjectSectionTabs')).toBe(true)
    expect(src.includes('EXEC_SUB_TABS.map((tx) => navBtn')).toBe(false)
    expect(src.includes('QA_SUB_TABS.map((tx) => navBtn')).toBe(false)
  })

  it('stops a click on the permit status select from opening the record around it', () => {
    const select = between('value={r.ptwStatus}', 'onChange={(e) => { onUpdateHSE')
    expect(select.includes('e.stopPropagation()')).toBe(true)
  })
})
