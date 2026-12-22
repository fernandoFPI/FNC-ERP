// The list of a project's Client Documents in the shared frame (playbook #140): one compact line per document (file tile, title, who it
// came from and when, revision badge, status pill, ONE visible button, Preview, and a menu for the rest). A click opens the document to
// show its details and every older revision. Presentational: the tab owns the data, the dialogs and the mutations.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Badge } from '../ui/Badge'
import { ActionButton } from '../ui/ActionButton'
import { RowMenu, type MenuItem } from '../procurement/ListKit'
import { clientDocDate, clientDocTone, fileTileLabel } from '../../lib/clientDocuments'

export interface CdRevision {
  id: string
  title: string
  revision: string | null
  description: string | null
  status: string
  uploadedByName: string | null
  downloadUrl: string | null
  previewUrl: string | null
  filename: string | null
  transmissionDate: string | null
  createdAt: string
}

export interface CdDoc<R extends CdRevision = CdRevision> extends CdRevision {
  category: string
  documentNumber: string | null
  receivedFrom: string | null
  revisions: R[]
}

interface Props<R extends CdRevision, D extends CdDoc<R>> {
  docs: readonly D[]
  /** The ids of the documents that are open. */
  openIds: readonly string[]
  onToggle: (id: string) => void
  /** Edit, Archive / Restore and Delete: the gate the tab always had (`canEdit.clientDocs`). */
  canManage: boolean
  categoryLabel: (key: string) => string
  isPhone: boolean
  onPreview: (url: string) => void
  onDownload: (url: string) => void
  onEdit: (doc: D) => void
  /** Uploading a revision has no gate, as before. */
  onRevise: (doc: D) => void
  onToggleArchive: (doc: D | R) => void
  onDelete: (doc: D | R) => void
}

export function ClientDocumentList<R extends CdRevision, D extends CdDoc<R>>({
  docs,
  openIds,
  onToggle,
  canManage,
  categoryLabel,
  isPhone,
  onPreview,
  onDownload,
  onEdit,
  onRevise,
  onToggleArchive,
  onDelete,
}: Props<R, D>) {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const statusLabel = (s: string) =>
    s === 'active'
      ? t('proj.detail.active')
      : s === 'superseded'
        ? t('proj.detail.superseded')
        : t('proj.detail.archived')

  const statusPill = (s: string) => (
    <Badge variant={clientDocTone(s)} dot size="sm">
      {statusLabel(s)}
    </Badge>
  )

  const revBadge = (rev: string | null) =>
    rev ? (
      <span
        style={{
          padding: '2px 8px',
          borderRadius: '6px',
          background: theme.accentBg,
          color: theme.accentSolid,
          fontSize: '11px',
          fontWeight: 700,
          whiteSpace: 'nowrap',
        }}
      >
        {t('proj.detail.rev2', { revision: rev })}
      </span>
    ) : null

  const tile = (filename: string | null) => (
    <span
      aria-hidden="true"
      style={{
        width: '38px',
        height: '38px',
        borderRadius: '9px',
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        color: theme.textSecondary,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '10px',
        fontWeight: 800,
        letterSpacing: '0.03em',
        flexShrink: 0,
      }}
    >
      {fileTileLabel(filename)}
    </span>
  )

  const kv = (label: string, value: React.ReactNode) => (
    <div style={{ minWidth: 0 }}>
      <span
        style={{
          display: 'block',
          fontSize: '10.5px',
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          color: theme.textSecondary,
        }}
      >
        {label}
      </span>
      <b style={{ fontSize: '13px', color: theme.textPrimary, overflowWrap: 'anywhere' }}>
        {value}
      </b>
    </div>
  )

  const docMenu = (doc: D): MenuItem[] => {
    const items: MenuItem[] = []
    if (canManage)
      items.push({
        label: t('proj.detail.editDocument2'),
        onClick: () => {
          onEdit(doc)
        },
      })
    if (doc.downloadUrl) {
      const url = doc.downloadUrl
      items.push({
        label: t('proj.detail.download'),
        onClick: () => {
          onDownload(url)
        },
      })
    }
    items.push({
      label: t('proj.detail.uploadNewRevision'),
      onClick: () => {
        onRevise(doc)
      },
    })
    if (canManage) {
      items.push({
        label:
          doc.status === 'archived'
            ? t('proj.detail.restoreDocument')
            : t('proj.detail.archiveDocument'),
        onClick: () => {
          onToggleArchive(doc)
        },
      })
      items.push({
        label: t('proj.detail.deleteDocument'),
        onClick: () => {
          onDelete(doc)
        },
        tone: 'danger',
      })
    }
    return items
  }

  const revisionMenu = (rev: D | R): MenuItem[] => {
    const items: MenuItem[] = []
    if (rev.downloadUrl) {
      const url = rev.downloadUrl
      items.push({
        label: t('proj.detail.download'),
        onClick: () => {
          onDownload(url)
        },
      })
    }
    if (canManage) {
      items.push({
        label:
          rev.status === 'archived'
            ? t('proj.detail.restoreDocument')
            : t('proj.detail.archiveDocument'),
        onClick: () => {
          onToggleArchive(rev)
        },
      })
      items.push({
        label: t('proj.detail.deleteDocument'),
        onClick: () => {
          onDelete(rev)
        },
        tone: 'danger',
      })
    }
    return items
  }

  const previewButton = (item: CdRevision) => {
    const url = item.previewUrl ?? item.downloadUrl
    if (!url) return null
    return (
      <ActionButton
        size="sm"
        onClick={() => {
          onPreview(url)
        }}
      >
        {t('proj.detail.preview')}
      </ActionButton>
    )
  }

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation()
  }

  const renderRevisionRow = (rev: D | R, current: boolean) => {
    const menu = revisionMenu(rev)
    return (
      <div
        key={rev.id}
        data-testid={`cd-revision-${rev.id}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap',
          padding: '8px 12px',
          borderTop: `1px solid ${theme.border}`,
        }}
      >
        <span style={{ minWidth: '70px' }}>{revBadge(rev.revision) ?? '—'}</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: '12.5px', color: theme.textSecondary }}>
          {current ? t('proj.detail.cdCurrent') : clientDocDate(rev)}
          {rev.uploadedByName ? ` · ${rev.uploadedByName}` : ''}
        </span>
        {statusPill(rev.status)}
        {!current && previewButton(rev)}
        {!current && menu.length > 0 && (
          <span onClick={stop}>
            <RowMenu
              items={menu}
              ariaLabel={t('proj.detail.cdMoreActionsFor', {
                title: `${rev.title} ${rev.revision ?? ''}`.trim(),
              })}
            />
          </span>
        )}
      </div>
    )
  }

  return (
    <div
      data-testid="cd-list"
      style={{
        border: `1px solid ${theme.border}`,
        borderRadius: '12px',
        overflow: 'hidden',
        background: theme.bgSurface,
      }}
    >
      {docs.map((doc, idx) => {
        const open = openIds.includes(doc.id)
        const menu = docMenu(doc)
        const meta = [doc.receivedFrom, clientDocDate(doc)].filter(Boolean).join(' · ')
        return (
          <div
            key={doc.id}
            data-testid={`cd-doc-${doc.id}`}
            style={{ borderTop: idx === 0 ? 'none' : `1px solid ${theme.border}` }}
          >
            <div
              onClick={() => {
                onToggle(doc.id)
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                flexWrap: isPhone ? 'wrap' : 'nowrap',
                padding: '12px 14px',
                cursor: 'pointer',
              }}
            >
              <button
                type="button"
                aria-expanded={open}
                aria-label={doc.title}
                style={{
                  all: 'unset',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  flex: '1 1 220px',
                  minWidth: 0,
                  cursor: 'pointer',
                }}
              >
                {tile(doc.filename)}
                <span style={{ minWidth: 0 }}>
                  <b
                    style={{
                      display: 'block',
                      fontSize: '13px',
                      color: theme.textPrimary,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: isPhone ? 'normal' : 'nowrap',
                    }}
                  >
                    {doc.title}
                  </b>
                  <span
                    style={{
                      display: 'block',
                      fontSize: '11.5px',
                      color: theme.textSecondary,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {meta}
                  </span>
                </span>
              </button>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                {revBadge(doc.revision)}
                {statusPill(doc.status)}
              </span>
              <span
                onClick={stop}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                {previewButton(doc)}
                {menu.length > 0 && (
                  <RowMenu
                    items={menu}
                    ariaLabel={t('proj.detail.cdMoreActionsFor', { title: doc.title })}
                  />
                )}
              </span>
            </div>
            {open && (
              <div
                data-testid={`cd-detail-${doc.id}`}
                style={{
                  padding: '4px 14px 14px',
                  background: theme.bgCanvas,
                  borderTop: `1px solid ${theme.border}`,
                }}
              >
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: isPhone
                      ? 'repeat(2, minmax(0, 1fr))'
                      : 'repeat(4, minmax(0, 1fr))',
                    gap: '10px 14px',
                    padding: '12px 0',
                  }}
                >
                  {kv(t('proj.detail.cdNumber'), doc.documentNumber ?? '—')}
                  {kv(t('proj.detail.category'), categoryLabel(doc.category))}
                  {kv(t('proj.detail.cdReceivedFrom'), doc.receivedFrom ?? '—')}
                  {kv(t('proj.detail.cdTransmission'), doc.transmissionDate ?? '—')}
                  {doc.uploadedByName && kv(t('proj.detail.cdUploadedBy'), doc.uploadedByName)}
                </div>
                {doc.description && (
                  <p
                    style={{
                      margin: '0 0 10px',
                      fontSize: '13px',
                      color: theme.textPrimary,
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {doc.description}
                  </p>
                )}
                <h4
                  style={{
                    margin: '0 0 6px',
                    fontSize: '12px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    color: theme.textSecondary,
                  }}
                >
                  {t('proj.detail.cdRevisionsHeading')}
                </h4>
                {(doc.revision !== null && doc.revision !== '') || doc.revisions.length > 0 ? (
                  <div
                    style={{
                      border: `1px solid ${theme.border}`,
                      borderRadius: '10px',
                      background: theme.bgSurface,
                      overflow: 'hidden',
                    }}
                  >
                    {renderRevisionRow(doc, true)}
                    {doc.revisions.map((r) => renderRevisionRow(r, false))}
                  </div>
                ) : (
                  <span style={{ fontSize: '12.5px', color: theme.textSecondary }}>
                    {t('proj.detail.cdNoRevisions')}
                  </span>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
