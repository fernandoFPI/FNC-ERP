// The Activity tab of a project invoice (playbook #199). It used to print the database action word ("Update") and the first three
// stored values ("status: issued"); now each entry is a sentence in the viewer's language with its details under it: what an
// edit changed, what a payment was, why an invoice was rejected or voided. The gateway sends kinds and plain data
// (`invoiceActivity`); the words are here, so the tab follows the language switch.
import React from 'react'
import { useQuery } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useIsRtl } from '../../i18n'
import { INVOICE_ACTIVITY_QUERY } from '../../graphql/projects'
import type { InvoiceActivityQuery, InvoiceActivityQueryVariables } from '../../graphql/generated'
import { formatDateTime, dateTimeAttr } from '../../lib/dateTime'
import { formatCurrency } from '../../lib/format'
import {
  describeEdit,
  isActivityKind,
  parseData,
  retentionText,
  shorten,
  variantOf,
  type EditRow,
} from '../../lib/invoiceActivity'

interface Props {
  invoiceId: string
}

const text = (v: unknown): string | null =>
  v === null || v === undefined || String(v).trim() === '' ? null : String(v)

export function InvoiceActivity({ invoiceId }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const rtl = useIsRtl()
  const arrow = rtl ? '←' : '→'
  const { data, loading, error } = useQuery<InvoiceActivityQuery, InvoiceActivityQueryVariables>(
    INVOICE_ACTIVITY_QUERY,
    { variables: { invoiceId }, skip: !invoiceId, fetchPolicy: 'cache-and-network' },
  )

  const dot: Record<string, string> = {
    default: theme.accent,
    success: theme.success,
    warning: theme.warning,
    danger: theme.danger,
  }

  const k = (key: string, values?: Record<string, unknown>) => t(`proj.invActivity.${key}`, values)
  const money = (amount: unknown, currency: unknown) =>
    formatCurrency(String(amount ?? '0'), text(currency) ?? '')
  const none = k('none')
  const empty = k('empty')
  const fieldName = (field: string) => k(`field_${field}`)
  const fromTo = (from: string | null, to: string | null, missing: string) =>
    `${from === null ? missing : shorten(from)} ${arrow} ${to === null ? missing : shorten(to)}`

  const editLine = (row: EditRow, currency: string | null): string => {
    switch (row.type) {
      case 'field': {
        const show = (v: string | null) => (row.field === 'retention_pct' ? retentionText(v) : v)
        return `${fieldName(row.field)}: ${fromTo(show(row.from), show(row.to), empty)}`
      }
      case 'total':
        return `${k(`total_${row.field}`)}: ${fromTo(money(row.from, currency), money(row.to, currency), empty)}`
      case 'lineAdded':
        return k('lineAdded', {
          description: shorten(row.line.description),
          qty: row.line.qty,
          unitCost: row.line.unitCost,
        })
      case 'lineRemoved':
        return k('lineRemoved', { description: shorten(row.line.description) })
      case 'lineChanged':
        return k('lineChanged', {
          description: shorten(row.description),
          changes: row.changes
            .map((c) => `${k(`change_${c.what}`)} ${fromTo(c.from, c.to, empty)}`)
            .join('; '),
        })
      case 'more':
        return k(`more_${row.kind}`, { n: row.n })
    }
  }

  const entries = (data?.invoiceActivity ?? []).map((e) => {
    const d = parseData(e.data)
    const kind = isActivityKind(e.kind) ? e.kind : 'other'
    let title = ''
    let lines: string[] = []
    let block: string | null = null // free text a person wrote (a reason, a note): shown as written, line breaks kept
    const note = text(d.note)
    switch (kind) {
      case 'created': {
        const sources = Array.isArray(d.sourceNumbers)
          ? (d.sourceNumbers as unknown[]).map(String)
          : []
        title = d.retentionInvoice === true ? k('createdRetention') : k('created')
        if (sources.length > 0) lines = [k('retentionSources', { numbers: sources.join(', ') })]
        break
      }
      case 'submitted':
        title = k('submitted')
        break
      case 'approved':
        title = k('approved')
        break
      case 'issued':
        title = k('issued')
        break
      case 'cancelled':
        title = k('cancelled')
        break
      case 'voided':
        title = k('voided')
        block = text(d.reason)
        break
      case 'rejected': {
        title = k('rejected')
        block = text(d.reason)
        const l = Number(d.linesFlagged ?? 0)
        const h = Number(d.headerFieldsFlagged ?? 0)
        if (l > 0 || h > 0) lines = [k('flagged', { lines: l, fields: h })]
        break
      }
      case 'edited': {
        title = k('edited')
        lines = describeEdit(d).map((row) => editLine(row, text(d.currencyCode)))
        break
      }
      case 'payment': {
        title = k('payment', { amount: money(d.amount, d.currencyCode) })
        const parts = [
          text(d.paymentDate) ? k('paidOn', { date: String(d.paymentDate) }) : null,
          text(d.method) ? k('method', { method: String(d.method) }) : null,
          text(d.reference) ? k('reference', { reference: String(d.reference) }) : null,
        ].filter((p): p is string => p !== null)
        if (parts.length > 0) lines = [parts.join(' · ')]
        block = text(d.notes)
        break
      }
      case 'bank_account': {
        const from = text(d.from)
        const to = text(d.to)
        if (d.correction === true) {
          title = k('bankCorrected')
          block = text(d.reason)
        } else {
          title =
            from === null ? k('bankChosen') : to === null ? k('bankRemoved') : k('bankChanged')
          lines = [fromTo(from, to, none)]
        }
        break
      }
      case 'payment_type': {
        title = k('paymentType')
        const name = (v: unknown) => (text(v) ? k(`paymentType_${String(v)}`) : none)
        lines = [`${name(d.from)} ${arrow} ${name(d.to)}`]
        break
      }
      case 'attachment_set':
        title = k('attachmentSet')
        break
      case 'attachment_removed':
        title = k('attachmentRemoved')
        break
      case 'retention_billed':
        title = k('retentionBilled', { number: String(d.invoiceNumber ?? '') })
        lines = [k('retentionBilledAmount', { amount: money(d.amount, d.currencyCode) })]
        break
      case 'flag_confirmed': {
        title = k('flagConfirmed')
        lines =
          d.target === 'header'
            ? [k('flagHeader', { field: fieldName(String(d.field ?? '')) })]
            : [
                k('flagLine', {
                  number: String(d.lineNumber ?? ''),
                  description: shorten(text(d.description) ?? ''),
                }),
              ]
        break
      }
      default:
        title = k('other', {
          action: String(d.action ?? '')
            .replace(/_/g, ' ')
            .toLowerCase(),
        })
    }
    return { id: e.id, kind, title, lines, block, note, at: e.at, user: e.userName }
  })

  if (error && !data) {
    return (
      <p
        role="alert"
        style={{ color: theme.danger, fontSize: '13px', textAlign: 'center', padding: '24px 0' }}
      >
        {t('ui.timeline.loadFailed')}
      </p>
    )
  }
  if (loading && !data) {
    return (
      <div style={{ padding: '8px 0' }} aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="skeleton"
            style={{ height: 38, borderRadius: 8, marginBottom: 14 }}
          />
        ))}
      </div>
    )
  }
  if (entries.length === 0) {
    return (
      <p
        style={{
          color: theme.textSecondary,
          fontSize: '13px',
          textAlign: 'center',
          padding: '24px 0',
        }}
      >
        {t('ui.timeline.noActivityYet')}
      </p>
    )
  }

  return (
    <ol aria-label={k('title')} style={{ listStyle: 'none', margin: 0, padding: '8px 0' }}>
      {entries.map((e, i) => {
        const color = dot[variantOf(e.kind)]
        return (
          <li
            key={e.id}
            data-kind={e.kind}
            style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                flexShrink: 0,
                width: 10,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: color,
                  marginTop: 4,
                  boxShadow: `0 0 6px ${color}44`,
                }}
              />
              {i < entries.length - 1 && (
                <span
                  aria-hidden="true"
                  style={{
                    width: 1,
                    flex: 1,
                    background: theme.border,
                    marginTop: 4,
                    minHeight: 24,
                  }}
                />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0, paddingBottom: i < entries.length - 1 ? 20 : 0 }}>
              <p
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: theme.textPrimary,
                  margin: '0 0 2px',
                }}
              >
                {e.title}
              </p>
              {e.lines.length > 0 && (
                <ul style={{ margin: '2px 0 4px', padding: 0, listStyle: 'none' }}>
                  {e.lines.map((line, n) => (
                    <li
                      key={n}
                      style={{
                        fontSize: 12.5,
                        color: theme.textSecondary,
                        lineHeight: 1.5,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {line}
                    </li>
                  ))}
                </ul>
              )}
              {e.block && (
                <p
                  style={{
                    fontSize: 12.5,
                    color: theme.textPrimary,
                    margin: '2px 0 4px',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    borderInlineStart: `2px solid ${theme.border}`,
                    paddingInlineStart: 10,
                  }}
                >
                  {e.block}
                </p>
              )}
              {e.note && (
                <p
                  style={{
                    fontSize: 12.5,
                    color: theme.textSecondary,
                    margin: '2px 0 4px',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {k('note', { note: e.note })}
                </p>
              )}
              <p style={{ fontSize: 12, color: theme.textSecondary, margin: 0 }}>
                {e.user ? `${e.user} · ` : ''}
                <time dateTime={dateTimeAttr(e.at)}>{formatDateTime(e.at)}</time>
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
