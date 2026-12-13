import { useState } from 'react'
import { useMutation } from '@apollo/client'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  ACCEPT_FACTORY_JOB_INVOICE_MUTATION,
  ISSUE_FACTORY_JOB_INVOICE_MUTATION,
  REJECT_FACTORY_JOB_INVOICE_MUTATION,
  SET_FACTORY_JOB_INVOICE_MARKUP_MUTATION,
  SET_FACTORY_JOB_INVOICE_TOTALS_MUTATION,
  type FactoryJobInvoiceData,
} from '../../../graphql/factoryJobs'
import { useToastStore } from '../../../store/toastStore'
import { useTheme } from '../../../theme/ThemeContext'
import { ActionButton } from '../../../components/ui/ActionButton'
import { Badge, type BadgeVariant } from '../../../components/ui/Badge'
import { Card } from '../../../components/ui/Card'
import { ChipButton } from '../../../components/ui/ChipButton'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { Input } from '../../../components/ui/Input'
import { Modal } from '../../../components/ui/Modal'
import { Table, type Column } from '../../../components/ui/Table'
import { Textarea } from '../../../components/ui/Textarea'

type InvoiceLine = FactoryJobInvoiceData['lines'][number]

const STATUS_VARIANT: Record<string, BadgeVariant> = {
  draft: 'warning',
  issued: 'info',
  accepted: 'success',
}

// What a percentage box accepts: 0 to 100 with at most four decimals, the same rule the server enforces.
export function markupProblem(text: string): boolean {
  const v = text.trim()
  return !/^\d{1,3}(\.\d{1,4})?$/.test(v) || Number(v) > 100
}

// What a final-total box accepts: a number with at most four decimals, never below that currency's cost (the server enforces the same).
export function totalProblem(text: string, cost: string): 'empty' | 'format' | 'below' | null {
  const v = text.trim()
  if (v === '') return 'empty'
  if (!/^\d{1,16}(\.\d{1,4})?$/.test(v)) return 'format'
  return Number(v) < Number(cost) ? 'below' : null
}

// What the totals table shows while the person is still typing: for DISPLAY only, replaced by the server's figures once saved.
interface ShownTotal {
  currency_code: string
  cost: number
  markup: number
  total: number
  markupPct: number | null
  preview: boolean
}
const round4 = (n: number) => Number(n.toFixed(4))

function errorText(e: unknown, fallback: string): string {
  const m = e instanceof Error ? e.message : ''
  return m || fallback
}

// The invoice a finished factory job makes for the requester (playbook #171). Factory finance sets the one markup and issues it;
// the requester's finance accepts or rejects it. What each person may do comes from the server (caller_can_edit and
// caller_can_decide); the money is the server's too: the totals per currency are never worked out here.
export function FactoryJobInvoiceCard({
  invoice,
  onChanged,
}: {
  invoice: FactoryJobInvoiceData
  onChanged: () => unknown
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [markup, setMarkup] = useState(
    invoice.markup_pct === null ? '' : String(Number(invoice.markup_pct)),
  )
  // how the markup is being given: one percentage, or a final total per currency (starts on what the invoice already uses)
  const [mode, setMode] = useState<'percent' | 'total'>(invoice.markup_mode)
  const [totalTexts, setTotalTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      invoice.totals.map((x) => [
        x.currency_code,
        x.set_total === null ? '' : String(Number(x.set_total)),
      ]),
    ),
  )
  const [confirm, setConfirm] = useState<'issue' | 'accept' | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [save, { loading: saving }] = useMutation(SET_FACTORY_JOB_INVOICE_MARKUP_MUTATION)
  const [saveTotals, { loading: savingTotals }] = useMutation(
    SET_FACTORY_JOB_INVOICE_TOTALS_MUTATION,
  )
  const [issue, { loading: issuing }] = useMutation(ISSUE_FACTORY_JOB_INVOICE_MUTATION)
  const [accept, { loading: accepting }] = useMutation(ACCEPT_FACTORY_JOB_INVOICE_MUTATION)
  const [reject, { loading: rejectingNow }] = useMutation(REJECT_FACTORY_JOB_INVOICE_MUTATION)

  const run = async (action: () => Promise<unknown>, message: string) => {
    try {
      await action()
      addToast({ type: 'success', message })
      setConfirm(null)
      setRejecting(false)
      setReason('')
      await onChanged()
    } catch (e) {
      addToast({ type: 'error', message: errorText(e, t('factoryJob.loadError')) })
    }
  }

  const markupChanged =
    invoice.markup_mode !== 'percent' ||
    markup.trim() !== (invoice.markup_pct === null ? '' : String(Number(invoice.markup_pct)))
  const invalid = markup.trim() !== '' && markupProblem(markup)
  const totalsChanged =
    invoice.markup_mode !== 'total' ||
    invoice.totals.some(
      (x) => (totalTexts[x.currency_code] ?? '').trim() !== String(Number(x.set_total ?? '')),
    )
  const totalProblems = invoice.totals.map((x) =>
    totalProblem(totalTexts[x.currency_code] ?? '', x.cost),
  )
  const totalsInvalid = totalProblems.some((p) => p !== null)
  // what the person has typed but not saved yet; nothing here is sent anywhere
  const dirty = mode === 'percent' ? markupChanged : totalsChanged
  const pctNow = markup.trim() !== '' && !invalid ? Number(markup) : null
  const shown: ShownTotal[] = invoice.totals.map((x) => {
    const cost = Number(x.cost)
    const saved: ShownTotal = {
      currency_code: x.currency_code,
      cost,
      markup: Number(x.markup),
      total: Number(x.total),
      markupPct: x.markup_pct === null ? null : Number(x.markup_pct),
      preview: false,
    }
    if (!dirty || !invoice.caller_can_edit) return saved
    if (mode === 'percent') {
      if (pctNow === null) return saved
      const m = round4((cost * pctNow) / 100)
      return { ...saved, markup: m, total: round4(cost + m), markupPct: pctNow, preview: true }
    }
    const typed = totalTexts[x.currency_code] ?? ''
    if (totalProblem(typed, x.cost) !== null) return saved
    const m = round4(Number(typed) - cost)
    return {
      ...saved,
      markup: m,
      total: round4(Number(typed)),
      markupPct: cost > 0 ? round4((m * 100) / cost) : null,
      preview: true,
    }
  })

  const lineColumns: Column<InvoiceLine>[] = [
    {
      key: 'kind',
      header: t('factoryJob.colKind'),
      render: (l) => t(`factoryJob.kind_${l.kind}`, { defaultValue: l.kind }),
    },
    {
      key: 'description',
      header: t('factoryJob.colDescription'),
      wrap: true,
      minWidth: '200px',
      mobilePrimary: true,
      render: (l) => l.description ?? '—',
    },
    {
      key: 'qty',
      header: t('factoryJob.colQty'),
      render: (l) => `${Number(l.qty)} ${l.uom ?? ''}`,
    },
    {
      key: 'unit_cost',
      header: t('factoryJob.colUnitCost'),
      render: (l) => (l.unit_cost === null ? '—' : `${Number(l.unit_cost)} ${l.currency_code}`),
    },
    {
      key: 'cost_amount',
      header: t('factoryJob.colCost'),
      render: (l) => `${Number(l.cost_amount)} ${l.currency_code}`,
    },
  ]
  const totalColumns: Column<ShownTotal>[] = [
    { key: 'currency_code', header: t('factoryJob.colCurrency'), mobilePrimary: true },
    { key: 'cost', header: t('factoryJob.colCost'), render: (x) => x.cost },
    {
      key: 'markup',
      header: t('factoryJob.colMarkup'),
      render: (x) => (
        <span>
          {x.markup}
          {x.markupPct !== null && x.markup > 0 && (
            <span style={{ marginInlineStart: 6, fontSize: 12, color: theme.textSecondary }}>
              {t('factoryJob.markupEffective', { pct: x.markupPct })}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'total',
      header: t('factoryJob.colTotal'),
      render: (x) => (
        <span>
          <strong>{x.total}</strong>
          {x.preview && (
            <span style={{ marginInlineStart: 6, fontSize: 12, color: theme.warning }}>
              {t('factoryJob.markupPreview')}
            </span>
          )}
        </span>
      ),
    },
  ]

  return (
    <Card>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          padding: '12px 16px',
        }}
      >
        <div style={{ fontWeight: 600, color: theme.textPrimary }}>
          {t('factoryJob.invoiceTitle')}
        </div>
        <Badge variant={STATUS_VARIANT[invoice.status] ?? 'neutral'}>
          {t(`factoryJob.invoiceStatus_${invoice.status}`, { defaultValue: invoice.status })}
        </Badge>
        <span style={{ fontSize: 13, color: theme.textSecondary }}>{invoice.invoice_number}</span>
        <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 8 }}>
          {invoice.caller_can_edit && (
            <ActionButton
              variant="solid"
              disabled={!invoice.markup_set || dirty}
              onClick={() => {
                setConfirm('issue')
              }}
            >
              {t('factoryJob.invoiceIssue')}
            </ActionButton>
          )}
          {invoice.caller_can_decide && (
            <>
              <ActionButton
                variant="outline"
                onClick={() => {
                  setRejecting(true)
                }}
              >
                {t('factoryJob.invoiceReject')}
              </ActionButton>
              <ActionButton
                variant="solid"
                onClick={() => {
                  setConfirm('accept')
                }}
              >
                {t('factoryJob.invoiceAccept')}
              </ActionButton>
            </>
          )}
        </div>
      </div>
      {invoice.status === 'draft' && invoice.rejected_reason && (
        <div style={{ padding: '0 16px 12px', color: theme.danger, fontSize: 14 }}>
          {t('factoryJob.invoiceRejectedBanner', { reason: invoice.rejected_reason })}
        </div>
      )}
      <Table columns={lineColumns} data={invoice.lines} mobileCard />
      <div style={{ padding: '12px 16px', fontWeight: 600, color: theme.textPrimary }}>
        {t('factoryJob.totalsHeading')}
      </div>
      <Table columns={totalColumns} data={shown} mobileCard />
      <div style={{ padding: 16 }}>
        {invoice.caller_can_edit ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              role="group"
              aria-label={t('factoryJob.markupModeLabel')}
              style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
            >
              <span style={{ fontSize: 12, color: theme.textSecondary }}>
                {t('factoryJob.markupModeLabel')}
              </span>
              <ChipButton
                selected={mode === 'percent'}
                onClick={() => {
                  setMode('percent')
                }}
              >
                {t('factoryJob.markupModePercent')}
              </ChipButton>
              <ChipButton
                selected={mode === 'total'}
                onClick={() => {
                  setMode('total')
                }}
              >
                {t('factoryJob.markupModeTotal')}
              </ChipButton>
            </div>
            {mode === 'percent' ? (
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 240 }}>
                  <Input
                    field
                    label={t('factoryJob.markupLabel')}
                    type="number"
                    min={0}
                    max={100}
                    step="0.0001"
                    value={markup}
                    error={invalid ? t('factoryJob.markupInvalid') : undefined}
                    onChange={(e) => {
                      setMarkup(e.target.value)
                    }}
                  />
                </div>
                <ActionButton
                  variant="outline"
                  loading={saving}
                  disabled={markup.trim() === '' || invalid || !markupChanged}
                  onClick={() =>
                    void run(
                      () => save({ variables: { id: invoice.id, markupPct: markup.trim() } }),
                      t('factoryJob.toastMarkup'),
                    )
                  }
                >
                  {t('factoryJob.markupSave')}
                </ActionButton>
                <div style={{ fontSize: 12, color: theme.textSecondary, flexBasis: '100%' }}>
                  {t('factoryJob.markupHint')}
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                {invoice.totals.map((x, i) => {
                  const typed = totalTexts[x.currency_code] ?? ''
                  const problem = totalProblems[i]
                  return (
                    <div key={x.currency_code} style={{ minWidth: 240 }}>
                      <Input
                        field
                        label={t('factoryJob.markupTotalLabel', {
                          currency: x.currency_code,
                          cost: Number(x.cost),
                        })}
                        type="number"
                        min={Number(x.cost)}
                        step="0.0001"
                        value={typed}
                        error={
                          problem === 'below'
                            ? t('factoryJob.markupTotalBelowCost', { cost: Number(x.cost) })
                            : problem === 'format'
                              ? t('factoryJob.markupInvalid')
                              : undefined
                        }
                        onChange={(e) => {
                          setTotalTexts((prev) => ({ ...prev, [x.currency_code]: e.target.value }))
                        }}
                      />
                    </div>
                  )
                })}
                <ActionButton
                  variant="outline"
                  loading={savingTotals}
                  disabled={totalsInvalid || !totalsChanged}
                  onClick={() =>
                    void run(
                      () =>
                        saveTotals({
                          variables: {
                            id: invoice.id,
                            totals: invoice.totals.map((x) => ({
                              currencyCode: x.currency_code,
                              total: (totalTexts[x.currency_code] ?? '').trim(),
                            })),
                          },
                        }),
                      t('factoryJob.toastMarkup'),
                    )
                  }
                >
                  {t('factoryJob.markupTotalsSave')}
                </ActionButton>
                <div style={{ fontSize: 12, color: theme.textSecondary, flexBasis: '100%' }}>
                  {t('factoryJob.markupTotalHint')}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div style={{ fontSize: 13, color: theme.textSecondary }}>
            {invoice.markup_mode === 'total' ? (
              t('factoryJob.markupModeShown')
            ) : (
              <>
                {t('factoryJob.markupLabel')}:{' '}
                {invoice.markup_pct === null
                  ? t('factoryJob.markupNotSet')
                  : `${Number(invoice.markup_pct)}%`}
              </>
            )}
          </div>
        )}
        {invoice.status === 'issued' && !invoice.caller_can_decide && (
          <div style={{ marginTop: 8, fontSize: 13, color: theme.textSecondary }}>
            {t('factoryJob.invoiceWaiting')}
          </div>
        )}
        {invoice.transactions.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, color: theme.textSecondary }}>
              {t('factoryJob.invoiceTransactions')}
            </div>
            {invoice.transactions.map((x) => (
              <div key={x.id} style={{ fontSize: 14 }}>
                <Link to={`/interco/transactions/${x.id}`} style={{ color: theme.accentSolid }}>
                  {x.reference ?? x.id}
                </Link>{' '}
                · {Number(x.amount)} {x.currency_code}
              </div>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirm === 'issue'}
        title={t('factoryJob.invoiceIssueTitle')}
        message={t('factoryJob.invoiceIssueMessage')}
        confirmLabel={t('factoryJob.invoiceIssue')}
        loading={issuing}
        onClose={() => {
          setConfirm(null)
        }}
        onConfirm={() =>
          void run(() => issue({ variables: { id: invoice.id } }), t('factoryJob.toastIssued'))
        }
      />
      <ConfirmDialog
        open={confirm === 'accept'}
        title={t('factoryJob.invoiceAcceptTitle')}
        message={t('factoryJob.invoiceAcceptMessage')}
        confirmLabel={t('factoryJob.invoiceAccept')}
        loading={accepting}
        onClose={() => {
          setConfirm(null)
        }}
        onConfirm={() =>
          void run(() => accept({ variables: { id: invoice.id } }), t('factoryJob.toastAccepted'))
        }
      />
      <Modal
        open={rejecting}
        onClose={() => {
          if (!rejectingNow) setRejecting(false)
        }}
        title={t('factoryJob.invoiceRejectTitle')}
        size="sm"
        footer={
          <>
            <ActionButton
              variant="outline"
              onClick={() => {
                setRejecting(false)
              }}
              disabled={rejectingNow}
            >
              {t('ui.confirm.cancel')}
            </ActionButton>
            <ActionButton
              variant="danger"
              loading={rejectingNow}
              disabled={!reason.trim()}
              onClick={() =>
                void run(
                  () => reject({ variables: { id: invoice.id, reason: reason.trim() } }),
                  t('factoryJob.toastRejected'),
                )
              }
            >
              {t('factoryJob.invoiceRejectConfirm')}
            </ActionButton>
          </>
        }
      >
        <Textarea
          field
          label={t('factoryJob.invoiceRejectReason')}
          placeholder={t('factoryJob.invoiceRejectPlaceholder')}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
          }}
          rows={4}
        />
      </Modal>
    </Card>
  )
}
