import { useState } from 'react'
import { useMutation } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Card } from '../ui/Card'
import { Modal } from '../ui/Modal'
import { Input } from '../ui/Input'
import { Textarea } from '../ui/Textarea'
import { ActionButton } from '../ui/ActionButton'
import { useToastStore } from '../../store/toastStore'
import { UNDO_DIRECT_DELIVERY } from '../../graphql/procurement'
import type {
  UndoDirectDeliveryMutation,
  UndoDirectDeliveryMutationVariables,
} from '../../graphql/generated'
import type { UndoableLine } from '../../lib/undoDelivery'

// What was delivered straight to the jobsite, with a way to take part or all of it back (playbook #150). A jobsite delivery creates
// no receipt, so the Receipts tab had nothing to reverse and the delivered quantity could never be corrected. The card is drawn only
// for someone who may (and for a PO in a status that allows it): the server decides again, so this is never the only check.
export function UndoDeliveryCard({
  poId,
  lines,
  disabled = false,
  onDone,
}: {
  poId: string
  lines: UndoableLine[]
  disabled?: boolean
  onDone: () => void
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [target, setTarget] = useState<UndoableLine | null>(null)
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')

  const [undo, { loading }] = useMutation<
    UndoDirectDeliveryMutation,
    UndoDirectDeliveryMutationVariables
  >(UNDO_DIRECT_DELIVERY, {
    onCompleted: () => {
      addToast({ type: 'success', message: t('po.detail.undoDeliveryDone') })
      setTarget(null)
      onDone()
    },
    // The dialog stays open with what was typed, so a refusal (the server names the reason) can be read and fixed.
    onError: (e) => {
      addToast({ type: 'error', message: e.message })
    },
  })

  if (lines.length === 0) return null

  const open = (line: UndoableLine) => {
    setTarget(line)
    setQty(String(line.qty_received))
    setReason('')
    setError('')
  }
  const close = () => {
    if (loading) return
    setTarget(null)
  }
  const submit = () => {
    if (!target) return
    const n = parseFloat(qty)
    if (!(n > 0) || n > target.qty_received) {
      setError(t('po.detail.undoDeliveryQtyInvalid', { max: target.qty_received }))
      return
    }
    if (reason.trim() === '') {
      setError(t('po.detail.undoDeliveryReasonRequired'))
      return
    }
    setError('')
    void undo({
      variables: {
        poId,
        input: { lines: [{ po_line_id: target.id, qty: n }], reason: reason.trim() },
      },
    })
  }

  return (
    <div data-testid="undo-delivery-card" style={{ marginBottom: '12px' }}>
      <Card>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${theme.border}` }}>
          <div style={{ fontWeight: 600, fontSize: '15px', color: theme.textPrimary }}>
            {t('po.detail.undoDeliveryTitle')}
          </div>
          <div style={{ marginTop: '4px', fontSize: '13px', color: theme.textSecondary }}>
            {t('po.detail.undoDeliveryHint')}
          </div>
        </div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {lines.map((l) => (
            <li
              key={l.id}
              data-testid="undo-delivery-row"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
                padding: '12px 20px',
                borderBottom: `1px solid ${theme.border}`,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{ color: theme.textPrimary, fontWeight: 500, overflowWrap: 'anywhere' }}
                >
                  {l.description}
                </div>
                <div
                  style={{
                    fontSize: '13px',
                    color: theme.textSecondary,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {t('po.detail.undoDeliveryDelivered', { qty: l.qty_received, uom: l.uom })}
                </div>
              </div>
              <ActionButton
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  open(l)
                }}
              >
                {t('po.detail.undoDeliveryButton')}
              </ActionButton>
            </li>
          ))}
        </ul>

        <Modal
          open={target !== null}
          onClose={close}
          title={t('po.detail.undoDeliveryModalTitle')}
          description={target?.description ?? undefined}
          size="sm"
          footer={
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <ActionButton variant="outline" disabled={loading} onClick={close}>
                {t('po.detail.cancel')}
              </ActionButton>
              <ActionButton variant="danger" loading={loading} onClick={submit}>
                {t('po.detail.undoDeliveryConfirm')}
              </ActionButton>
            </div>
          }
        >
          {target && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <div
                  style={{
                    fontSize: '12px',
                    fontWeight: 500,
                    color: theme.textSecondary,
                    marginBottom: '4px',
                  }}
                >
                  {t('po.detail.undoDeliveryQty')}
                </div>
                <Input
                  field
                  type="number"
                  value={qty}
                  onChange={(e) => {
                    setQty(e.target.value)
                  }}
                />
                <div style={{ marginTop: '4px', fontSize: '12px', color: theme.textSecondary }}>
                  {t('po.detail.undoDeliveryQtyHint', { max: target.qty_received })}
                </div>
              </div>
              <Textarea
                field
                label={t('po.detail.undoDeliveryReason')}
                placeholder={t('po.detail.undoDeliveryReasonPlaceholder')}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                }}
                rows={3}
              />
              <div style={{ fontSize: '12px', color: theme.textSecondary }}>
                {t('po.detail.undoDeliveryEffect')}
              </div>
              {error && (
                <div
                  style={{ fontSize: '13px', color: theme.danger }}
                  data-testid="undo-delivery-error"
                >
                  {error}
                </div>
              )}
            </div>
          )}
        </Modal>
      </Card>
    </div>
  )
}
