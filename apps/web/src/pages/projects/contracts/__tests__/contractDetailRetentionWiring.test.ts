// ContractDetail (no render harness: it is a page with a dozen queries) is the only place the web creates an invoice, so the
// retention the wizard collected has to reach the mutation (playbook #195). Pinned at the source, by the call's own text.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = __dirname
const read = (rel: string) => readFileSync(resolve(dir, rel), 'utf8').replace(/\r\n/g, '\n')

describe('ContractDetail: retention goes with the invoice', () => {
  const src = read('../ContractDetail.tsx')
  const call = src.slice(
    src.indexOf('await createInvoice({'),
    src.indexOf('await createInvoice({') + 1500,
  )

  it("sends the wizard's retention in the create input", () => {
    expect(call).toContain('retentionPct: result.retention_pct,')
  })

  it('sends it inside the input object, beside the other invoice settings', () => {
    const input = call.slice(call.indexOf('input: {'))
    expect(input.indexOf('retentionPct: result.retention_pct')).toBeGreaterThan(
      input.indexOf('whtRate: result.wht_rate'),
    )
  })

  it('the contract form no longer asks for a retention percentage, only for the days after the project closes', () => {
    const form = read('../ContractForm.tsx')
    expect(/retentionPct|retention_pct/.test(form)).toBe(false)
    expect(form).toContain('retentionDueDays')
    expect(form).toContain('parseRetentionDaysText(form.retentionDueDays)')
    // an unusable figure stops the save instead of being sent
    expect(form).toContain('if (retentionDueDays === undefined) return')
  })
})
