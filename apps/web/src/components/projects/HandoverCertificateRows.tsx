// The certificates of a project's Handover tab as compact rows (the shared project-tab frame). One row per certificate: number, title, area and
// defect liability dates, the checklist progress and the status; ONE main button (Issue a draft, Accept an issued or pending one) and a menu
// (Edit, Reject, Delete). A click opens the details with the checklist. Nothing here decides a permission or calls the server: the tab passes
// `canEdit` (the same gate the old buttons had) and the callbacks; Issue and Delete only ask the tab to confirm first.

import React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { ActionButton } from '../ui/ActionButton'
import { RowMenu } from '../procurement/ListKit'
import { TonePill } from './TonePill'
import { execStatusLabel } from '../../lib/executionSummary'
import {
  canRejectCertificate,
  canVerifyItem,
  certificateNextStep,
  certificateStatusTone,
  checklistProgress,
  checklistStatusTone,
  isDlpActive,
} from '../../lib/projectHandover'

export interface HandoverItemRow {
  id: string
  certificateId: string
  sequence: number
  category: string
  description: string
  status: string
  verifiedBy: string | null
  verifiedAt: string | null
  notes: string | null
}

export interface HandoverFileRow {
  id: string
  filename: string
  title: string | null
  downloadUrl: string | null
}

export interface HandoverCertRow {
  id: string
  certificateNo: string
  title: string
  areaZone: string | null
  handoverDate: string | null
  acceptedDate: string | null
  contractorRep: string | null
  clientRep: string | null
  status: string
  defectLiabilityStart: string | null
  defectLiabilityEnd: string | null
  notes: string | null
  items: HandoverItemRow[]
  completedItemCount: number
  totalItemCount: number
  files: HandoverFileRow[]
}

interface Props<C extends HandoverCertRow> {
  certs: readonly C[]
  /** The id of the certificate whose details are open, or null. */
  expandedId: string | null
  onToggle: (id: string) => void
  /** The old gate: every certificate and checklist button needed it. Without it the rows are read-only. */
  canEdit: boolean
  today: string
  categoryLabel: (value: string) => string
  onIssue: (cert: C) => void
  onAccept: (cert: C) => void
  onReject: (cert: C) => void
  onEdit: (cert: C) => void
  onDelete: (cert: C) => void
  onAddItem: (cert: C) => void
  onVerifyItem: (item: C['items'][number]) => void
  onEditItem: (item: C['items'][number]) => void
  onDeleteItem: (item: C['items'][number]) => void
}

export function HandoverCertificateRows<C extends HandoverCertRow>({
  certs,
  expandedId,
  onToggle,
  canEdit,
  today,
  categoryLabel,
  onIssue,
  onAccept,
  onReject,
  onEdit,
  onDelete,
  onAddItem,
  onVerifyItem,
  onEditItem,
  onDeleteItem,
}: Props<C>) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()

  const fact = (label: string, value: string | null) =>
    value ? (
      <div key={label}>
        <span style={{ display: 'block', fontSize: '11px', color: theme.textSecondary }}>
          {label}
        </span>
        <b style={{ fontSize: '12.5px', fontWeight: 600, color: theme.textPrimary }}>{value}</b>
      </div>
    ) : null

  const dlpText = (c: C): string | null =>
    c.defectLiabilityStart && c.defectLiabilityEnd
      ? t('proj.detail.hoDlpRange', { start: c.defectLiabilityStart, end: c.defectLiabilityEnd })
      : c.defectLiabilityEnd
        ? t('proj.detail.hoDlpEnds', { end: c.defectLiabilityEnd })
        : c.defectLiabilityStart
          ? t('proj.detail.hoDlpFrom', { start: c.defectLiabilityStart })
          : null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {certs.map((cert) => {
        const open = expandedId === cert.id
        const step = certificateNextStep(cert.status)
        const progress = checklistProgress(cert.completedItemCount, cert.totalItemCount)
        const meta = [cert.areaZone, dlpText(cert)].filter(Boolean).join(' · ')
        const menu = [
          { label: t('proj.detail.edit'), onClick: () => { onEdit(cert) } },
          ...(canRejectCertificate(cert.status)
            ? [{ label: t('proj.detail.reject'), tone: 'danger' as const, onClick: () => { onReject(cert) } }]
            : []),
          { label: t('proj.detail.delete'), tone: 'danger' as const, onClick: () => { onDelete(cert) } },
        ]
        return (
          <div
            key={cert.id}
            data-testid={`ho-cert-${cert.id}`}
            style={{
              border: `1px solid ${theme.border}`,
              borderRadius: '10px',
              overflow: 'hidden',
              background: theme.bgSurface,
            }}
          >
            <div
              role="button"
              tabIndex={0}
              aria-expanded={open}
              data-testid={`ho-cert-row-${cert.id}`}
              onClick={() => {
                onToggle(cert.id)
              }}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  onToggle(cert.id)
                }
              }}
              style={{
                display: 'grid',
                gridTemplateColumns: isPhone
                  ? 'minmax(0, 1fr) auto'
                  : 'minmax(0, 1fr) 150px 150px auto',
                gap: '10px',
                alignItems: 'center',
                padding: '11px 14px',
                cursor: 'pointer',
              }}
            >
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: theme.textPrimary }}>
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: '12px',
                      color: theme.accentSolid,
                      marginInlineEnd: '8px',
                    }}
                  >
                    {cert.certificateNo}
                  </span>
                  {cert.title}
                </span>
                {meta && (
                  <span style={{ display: 'block', fontSize: '12px', color: theme.textSecondary }}>
                    {meta}
                  </span>
                )}
              </span>
              {!isPhone && (
                <span
                  data-testid={`ho-cert-progress-${cert.id}`}
                  style={{ fontSize: '12px', color: theme.textSecondary }}
                >
                  {cert.totalItemCount > 0 ? (
                    <>
                      <span
                        aria-hidden="true"
                        style={{
                          display: 'inline-block',
                          width: '56px',
                          height: '5px',
                          borderRadius: '999px',
                          background: theme.border,
                          verticalAlign: 'middle',
                          marginInlineEnd: '6px',
                          overflow: 'hidden',
                        }}
                      >
                        <i
                          style={{
                            display: 'block',
                            height: '100%',
                            width: `${progress}%`,
                            background: progress === 100 ? theme.success : theme.accentSolid,
                          }}
                        />
                      </span>
                      {cert.completedItemCount}/{cert.totalItemCount}
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              )}
              {!isPhone && (
                <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <TonePill tone={certificateStatusTone(cert.status)}>
                    {execStatusLabel(cert.status)}
                  </TonePill>
                  {isDlpActive(cert, today) && (
                    <TonePill tone="accent">{t('proj.detail.hoDlpBadge')}</TonePill>
                  )}
                </span>
              )}
              <span
                style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'flex-end' }}
                onClick={(e) => {
                  e.stopPropagation()
                }}
                onKeyDown={(e) => {
                  e.stopPropagation()
                }}
              >
                {canEdit && step === 'issue' && (
                  <ActionButton
                    size="sm"
                    variant="solid"
                    onClick={() => {
                      onIssue(cert)
                    }}
                  >
                    {t('proj.detail.issue')}
                  </ActionButton>
                )}
                {canEdit && step === 'accept' && (
                  <ActionButton
                    size="sm"
                    variant="solid"
                    onClick={() => {
                      onAccept(cert)
                    }}
                  >
                    {t('proj.detail.accept')}
                  </ActionButton>
                )}
                {canEdit && (
                  <RowMenu
                    ariaLabel={t('proj.detail.hoRowActions', { name: cert.certificateNo })}
                    items={menu}
                  />
                )}
              </span>
              {isPhone && (
                <span
                  style={{
                    gridColumn: '1 / -1',
                    display: 'flex',
                    gap: '10px',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    fontSize: '12px',
                    color: theme.textSecondary,
                  }}
                >
                  <TonePill tone={certificateStatusTone(cert.status)}>
                    {execStatusLabel(cert.status)}
                  </TonePill>
                  {isDlpActive(cert, today) && (
                    <TonePill tone="accent">{t('proj.detail.hoDlpBadge')}</TonePill>
                  )}
                  {cert.totalItemCount > 0 && (
                    <span>
                      {cert.completedItemCount}/{cert.totalItemCount}
                    </span>
                  )}
                </span>
              )}
            </div>

            {open && (
              <div
                data-testid={`ho-cert-details-${cert.id}`}
                style={{
                  borderTop: `1px solid ${theme.border}`,
                  padding: '12px 14px 14px',
                  background: theme.bgCanvas,
                }}
              >
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                    gap: '8px 16px',
                    marginBottom: '12px',
                  }}
                >
                  {fact(t('proj.detail.hoContractorRep'), cert.contractorRep)}
                  {fact(t('proj.detail.hoClientRep'), cert.clientRep)}
                  {fact(t('proj.detail.handoverDate'), cert.handoverDate)}
                  {fact(t('proj.detail.acceptedDate'), cert.acceptedDate)}
                  {fact(t('proj.detail.hoDlpStart'), cert.defectLiabilityStart)}
                  {fact(t('proj.detail.hoDlpEnd'), cert.defectLiabilityEnd)}
                  {fact(t('proj.detail.hoNotes'), cert.notes)}
                </div>

                {cert.files.length > 0 && (
                  <div style={{ marginBottom: '12px', fontSize: '12px' }}>
                    <b style={{ color: theme.textPrimary }}>{t('proj.detail.hoFiles', { n: cert.files.length })}</b>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: '4px' }}>
                      {cert.files.map((f) =>
                        f.downloadUrl ? (
                          <a
                            key={f.id}
                            href={f.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: theme.accentSolid }}
                          >
                            {f.title ?? f.filename}
                          </a>
                        ) : (
                          <span key={f.id} style={{ color: theme.textSecondary }}>
                            {f.title ?? f.filename}
                          </span>
                        ),
                      )}
                    </div>
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    marginBottom: '8px',
                  }}
                >
                  <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 700, color: theme.textPrimary }}>
                    {t('proj.detail.handoverChecklist')}
                  </h4>
                  {canEdit && (
                    <ActionButton
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onAddItem(cert)
                      }}
                    >
                      {t('proj.detail.addItem')}
                    </ActionButton>
                  )}
                </div>

                {cert.items.length === 0 ? (
                  <div style={{ fontSize: '13px', color: theme.textSecondary, padding: '8px 0' }}>
                    {t('proj.detail.noChecklistItemsYetAddItems')}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {cert.items.map((item) => (
                      <div
                        key={item.id}
                        data-testid={`ho-item-${item.id}`}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: isPhone
                            ? 'minmax(0, 1fr) auto'
                            : '120px minmax(0, 1fr) 110px auto',
                          gap: '10px',
                          alignItems: 'center',
                          padding: '8px 0',
                          borderTop: `1px solid ${theme.border}`,
                        }}
                      >
                        {!isPhone && (
                          <span style={{ fontSize: '12px', color: theme.textSecondary }}>
                            {categoryLabel(item.category)}
                          </span>
                        )}
                        <span style={{ minWidth: 0, fontSize: '13px', color: theme.textPrimary }}>
                          {item.description}
                          {(!!item.notes || !!item.verifiedBy) && (
                            <span
                              style={{
                                display: 'block',
                                fontSize: '11.5px',
                                color: theme.textSecondary,
                                fontStyle: item.notes ? 'italic' : 'normal',
                              }}
                            >
                              {item.notes}
                              {item.verifiedBy
                                ? `${item.notes ? ' · ' : ''}${t('proj.detail.hoVerifiedBy', {
                                    name: item.verifiedBy,
                                    date: item.verifiedAt ? item.verifiedAt.slice(0, 10) : '—',
                                  })}`
                                : ''}
                            </span>
                          )}
                          {isPhone && (
                            <span style={{ display: 'block', fontSize: '11.5px', color: theme.textSecondary }}>
                              {categoryLabel(item.category)}
                            </span>
                          )}
                        </span>
                        {!isPhone && (
                          <TonePill tone={checklistStatusTone(item.status)}>
                            {execStatusLabel(item.status)}
                          </TonePill>
                        )}
                        <span style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'flex-end' }}>
                          {isPhone && (
                            <TonePill tone={checklistStatusTone(item.status)}>
                              {execStatusLabel(item.status)}
                            </TonePill>
                          )}
                          {canEdit && canVerifyItem(item.status) && (
                            <ActionButton
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                onVerifyItem(item)
                              }}
                            >
                              {t('proj.detail.verify')}
                            </ActionButton>
                          )}
                          {canEdit && (
                            <RowMenu
                              ariaLabel={t('proj.detail.hoItemActions', { name: item.description })}
                              items={[
                                { label: t('proj.detail.edit'), onClick: () => { onEditItem(item) } },
                                {
                                  label: t('proj.detail.delete'),
                                  tone: 'danger' as const,
                                  onClick: () => { onDeleteItem(item) },
                                },
                              ]}
                            />
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
