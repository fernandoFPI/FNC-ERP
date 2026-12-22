// ProjectDetail has no render harness (a 36,000-line page), so how it hands the retention rights to the Contract Management tab is
// pinned at the source (playbook #196): who sees the Retention section, and who may issue the retention invoice.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const src = readFileSync(resolve(__dirname, '../ProjectDetail.tsx'), 'utf8').replace(/\r\n/g, '\n')
const mount = src.slice(
  src.indexOf('<ContractManagementTab'),
  src.indexOf('<ContractManagementTab') + 1400,
)

describe('ProjectDetail: the retention rights it gives the contract tab', () => {
  it('the section is for whoever may see invoices', () => {
    expect(mount).toContain("canViewRetention={can('projects.invoices.view')}")
  })

  it('issuing the retention invoice is for whoever may edit invoices', () => {
    expect(mount).toContain("canIssueRetention={can('projects.invoices.edit')}")
  })

  it('the section tab is only added when the viewer may see it', () => {
    expect(src).toContain('...(canViewRetention')
    expect(src).toContain("section === 'retention' && canViewRetention")
  })

  it('the contract form sends the days (empty = none) and holds Save back for an unusable figure', () => {
    expect(src).toContain('retentionDueDays: parseRetentionDaysText(cForm.retentionDueDays),')
    // compared without whitespace: the formatter wraps this condition over several lines
    expect(src.replace(/\s+/g, '')).toContain('Number(cForm.contractValue)>0&&retentionDaysValid')
  })
})
