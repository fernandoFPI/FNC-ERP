import { esc } from './htmlEscape'
import { INTER_FONT_FACES } from './documentFonts'

// The printed form of an employee advance (a request for cash that is paid out and later settled).
// Every value is database or typed text, so each one goes through esc() (playbook #54).

export interface AdvancePrintData {
  advanceNumber: string
  employeeName: string
  currencyCode: string
  amount: number
  /** Display-ready status name (advanceStatusLabel), not the raw code. */
  statusLabel: string
  purpose?: string | null
  /** "CODE — Project name"; empty when the advance is not tied to a project. */
  projectLabel?: string | null
  costCenterLabel?: string | null
  /** The cashbox the cash left, once it has been issued. */
  cashboxName?: string | null
  createdAt?: string | null
  submittedAt?: string | null
  approvedAt?: string | null
  issuedAt?: string | null
  settledAmount?: number | null
  returnedAmount?: number | null
  outstandingAmount?: number | null
  companyName?: string | null
}

function fmt(n: number, currency: string): string {
  return (
    new Intl.NumberFormat('en-IQ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      n,
    ) +
    ' ' +
    currency
  )
}

function fmtDate(d?: string | null): string {
  if (!d) return '—'
  try {
    return new Date(d).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    })
  } catch {
    return d
  }
}

const hasNumber = (n: number | null | undefined): n is number =>
  typeof n === 'number' && Number.isFinite(n)

export function buildAdvanceHTML(a: AdvancePrintData): string {
  const ccy = a.currencyCode

  // Settlement figures only mean something once cash was paid out; a request still waiting shows none.
  const outstanding = a.issuedAt && hasNumber(a.outstandingAmount) ? a.outstandingAmount : null

  const balanceRows =
    outstanding !== null
      ? `
      <tr>
        <td style="padding:8px 16px;font-size:13px;color:#555">Settled</td>
        <td style="padding:8px 16px;font-size:13px;text-align:right;font-family:monospace;color:#555">${esc(fmt(a.settledAmount ?? 0, ccy))}</td>
      </tr>
      <tr>
        <td style="padding:8px 16px;font-size:13px;color:#555">Returned</td>
        <td style="padding:8px 16px;font-size:13px;text-align:right;font-family:monospace;color:#555">${esc(fmt(a.returnedAmount ?? 0, ccy))}</td>
      </tr>
      <tr style="border-top:1px solid #d1d5db">
        <td style="padding:8px 16px;font-size:13px;font-weight:600;color:#1a3c5e">Outstanding</td>
        <td style="padding:8px 16px;font-size:13px;font-weight:600;text-align:right;font-family:monospace;color:#1a3c5e">${esc(fmt(outstanding, ccy))}</td>
      </tr>`
      : ''

  const detailRow = (label: string, value: string | null | undefined): string =>
    value
      ? `
        <tr>
          <td style="padding:6px 0;font-size:11px;color:#888;width:140px;vertical-align:top">${label}</td>
          <td style="padding:6px 0;font-size:12px;font-weight:600">${esc(value)}</td>
        </tr>`
      : ''

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Advance ${esc(a.advanceNumber)}</title>
  <style>
    ${INTER_FONT_FACES}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Inter', Arial, sans-serif; font-size: 13px; color: #1a1a1a; line-height: 1.5; background: white; }
    .page { padding: 40px; max-width: 900px; margin: 0 auto; }
    @media print {
      .page { padding: 20px; max-width: 100%; }
      @page { size: A4; margin: 15mm; }
    }
  </style>
</head>
<body>
<div class="page">

  <!-- Header -->
  <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:24px;border-bottom:3px solid #1a3c5e;margin-bottom:32px">
    <div>
      <div style="font-size:22px;font-weight:700;color:#1a3c5e;margin-bottom:4px">${esc(a.companyName ?? '')}</div>
    </div>
    <div style="text-align:right">
      <div style="font-size:24px;font-weight:700;color:#1a3c5e;text-transform:uppercase;letter-spacing:2px">Employee Advance</div>
      <div style="font-size:15px;font-family:monospace;color:#1a3c5e;margin-top:4px;font-weight:600">${esc(a.advanceNumber)}</div>
      <div style="margin-top:6px;display:flex;justify-content:flex-end">
        <div style="display:inline-block;padding:3px 10px;border-radius:4px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;background:#1a3c5e18;color:#1a3c5e;border:1px solid #1a3c5e40">${esc(a.statusLabel)}</div>
      </div>
    </div>
  </div>

  <!-- Meta grid -->
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:32px">
    <div>
      <div style="font-size:10px;font-weight:600;color:#888;text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px">Employee</div>
      <div style="font-size:15px;font-weight:600;color:#1a1a1a">${esc(a.employeeName)}</div>
    </div>
    <div style="text-align:right">
      <table style="width:100%;border-collapse:collapse">
        <tr>
          <td style="padding:4px 0;font-size:11px;color:#888">Requested</td>
          <td style="padding:4px 0;font-size:12px;font-weight:600;text-align:right">${esc(fmtDate(a.createdAt))}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;font-size:11px;color:#888">Submitted</td>
          <td style="padding:4px 0;font-size:12px;text-align:right;color:#555">${esc(fmtDate(a.submittedAt))}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;font-size:11px;color:#888">Approved</td>
          <td style="padding:4px 0;font-size:12px;text-align:right;color:#555">${esc(fmtDate(a.approvedAt))}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;font-size:11px;color:#888">Cash issued</td>
          <td style="padding:4px 0;font-size:12px;text-align:right;color:#555">${esc(fmtDate(a.issuedAt))}</td>
        </tr>
      </table>
    </div>
  </div>

  <!-- Details -->
  <table style="width:100%;border-collapse:collapse;margin-bottom:24px;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb">
    ${detailRow('Project', a.projectLabel)}
    ${detailRow('Cost center', a.costCenterLabel)}
    ${detailRow('Paid from cashbox', a.cashboxName)}
    <tr>
      <td style="padding:6px 0;font-size:11px;color:#888;width:140px;vertical-align:top">Reason</td>
      <td style="padding:6px 0;font-size:12px;white-space:pre-wrap">${a.purpose ? esc(a.purpose) : '—'}</td>
    </tr>
  </table>

  <!-- Amount -->
  <div style="display:flex;justify-content:flex-end;margin-bottom:48px">
    <table style="border-collapse:collapse;min-width:320px">
      <tr style="border-top:2px solid #1a3c5e;background:#f8f9fa">
        <td style="padding:10px 16px;font-size:14px;font-weight:700;color:#1a3c5e">Advance amount</td>
        <td style="padding:10px 16px;font-size:14px;font-weight:700;text-align:right;font-family:monospace;color:#1a3c5e">${esc(fmt(a.amount, ccy))}</td>
      </tr>${balanceRows}
    </table>
  </div>

  <!-- Signatures -->
  <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:32px;margin-bottom:32px">
    <div>
      <div style="border-bottom:1px solid #1a1a1a;height:48px"></div>
      <div style="font-size:11px;color:#888;margin-top:6px">Requested By — Signature &amp; Date</div>
    </div>
    <div>
      <div style="border-bottom:1px solid #1a1a1a;height:48px"></div>
      <div style="font-size:11px;color:#888;margin-top:6px">Approved By — Signature &amp; Date</div>
    </div>
    <div>
      <div style="border-bottom:1px solid #1a1a1a;height:48px"></div>
      <div style="font-size:11px;color:#888;margin-top:6px">Cash Received By — Signature &amp; Date</div>
    </div>
  </div>

  <!-- Footer -->
  <div style="border-top:1px solid #e5e7eb;padding-top:16px;display:flex;justify-content:space-between;font-size:11px;color:#888">
    <div>${esc(a.companyName ?? '')} — ${esc(a.advanceNumber)}</div>
    <div>Generated ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
  </div>

</div>
</body>
</html>`
}
