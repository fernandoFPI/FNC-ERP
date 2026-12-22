// The project's Attachments tab in the shared project-tab frame (playbook #52, #139 and the frame notes): a header (Upload document and
// four totals), a search box and one row of source chips, then one compact row per file, newest first, 50 at a time. A file uploaded
// through this tab has Delete in its menu (it asks first); a file from another tab shows where it came from as a button that opens
// that tab. The rules (what is shown, the totals, the paging) are in lib/projectAttachments.ts; what the viewer may see is decided by
// the server and lib/projectFiles.ts. Exported through ProjectDetail's AttachmentsTab so the page and its tests keep one entry point.

import React from 'react'
import { useQuery } from '@apollo/client'
import { Trans, useTranslation } from 'react-i18next'
import { PROJECT_FILES_QUERY } from '../../graphql/projects'
import type { ProjectFilesQuery, ProjectFilesQueryVariables } from '../../graphql/generated'
import { tl } from '../../i18n'
import { api } from '../../lib/axios'
import { uploadMimeType, uploadFailureMessage } from '../../lib/uploadMimeType'
import { countByTab, projectFileTabs, visibleProjectFiles } from '../../lib/projectFiles'
import {
  ATTACHMENTS_PAGE_SIZE,
  DOC_CATEGORIES,
  attachmentTotals,
  canRemoveFile,
  displayName,
  formatBytes,
  matchesFileSearch,
  pageOf,
  parseFileCategory,
  sortNewestFirst,
  type DocCategory,
} from '../../lib/projectAttachments'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { ActionButton } from '../ui/ActionButton'
import { Badge } from '../ui/Badge'
import { ChipButton } from '../ui/ChipButton'
import { Modal } from '../ui/Modal'
import { RowMenu, SearchBox } from '../procurement/ListKit'
import { TabTotalsHeader } from './TabTotalsHeader'

type ProjectFile = ProjectFilesQuery['projectFiles'][number]

interface Props {
  projectId: string
  /** The company-wide right to edit attachments (removing a file uploaded here). Uploading has never been gated. */
  isAdmin?: boolean
  // Project-team role of the viewer; only used to hide the Commercial category from technical members.
  viewerRole?: 'admin' | 'pm' | 'technical' | 'commercial' | 'both' | 'none'
  // The project tabs this viewer can open: the list also shows the files uploaded in those tabs, and only those.
  visibleTabs: string[]
  onOpenTab: (tab: string) => void
  /** The name of a project tab (the page owns the tab list). */
  tabLabelOf: (tabKey: string) => string
}

const docCatLabel = (cat: string) => tl('proj.detail.docCatOpts', cat, cat)

function extensionOf(filename: string, mime: string | null): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(filename)
  if (m) return m[1].toUpperCase()
  if (mime?.startsWith('image/')) return 'IMG'
  return 'FILE'
}

export function ProjectAttachmentsTab({
  projectId,
  isAdmin,
  viewerRole,
  visibleTabs,
  onOpenTab,
  tabLabelOf,
}: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()
  const addToast = useToastStore((s) => s.addToast)
  const fileRef = React.useRef<HTMLInputElement>(null)
  const askTabs = React.useMemo(() => projectFileTabs(visibleTabs), [visibleTabs])
  // Every file uploaded for the project, not only those uploaded through this tab. The server keeps
  // out any tab the viewer lacks the permission for and the bid-pricing files of technical members.
  const {
    data: filesData,
    loading: filesLoading,
    refetch: refetchFiles,
  } = useQuery<ProjectFilesQuery, ProjectFilesQueryVariables>(PROJECT_FILES_QUERY, {
    variables: { projectId, tabs: askTabs },
    fetchPolicy: 'cache-and-network',
  })
  const files = React.useMemo(() => filesData?.projectFiles ?? [], [filesData])
  const loading = filesLoading && !filesData

  const [uploadOpen, setUploadOpen] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const [progress, setProgress] = React.useState(0)
  const [dragOver, setDragOver] = React.useState(false)
  const [uploadCategory, setUploadCategory] = React.useState<DocCategory>('General')
  const [filterTab, setFilterTab] = React.useState<string>('all')
  const [query, setQuery] = React.useState('')
  const [shown, setShown] = React.useState(ATTACHMENTS_PAGE_SIZE)
  const [pendingRemove, setPendingRemove] = React.useState<ProjectFile | null>(null)
  const [removing, setRemoving] = React.useState(false)

  // Reaching this tab at all already requires attachments.view: the only further restriction is hiding
  // Commercial-tagged uploads from technical project-team members (an administrator is not limited).
  const visibleCategories: Set<DocCategory> = React.useMemo(() => {
    const cats = new Set<DocCategory>(DOC_CATEGORIES)
    if (!isAdmin && viewerRole === 'technical') cats.delete('Commercial')
    return cats
  }, [isAdmin, viewerRole])
  const hiddenCategories = React.useMemo(
    () => new Set<string>(DOC_CATEGORIES.filter((c) => !visibleCategories.has(c))),
    [visibleCategories],
  )
  const categoryOf = (f: { title: string }): DocCategory => parseFileCategory(f.title).category

  // What this viewer may see at all: the totals and the source chips count these, whatever is typed or chosen.
  const allowed = visibleProjectFiles(files, {
    categoryOf,
    hiddenCategories,
    category: 'All',
    tab: 'all',
  })
  const totals = attachmentTotals(allowed)
  const tabCounts = countByTab(files, categoryOf, hiddenCategories)
  // A source chosen earlier that no longer has files (its last file was removed) must not hide everything.
  const activeTab = tabCounts.has(filterTab) ? filterTab : 'all'
  const showChips = tabCounts.size > 1 || (tabCounts.size === 1 && !tabCounts.has('attachments'))

  const matching = sortNewestFirst(
    allowed.filter(
      (f) => (activeTab === 'all' || f.tab === activeTab) && matchesFileSearch(f, query),
    ),
  )
  const page = pageOf(matching, shown)

  async function upload(file: File) {
    if (file.size > 52_428_800) {
      addToast({ type: 'error', message: t('proj.detail.fileTooLargeMax50Mb') })
      return
    }
    setUploading(true)
    setProgress(10)
    try {
      const { data: urlRes } = await api.post<{ uploadUrl: string; fileId: string }>(
        '/files/upload-url',
        {
          filename: file.name,
          mimeType: uploadMimeType(file),
          sizeBytes: file.size,
          category: 'attachment',
        },
      )
      const { fileId } = urlRes as unknown as { uploadUrl: string; fileId: string }
      setProgress(30)
      const buf = await file.arrayBuffer()
      await api.post(`/files/${fileId}/content`, buf, {
        headers: { 'Content-Type': uploadMimeType(file) },
        timeout: 120_000,
      })
      setProgress(75)
      const labelWithCat =
        uploadCategory === 'General' ? file.name : `[${uploadCategory}] ${file.name}`
      await api.post('/files/attach', {
        fileId,
        entityType: 'project',
        entityId: projectId,
        label: labelWithCat,
      })
      setProgress(95)
      await refetchFiles()
      setUploadOpen(false)
      addToast({
        type: 'success',
        message: t('proj.detail.uploaded', {
          name: file.name,
          uploadCategory: docCatLabel(uploadCategory),
        }),
      })
    } catch (err) {
      addToast({
        type: 'error',
        message: uploadFailureMessage(t('proj.detail.uploadFailedPleaseTryAgain'), err),
      })
    } finally {
      setUploading(false)
      setProgress(0)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function download(f: { fileId: string; filename: string }) {
    try {
      const { data: res } = await api.get<{ downloadUrl: string }>(
        `/files/${f.fileId}/download-url`,
      )
      const url = (res as unknown as { downloadUrl: string }).downloadUrl
      const a = document.createElement('a')
      a.href = url
      a.download = f.filename
      a.click()
    } catch {
      addToast({ type: 'error', message: t('proj.detail.downloadFailed') })
    }
  }

  // Only a file uploaded through this tab can be removed here (it has an attachment id); the other
  // tabs' files are removed in the tab they live in. Asked first, in a dialog.
  async function confirmRemove() {
    const target = pendingRemove
    if (!target?.attachmentId) return
    setRemoving(true)
    try {
      await api.delete(`/files/attachments/${target.attachmentId}`)
      await refetchFiles()
      setPendingRemove(null)
      addToast({ type: 'success', message: t('proj.detail.attachmentRemoved') })
    } catch {
      addToast({ type: 'error', message: t('proj.detail.failedToRemoveAttachment') })
    } finally {
      setRemoving(false)
    }
  }

  const categoryColor = (cat: DocCategory): string =>
    ({
      General: theme.textSecondary,
      Technical: theme.info,
      Commercial: theme.accentSolid,
      Financial: theme.success,
      Legal: theme.warning,
      HSE: theme.danger,
    })[cat]

  const dateOf = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      : ''

  return (
    <div>
      <TabTotalsHeader
        title={t('proj.detail.attachments')}
        totalsLabel={t('proj.detail.atTotalsLabel')}
        testIdPrefix="at"
        isPhone={isPhone}
        action={{
          label: t('proj.detail.atUploadAction'),
          onClick: () => {
            setUploadOpen(true)
          },
        }}
        totals={[
          {
            id: 'files',
            label: t('proj.detail.atKpiFiles'),
            value: totals.files,
            sub: t('proj.detail.atKpiFilesSub', { n: totals.tabs }),
          },
          {
            id: 'own',
            label: t('proj.detail.atKpiOwn'),
            value: totals.own,
            sub: t('proj.detail.atKpiOwnSub'),
          },
          {
            id: 'other',
            label: t('proj.detail.atKpiOther'),
            value: totals.other,
            sub: t('proj.detail.atKpiOtherSub'),
          },
          {
            id: 'size',
            label: t('proj.detail.atKpiSize'),
            value: formatBytes(totals.totalBytes),
            sub:
              totals.unknownSize > 0
                ? t('proj.detail.atKpiSizeUnknown', { n: totals.unknownSize })
                : t('proj.detail.atKpiSizeSub'),
            alert: totals.unknownSize > 0,
          },
        ]}
      />

      {allowed.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px 14px',
            marginBottom: '12px',
          }}
        >
          {showChips ? (
            <div
              role="group"
              aria-label={t('proj.detail.atFilterSources')}
              style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', flex: '1 1 auto' }}
            >
              {(['all', ...Array.from(tabCounts.keys())] as string[]).map((tabKey) => (
                <ChipButton
                  key={tabKey}
                  selected={activeTab === tabKey}
                  onClick={() => {
                    setFilterTab(tabKey)
                    setShown(ATTACHMENTS_PAGE_SIZE)
                  }}
                >
                  {tabKey === 'all' ? t('proj.detail.allSources') : tabLabelOf(tabKey)}{' '}
                  <span style={{ fontSize: '12px', fontWeight: 500, color: theme.textSecondary }}>
                    {tabKey === 'all' ? allowed.length : tabCounts.get(tabKey)}
                  </span>
                </ChipButton>
              ))}
            </div>
          ) : (
            <span style={{ flex: '1 1 auto' }} />
          )}
          <SearchBox
            value={query}
            onChange={(v) => {
              setQuery(v)
              setShown(ATTACHMENTS_PAGE_SIZE)
            }}
            placeholder={t('proj.detail.atSearchPlaceholder')}
          />
        </div>
      )}

      {loading ? (
        <div style={{ textAlign: 'center', padding: '32px', color: theme.textSecondary }}>
          {t('proj.detail.loading')}
        </div>
      ) : allowed.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 16px', color: theme.textSecondary }}>
          <div
            style={{ fontSize: '14px', fontWeight: 600, color: theme.textPrimary, marginBottom: 4 }}
          >
            {t('proj.detail.noDocumentsFound')}
          </div>
          <div style={{ fontSize: '13px' }}>
            {t('proj.detail.noDocumentsIn', { value: t('proj.detail.thisProject') })}
          </div>
        </div>
      ) : matching.length === 0 ? (
        <div
          role="status"
          style={{ textAlign: 'center', padding: '32px 16px', color: theme.textSecondary }}
        >
          <div
            style={{ fontSize: '14px', fontWeight: 600, color: theme.textPrimary, marginBottom: 4 }}
          >
            {t('proj.detail.atNoMatch')}
          </div>
          <div style={{ fontSize: '13px' }}>{t('proj.detail.atNoMatchSub')}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {page.items.map((f) => {
            // Uploaded through this tab: its title carries a category. Every other file comes from
            // another tab, shown with the kind of file and a link to that tab.
            const own = f.source === 'attachments'
            const name = displayName(f)
            const category = own ? parseFileCategory(f.title).category : null
            const removable = canRemoveFile(f, !!isAdmin)
            const sourcePill = own ? (
              <Badge variant="success" size="sm">
                {t('proj.detail.atUploadedHere')}
              </Badge>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onOpenTab(f.tab)
                }}
                title={t('proj.detail.openInTab', { tab: tabLabelOf(f.tab) })}
                style={{
                  padding: '2px 10px',
                  borderRadius: '999px',
                  cursor: 'pointer',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: theme.accentBg,
                  color: theme.accentSolid,
                  border: `1px solid ${theme.accentBorder}`,
                  whiteSpace: 'nowrap',
                }}
              >
                {t(`proj.detail.fileSource.${f.source}`, { defaultValue: tabLabelOf(f.tab) })}
              </button>
            )
            return (
              <div
                key={`${f.source}:${f.fileId}:${f.attachmentId ?? ''}`}
                data-testid="at-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '10px 14px',
                  background: theme.bgSurface,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '8px',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    flexShrink: 0,
                    width: 34,
                    height: 34,
                    borderRadius: 8,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '10px',
                    fontWeight: 700,
                    background: theme.bgCanvas,
                    border: `1px solid ${theme.border}`,
                    color: theme.textSecondary,
                  }}
                >
                  {extensionOf(f.filename, f.mimeType)}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '13px',
                      fontWeight: 600,
                      color: theme.textPrimary,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {name}
                  </div>
                  <div style={{ fontSize: '11.5px', color: theme.textSecondary, marginTop: 2 }}>
                    {category && category !== 'General' ? (
                      <span style={{ color: categoryColor(category), fontWeight: 600 }}>
                        {docCatLabel(category)}
                        {' · '}
                      </span>
                    ) : null}
                    {f.detail ? `${f.detail} · ` : ''}
                    {f.sizeBytes != null ? formatBytes(f.sizeBytes) : '—'}
                    {f.uploadedAt ? ` · ${dateOf(f.uploadedAt)}` : ''}
                  </div>
                  {isPhone && <div style={{ marginTop: 6 }}>{sourcePill}</div>}
                </div>
                {!isPhone && <div style={{ flexShrink: 0 }}>{sourcePill}</div>}
                <ActionButton
                  size="sm"
                  ariaLabel={t('proj.detail.atDownloadNamed', { name })}
                  onClick={() => {
                    void download(f)
                  }}
                >
                  {t('proj.detail.download')}
                </ActionButton>
                {removable && (
                  <RowMenu
                    ariaLabel={t('proj.detail.atRowActions', { name })}
                    items={[
                      {
                        label: t('proj.detail.atRemoveItem'),
                        tone: 'danger',
                        onClick: () => {
                          setPendingRemove(f)
                        },
                      },
                    ]}
                  />
                )}
              </div>
            )
          })}
          {page.more > 0 && (
            <div style={{ textAlign: 'center', marginTop: '8px' }}>
              <ActionButton
                onClick={() => {
                  setShown((n) => n + ATTACHMENTS_PAGE_SIZE)
                }}
              >
                {t('proj.detail.atShowMore', { n: page.more })}
              </ActionButton>
            </div>
          )}
        </div>
      )}

      <Modal
        open={uploadOpen}
        onClose={() => {
          if (!uploading) setUploadOpen(false)
        }}
        title={t('proj.detail.atUploadTitle')}
        size="md"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div
            role="group"
            aria-label={t('proj.detail.atCategoryLabel')}
            style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}
          >
            {DOC_CATEGORIES.filter((cat) => visibleCategories.has(cat)).map((cat) => (
              <ChipButton
                key={cat}
                selected={uploadCategory === cat}
                disabled={uploading}
                onClick={() => {
                  setUploadCategory(cat)
                }}
              >
                {docCatLabel(cat)}
              </ChipButton>
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            aria-label={t('proj.detail.atFileInput')}
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void upload(f)
            }}
          />
          <div
            role="button"
            tabIndex={0}
            data-testid="at-dropzone"
            style={{
              border: `2px dashed ${dragOver ? theme.accent : theme.borderField}`,
              borderRadius: '10px',
              padding: '22px 16px',
              textAlign: 'center',
              cursor: uploading ? 'not-allowed' : 'pointer',
              background: dragOver ? theme.accentBg : theme.bgCanvas,
              transition: 'border-color 0.15s, background 0.15s',
            }}
            onClick={() => !uploading && fileRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
                e.preventDefault()
                fileRef.current?.click()
              }
            }}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => {
              setDragOver(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (uploading) return
              const f = e.dataTransfer.files[0]
              if (f) void upload(f)
            }}
          >
            {uploading ? (
              <div
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}
              >
                <div
                  style={{
                    width: '180px',
                    height: '4px',
                    background: theme.border,
                    borderRadius: '999px',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      background: theme.accentSolid,
                      width: `${progress}%`,
                      transition: 'width 0.3s',
                    }}
                  />
                </div>
                <p style={{ fontSize: '12px', color: theme.textSecondary, margin: 0 }}>
                  {t('proj.detail.uploadingAs', {
                    uploadCategory: docCatLabel(uploadCategory),
                    progress,
                  })}
                </p>
              </div>
            ) : (
              <>
                <p style={{ fontSize: '13px', color: theme.textSecondary, margin: '0 0 4px' }}>
                  <Trans
                    i18nKey="proj.detail.dropFileHereOr"
                    values={{ t: t('proj.detail.browse') }}
                    components={[<span key="b" style={{ color: theme.accentSolid }} />]}
                  />
                </p>
                <p style={{ fontSize: '11.5px', color: theme.textSecondary, margin: 0 }}>
                  <Trans
                    i18nKey="proj.detail.willBeTaggedAsExcelPdf"
                    values={{ uploadCategory: docCatLabel(uploadCategory) }}
                    components={[
                      <strong key="c" style={{ color: categoryColor(uploadCategory) }} />,
                    ]}
                  />
                </p>
              </>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={pendingRemove !== null}
        onClose={() => {
          if (!removing) setPendingRemove(null)
        }}
        title={t('proj.detail.atRemoveTitle')}
        description={
          pendingRemove ? t('proj.detail.atRemoveBody', { name: displayName(pendingRemove) }) : ''
        }
        size="sm"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <ActionButton
              disabled={removing}
              onClick={() => {
                setPendingRemove(null)
              }}
            >
              {t('proj.detail.cancel')}
            </ActionButton>
            <ActionButton
              variant="danger"
              loading={removing}
              onClick={() => {
                void confirmRemove()
              }}
            >
              {t('proj.detail.atRemoveConfirm')}
            </ActionButton>
          </div>
        }
      >
        <span />
      </Modal>
    </div>
  )
}
