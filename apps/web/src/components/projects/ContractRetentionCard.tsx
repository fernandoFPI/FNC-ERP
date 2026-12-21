import { useState } from 'react'
import { useMutation, useQuery } from '@apollo/client'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { enumLabel } from '../../i18n'
import { formatCurrency } from '../../lib/format'
import { CONTRACT_RETENTION_QUERY, CREATE_RETENTION_INVOICES } from '../../graphql/projects'
import { ActionButton } from '../ui/ActionButton'
import { Badge } from '../ui/Badge'
import { Modal } from '../ui/Modal'

interface RetentionData {
  contractRetention: {
    contractId: string
    dueDays: number | null
    projectClosedOn: string | null
    dueDate: string | null
    isDue: boolean
    held: { currencyCode: string; amount: number; invoiceCount: number }[]
    billed: {
      id: string
      invoiceNumber: string
      status: string
      currencyCode: string
      amount: number
    }[]
  } | null
}

interface Props {
  contractId: string
  /** May this person issue the retention invoice (projects.invoices.edit); the server checks it again. */
  canIssue: boolean
  /** May this person open an invoice (projects.invoices.view): the billed invoices are links only then. */
  canOpenInvoices: boolean
}

/**
 * The retention of one contract (migration 361, playbook #196): what is held on its issued invoices, when it falls due
 * (the contract's days after the project closes) and what has been billed. One button bills what is held on a new DRAFT
 * invoice per currency. The due date is a reminder: the button works at any time.
 */
export function ContractRetentionCard({ contractId, canIssue, canOpenInvoices }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [confirming, setConfirming] = useState(false)

  const { data, loading, error, refetch } = useQuery<RetentionData>(CONTRACT_RETENTION_QUERY, {
    variables: { contractId },
    fetchPolicy: 'cache-and-network',
  })
  const [create, { loading: creating }] = useMutation<{
    createRetentionInvoices: { id: string; invoiceNumber: string }[]
  }>(CREATE_RETENTION_INVOICES)

  const r = data?.contractRetention ?? null
  const held = r?.held ?? []
  const amounts = held.map((h) => formatCurrency(h.amount, h.currencyCode)).join(' + ')
  const sourceCount = held.reduce((n, h) => n + h.invoiceCount, 0)

  async function issue() {
    try {
      const res = await create({ variables: { contractId } })
      const numbers = (res.data?.createRetentionInvoices ?? [])
        .map((i) => i.invoiceNumber)
        .join(', ')
      addToast({ type: 'success', message: t('proj.detail.retCreated', { numbers }) })
      setConfirming(false)
      await refetch()
    } catch (e: unknown) {
      // The server's own sentence: nothing held, someone billed it first, no permission.
      addToast({ type: 'error', message: (e as Error).message || t('proj.detail.retFailed') })
      setConfirming(false)
      void refetch()
    }
  }

  const tile: React.CSSProperties = {
    border: `1px solid ${theme.border}`,
    borderRadius: '12px',
    padding: '14px 16px',
    background: theme.bgSurface,
    minWidth: 0,
  }
  const label: React.CSSProperties = {
    fontSize: '11px',
    fontWeight: 600,
    color: theme.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    marginBottom: '6px',
  }

  if (error && !r) {
    return (
      <div role="alert" style={{ ...tile, color: theme.danger, fontSize: '13px' }}>
        {t('proj.detail.retLoadFailed')}
      </div>
    )
  }
  if (!r) {
    return (
      <div style={{ ...tile, color: theme.textSecondary, fontSize: '13px' }}>
        {loading ? t('proj.detail.retLoading') : t('proj.detail.retLoadFailed')}
      </div>
    )
  }

  // The date when there is one; before the project closes, how it will be counted; otherwise that none is set.
  let dueLine = t('proj.detail.retDueNoDays')
  if (r.dueDate !== null) dueLine = r.dueDate
  else if (r.dueDays !== null && r.projectClosedOn === null)
    dueLine = t('proj.detail.retDueAfterClose', { n: r.dueDays })

  return (
    <div
      data-testid="contract-retention"
      style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '12px',
        }}
      >
        <div style={tile}>
          <div style={label}>{t('proj.detail.retHeld')}</div>
          {held.length === 0 ? (
            <div style={{ fontSize: '18px', fontWeight: 700, color: theme.textSecondary }}>
              {t('proj.detail.retNoneHeld')}
            </div>
          ) : (
            held.map((h) => (
              <div
                key={h.currencyCode}
                style={{
                  fontSize: '18px',
                  fontWeight: 700,
                  color: theme.textPrimary,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatCurrency(h.amount, h.currencyCode)}
              </div>
            ))
          )}
          {held.length > 0 && (
            <div style={{ fontSize: '12px', color: theme.textSecondary, marginTop: '4px' }}>
              {t('proj.detail.retHeldCount', { n: sourceCount })}
            </div>
          )}
        </div>
        <div style={tile}>
          <div style={label}>{t('proj.detail.retDueDate')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '18px', fontWeight: 700, color: theme.textPrimary }}>
              {dueLine}
            </span>
            {r.dueDate !== null && (
              <Badge variant={r.isDue ? 'warning' : 'neutral'}>
                {r.isDue ? t('proj.detail.retDueNow') : t('proj.detail.retDueLater')}
              </Badge>
            )}
          </div>
          <div style={{ fontSize: '12px', color: theme.textSecondary, marginTop: '4px' }}>
            {r.projectClosedOn
              ? t('proj.detail.retClosedOn', { date: r.projectClosedOn })
              : t('proj.detail.retNotClosed')}
          </div>
        </div>
      </div>

      <div style={tile}>
        <div style={label}>{t('proj.detail.retBilled')}</div>
        {r.billed.length === 0 ? (
          <div style={{ fontSize: '13px', color: theme.textSecondary }}>
            {t('proj.detail.retNoneBilled')}
          </div>
        ) : (
          <ul
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            {r.billed.map((b) => (
              <li
                key={b.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  flexWrap: 'wrap',
                  fontSize: '13px',
                }}
              >
                {canOpenInvoices ? (
                  <Link
                    to={`/projects/invoices/${b.id}`}
                    style={{ color: theme.accentSolid, fontWeight: 600 }}
                  >
                    {b.invoiceNumber}
                  </Link>
                ) : (
                  <span style={{ fontWeight: 600, color: theme.textPrimary }}>
                    {b.invoiceNumber}
                  </span>
                )}
                <span style={{ fontVariantNumeric: 'tabular-nums', color: theme.textPrimary }}>
                  {formatCurrency(b.amount, b.currencyCode)}
                </span>
                <Badge variant="neutral">
                  <span style={{ textTransform: 'capitalize' }}>{enumLabel(b.status)}</span>
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canIssue && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <ActionButton
            variant="solid"
            disabled={held.length === 0}
            onClick={() => {
              setConfirming(true)
            }}
          >
            {t('proj.detail.retIssue')}
          </ActionButton>
          {held.length === 0 && (
            <span style={{ fontSize: '12px', color: theme.textSecondary }}>
              {t('proj.detail.retIssueNothing')}
            </span>
          )}
        </div>
      )}

      <Modal
        open={confirming}
        onClose={() => {
          if (!creating) setConfirming(false)
        }}
        title={t('proj.detail.retConfirmTitle')}
        size="sm"
        footer={
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <ActionButton
              variant="outline"
              disabled={creating}
              onClick={() => {
                setConfirming(false)
              }}
            >
              {t('proj.detail.cancel')}
            </ActionButton>
            <ActionButton variant="solid" loading={creating} onClick={() => void issue()}>
              {t('proj.detail.retConfirmButton')}
            </ActionButton>
          </div>
        }
      >
        <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.6, color: theme.textPrimary }}>
          {t('proj.detail.retConfirmBody', { amounts })}
        </p>
      </Modal>
    </div>
  )
}
