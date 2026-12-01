import { describe, it, expect } from 'vitest'
import { buildAdvanceHTML, type AdvancePrintData } from '../advanceHtml'

const base: AdvancePrintData = {
  advanceNumber: 'NY-ADV-2026-0006',
  employeeName: 'Nadia Saleh',
  currencyCode: 'IQD',
  amount: 900000,
  statusLabel: 'Issued',
  purpose: 'Site fuel for the generator',
  projectLabel: 'BA-6639-2024 — PSI enhancement',
  costCenterLabel: 'CC1 · Site',
  cashboxName: 'Main Cashbox',
  createdAt: '2026-11-20T08:00:00Z',
  submittedAt: '2026-11-20T08:05:00Z',
  approvedAt: '2026-11-21T09:00:00Z',
  issuedAt: '2026-11-22T10:00:00Z',
  settledAmount: 300000,
  returnedAmount: 100000,
  outstandingAmount: 500000,
  companyName: 'Nishtimani Yakam',
}

describe('buildAdvanceHTML', () => {
  it('prints the number, employee, company, status and the amount in the advance currency', () => {
    const html = buildAdvanceHTML(base)
    expect(html).toContain('NY-ADV-2026-0006')
    expect(html).toContain('Nadia Saleh')
    expect(html).toContain('Nishtimani Yakam')
    expect(html).toContain('Issued')
    expect(html).toContain('900,000.00 IQD')
    expect(html).toContain('Site fuel for the generator')
    expect(html).toContain('BA-6639-2024 — PSI enhancement')
    expect(html).toContain('Main Cashbox')
    expect(html).toContain('CC1 · Site')
  })

  it('shows settled, returned and outstanding once the cash was issued', () => {
    const html = buildAdvanceHTML(base)
    expect(html).toContain('Settled')
    expect(html).toContain('300,000.00 IQD')
    expect(html).toContain('Returned')
    expect(html).toContain('100,000.00 IQD')
    expect(html).toContain('Outstanding')
    expect(html).toContain('500,000.00 IQD')
  })

  it('shows no balance rows for a request that has not been paid out yet', () => {
    const html = buildAdvanceHTML({
      ...base,
      statusLabel: 'Pending Approval',
      issuedAt: null,
      approvedAt: null,
      settledAmount: 0,
      returnedAmount: 0,
      outstandingAmount: 900000,
    })
    expect(html).not.toContain('Outstanding')
    expect(html).not.toContain('>Settled<')
    expect(html).toContain('Advance amount')
  })

  it('shows no balance rows when the balance is not known (a view that does not carry it)', () => {
    const html = buildAdvanceHTML({ ...base, outstandingAmount: null })
    expect(html).not.toContain('Outstanding')
  })

  it('leaves out the project, cost center and cashbox rows when there are none, and dashes the empty reason', () => {
    const html = buildAdvanceHTML({
      ...base,
      projectLabel: null,
      costCenterLabel: undefined,
      cashboxName: '',
      purpose: null,
    })
    expect(html).not.toContain('>Project<')
    expect(html).not.toContain('>Cost center<')
    expect(html).not.toContain('>Paid from cashbox<')
    expect(html).toMatch(/>Reason<\/td>\s*<td[^>]*>—<\/td>/)
  })

  it('dashes the dates that have not happened', () => {
    const html = buildAdvanceHTML({ ...base, approvedAt: null, issuedAt: null, submittedAt: null })
    expect(html.match(/>—</g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('has the three signature lines', () => {
    const html = buildAdvanceHTML(base)
    expect(html).toContain('Requested By')
    expect(html).toContain('Approved By')
    expect(html).toContain('Cash Received By')
  })

  it('uses the static Inter fonts from our own site, not a Google import (playbook #68)', () => {
    const html = buildAdvanceHTML(base)
    expect(html).toContain('/fonts/inter-latin-400-normal.woff2')
    expect(html).not.toContain('fonts.googleapis.com')
  })

  it('escapes every piece of text it prints (playbook #54)', () => {
    const evil = '<img src=x onerror=alert(1)>'
    const html = buildAdvanceHTML({
      ...base,
      advanceNumber: evil,
      employeeName: evil,
      statusLabel: evil,
      purpose: evil,
      projectLabel: evil,
      costCenterLabel: evil,
      cashboxName: evil,
      companyName: evil,
    })
    expect(html).not.toContain('<img src=x')
    expect(html).not.toMatch(/onerror=alert\(1\)>/)
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
})
