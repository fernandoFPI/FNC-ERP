import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLazyQuery, useMutation, useQuery } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Card } from '../ui/Card'
import { ActionButton } from '../ui/ActionButton'
import { ChipButton } from '../ui/ChipButton'
import { Textarea } from '../ui/Textarea'
import { Select } from '../ui/Select'
import { formatDateTime, dateTimeAttr } from '../../lib/dateTime'
import {
  CONVERSATION_MESSAGE_MAX,
  MESSAGE_MAX_FILES,
  addPickedFiles,
  fileSizeLabel,
  initialsOf,
  messageLength,
} from '../../lib/conversation'
import { useReceiptUpload } from '../../hooks/useReceiptUpload'
import { usePhotoPip } from '../../hooks/usePhotoPip'
import { useWindowActive } from '../../hooks/useWindowActive'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { openConversationWindow } from '../../lib/conversationWindow'
import { FILE_DOWNLOAD_URL_QUERY } from '../../graphql/hr'
import { PO_LINE_COMMENTS_QUERY } from '../../graphql/procurement'
import { useToastStore } from '../../store/toastStore'
import {
  ANSWER_QUESTION,
  ASK_QUESTION,
  CLOSE_QUESTION,
  CONVERSATION_PARTICIPANTS_QUERY,
  DOCUMENT_CONVERSATION_QUERY,
  DOCUMENT_CONVERSATION_SUMMARY_QUERY,
  MARK_CONVERSATION_READ,
  POST_DOCUMENT_MESSAGE,
  type ConversationAttachment,
  type ConversationDocType,
  type ConversationEntry,
  type ConversationParticipantsQuery,
  type DocumentConversationQuery,
} from '../../graphql/conversation'

/** What the server says about why a person is on the list of people who can be asked, in the person's own words. */
const PERSON_DETAIL_KEYS: Record<string, string> = {
  Organizer: 'convo.personOrganizer',
  Creator: 'convo.personCreator',
  'PO Admin': 'convo.personPoAdmin',
  Administrator: 'convo.personAdmin',
  'Took part': 'convo.personTookPart',
  Factory: 'convo.personFactory',
}

/** A file sent with a message: a button that asks for a short-lived download link and opens it. */
function FileLink({ file }: { file: ConversationAttachment }) {
  const { theme } = useTheme()
  const { t } = useTranslation()
  const addToast = useToastStore((s) => s.addToast)
  const [getUrl] = useLazyQuery<{ fileDownloadUrl: { downloadUrl: string } }>(
    FILE_DOWNLOAD_URL_QUERY,
    {
      fetchPolicy: 'network-only',
    },
  )
  const open = async () => {
    try {
      const { data } = await getUrl({ variables: { fileId: file.file_id } })
      const url = data?.fileDownloadUrl.downloadUrl
      if (!url) throw new Error(t('convo.noDownloadUrl'))
      const a = document.createElement('a')
      a.href = url
      a.download = file.filename
      a.target = '_blank'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    }
  }
  const size = fileSizeLabel(file.size_bytes)
  return (
    <button
      type="button"
      onClick={() => {
        void open()
      }}
      title={t('convo.downloadFile', { name: file.filename })}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        maxWidth: '100%',
        border: `1px solid ${theme.border}`,
        background: theme.bgCanvas,
        color: theme.accentSolid,
        borderRadius: '8px',
        padding: '4px 10px',
        fontSize: '13px',
        fontWeight: 600,
        cursor: 'pointer',
      }}
    >
      <span aria-hidden="true">📎</span>
      <span style={{ overflowWrap: 'anywhere', textAlign: 'start' }}>{file.filename}</span>
      {size && <span style={{ color: theme.textSecondary, fontWeight: 400 }}>{size}</span>}
    </button>
  )
}

function FileLinks({ files }: { files: ConversationAttachment[] | null | undefined }) {
  const { t } = useTranslation()
  if (!files || files.length === 0) return null
  return (
    <div
      role="list"
      aria-label={t('convo.filesLabel')}
      style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}
    >
      {files.map((f) => (
        <div role="listitem" key={f.id} style={{ maxWidth: '100%' }}>
          <FileLink file={f} />
        </div>
      ))}
    </div>
  )
}

/** The files chosen for the message being written: a button to pick more, and each chosen file with a way to take it off. */
function FilePicker({
  files,
  onChange,
  disabled,
}: {
  files: File[]
  onChange: (files: File[]) => void
  disabled: boolean
}) {
  const { theme } = useTheme()
  const { t } = useTranslation()
  const addToast = useToastStore((s) => s.addToast)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="convo-file-input"
        aria-label={t('convo.attachFiles')}
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? [])
          e.target.value = ''
          const r = addPickedFiles(files, picked)
          if (r.problem) {
            addToast({
              type: 'error',
              message:
                r.problem.kind === 'tooMany'
                  ? t('convo.tooManyFiles', { max: r.problem.max })
                  : t('convo.fileTooBig', { name: r.problem.name, mb: r.problem.mb }),
            })
            return
          }
          onChange(r.files)
        }}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
        <ActionButton
          variant="outline"
          disabled={disabled || files.length >= MESSAGE_MAX_FILES}
          onClick={() => input.current?.click()}
        >
          {t('convo.attachFiles')}
        </ActionButton>
        {files.map((f) => (
          <span
            key={`${f.name}:${f.size}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              border: `1px solid ${theme.border}`,
              background: theme.bgCanvas,
              borderRadius: '8px',
              padding: '2px 4px 2px 10px',
              fontSize: '13px',
              color: theme.textPrimary,
            }}
          >
            <span style={{ overflowWrap: 'anywhere' }}>{f.name}</span>
            <span style={{ color: theme.textSecondary }}>{fileSizeLabel(f.size)}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={t('convo.removeFile', { name: f.name })}
              onClick={() => {
                onChange(files.filter((x) => x !== f))
              }}
              style={{
                border: 'none',
                background: 'transparent',
                color: theme.textSecondary,
                cursor: disabled ? 'default' : 'pointer',
                fontSize: '16px',
                lineHeight: 1,
                padding: '2px 6px',
              }}
            >
              <span aria-hidden="true">×</span>
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}

/** How often the open tab asks for new messages. */
const FEED_POLL_MS = 20_000

export interface ConversationLine {
  id: string
  label: string
}

/** A line that is flagged right now (an approver's or Finance's reason), shown under the newest rejection. */
export interface FlaggedLine {
  label: string
  reason: string
  /** true while it is still waiting for an answer, false once the filer has answered it */
  open: boolean
  /** a flag kept with its own rejection says more: resolved by an approver, or replaced by a later flag (no tag then) */
  state?: 'open' | 'answered' | 'resolved' | 'older'
}

interface ConversationTabProps {
  docType: ConversationDocType
  docId: string
  /** What a log action is called ("Rejected at Pending approval"): the document's own wording. */
  actionLabel: (action: string) => string
  /** The colour of an event: danger makes it a rejection card. */
  actionTone: (action: string) => 'success' | 'danger' | 'info'
  /** Who an event with no person behind it (the system) is shown as. */
  systemActor: string
  /** The text box the document has always had above its log; shown first, as the opening note. */
  documentNotes?: string | null
  /** The lines a message can be about; none means the picker is not drawn. */
  lines?: ConversationLine[]
  /** Lines flagged right now, drawn under the newest rejection. */
  flaggedLines?: FlaggedLine[]
  /**
   * This instance is drawn in a detached window (floating or pop-up), not in the page. It has no "open in a window" button, names
   * its window with the document number and the unread count, and marks the conversation read only while that window is the one
   * being looked at.
   */
  inWindow?: boolean
  /** The detached window it is drawn in. */
  win?: Window
  /**
   * A line the page asks the composer to be about (its note button was pressed): the "About" choice is set to it and the box is
   * focused. `n` changes on every press, so asking for the same line twice counts again.
   */
  lineRequest?: { lineId: string; n: number } | null
}

/**
 * The Conversation tab of a requisition or a purchase order (migration 346): the document's approval-log events and the
 * messages people wrote, in one feed, oldest first, with a box to write a new one. It takes the place of the Log tab. Opening
 * it marks what is there as read. Who may open it is the document's own gate, decided on the server: a caller who may not gets
 * nothing here, never a half-empty feed.
 */
export function ConversationTab({
  docType,
  docId,
  actionLabel,
  actionTone,
  systemActor,
  documentNotes,
  lines = [],
  flaggedLines = [],
  inWindow = false,
  win,
  lineRequest = null,
}: ConversationTabProps) {
  const { theme } = useTheme()
  const { t, i18n } = useTranslation()
  const addToast = useToastStore((s) => s.addToast)
  const [filter, setFilter] = useState<'all' | 'messages' | 'questions'>('all')
  // what the box at the bottom writes: a message to everyone, or a question to one person
  const [mode, setMode] = useState<'message' | 'question'>('message')
  const [askedId, setAskedId] = useState('')
  // the answer or closing reason being written under an open question
  const [editor, setEditor] = useState<{ id: string; kind: 'answer' | 'close' } | null>(null)
  const [editorText, setEditorText] = useState('')
  // files chosen for the message, and for the answer, and whether they are being uploaded right now
  const [files, setFiles] = useState<File[]>([])
  const [editorFiles, setEditorFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const upload = useReceiptUpload()
  // the floating window this tab can open (the same conversation, drawn into it), and the pop-up fallback
  const pip = usePhotoPip()
  const { isPhone } = useBreakpoint()
  const active = useWindowActive(inWindow ? win : undefined)
  const composer = useRef<HTMLLabelElement>(null)
  const [draft, setDraft] = useState('')
  const [lineId, setLineId] = useState('')

  const variables = { docType, docId }
  const { data, loading, error } = useQuery<DocumentConversationQuery>(
    DOCUMENT_CONVERSATION_QUERY,
    {
      variables,
      pollInterval: FEED_POLL_MS,
    },
  )
  const refetchAll = [
    { query: DOCUMENT_CONVERSATION_QUERY, variables },
    { query: DOCUMENT_CONVERSATION_SUMMARY_QUERY, variables },
  ]
  // a message or a question can be about a line: the note counts on the page behind (the note buttons of the lines) change with it
  const refetchWithLineNotes = [
    ...refetchAll,
    { query: PO_LINE_COMMENTS_QUERY, variables: { poId: docId } },
  ]
  const [markRead] = useMutation(MARK_CONVERSATION_READ, { variables, refetchQueries: refetchAll })
  const [post, { loading: posting }] = useMutation(POST_DOCUMENT_MESSAGE, {
    refetchQueries: refetchWithLineNotes,
    onCompleted: () => {
      setDraft('')
      setLineId('')
      setFiles([])
    },
    // a refused message keeps what was typed, and the server's own sentence says why
    onError: (e) => {
      addToast({ type: 'error', message: e.message })
    },
  })

  // who a question can be put to: asked only while somebody is writing a question
  const { data: peopleData } = useQuery<ConversationParticipantsQuery>(
    CONVERSATION_PARTICIPANTS_QUERY,
    { variables, skip: mode !== 'question' },
  )
  const people = peopleData?.conversationParticipants ?? []
  const showError = (e: Error) => {
    addToast({ type: 'error', message: e.message })
  }
  const [ask, { loading: asking }] = useMutation(ASK_QUESTION, {
    refetchQueries: refetchWithLineNotes,
    onCompleted: () => {
      setDraft('')
      setLineId('')
      setAskedId('')
      setFiles([])
    },
    onError: showError,
  })
  const closeEditor = () => {
    setEditor(null)
    setEditorText('')
    setEditorFiles([])
  }
  const [answer, { loading: answering }] = useMutation(ANSWER_QUESTION, {
    refetchQueries: refetchAll,
    onCompleted: closeEditor,
    onError: showError,
  })
  const [closeQuestion, { loading: closingQuestion }] = useMutation(CLOSE_QUESTION, {
    refetchQueries: refetchAll,
    onCompleted: closeEditor,
    onError: showError,
  })

  const conversation = data?.documentConversation ?? null
  const all = useMemo(() => conversation?.entries ?? [], [conversation])
  const unread = conversation?.unread ?? 0

  // Opening the tab reads it. The count drops to zero after the refetch, so this runs once per batch of new messages, not in a
  // loop. A failure here is background bookkeeping with nothing for the person to do about it: the badge simply stays.
  const markedFor = useRef('')
  useEffect(() => {
    // a detached window nobody is looking at does not read what arrives in it
    if (active && unread > 0 && markedFor.current !== `${docId}:${unread}`) {
      markedFor.current = `${docId}:${unread}`
      markRead().catch(() => undefined)
    }
  }, [active, unread, docId, markRead])

  // The detached window names itself: "(2) PO-2026-0001 · Conversation", the count being what is unread there.
  const docNumber = data?.documentConversation?.doc_number ?? ''
  useEffect(() => {
    if (!inWindow || !win) return
    const name = [docNumber, t('convo.title')].filter(Boolean).join(' · ')
    win.document.title = unread > 0 ? `(${unread}) ${name}` : name
  }, [inWindow, win, docNumber, unread, t])

  // A line asked for from the page (its note button): choose it in "About" and put the cursor in the box, once the composer is there.
  const hasComposer = data?.documentConversation != null
  useEffect(() => {
    if (!lineRequest || !hasComposer) return
    if (!lines.some((l) => l.id === lineRequest.lineId)) return
    setLineId(lineRequest.lineId)
    composer.current?.querySelector('textarea')?.focus()
    // only a new request (n) re-applies it, not every render of the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineRequest?.n, hasComposer])

  const openWindow = () => {
    const popup = () => {
      const w = openConversationWindow(docType, docId, { asTab: isPhone })
      if (!w) addToast({ type: 'error', message: t('convo.popupBlocked') })
    }
    if (isPhone) {
      popup()
      return
    }
    void pip.open().then(
      (opened) => {
        if (!opened) popup()
      },
      () => {
        popup()
      },
    )
  }

  const lastRejection = useMemo(() => {
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i]
      if (e.source === 'event' && e.action && actionTone(e.action) === 'danger') return e.id
    }
    return null
  }, [all, actionTone])

  const visible =
    filter === 'all'
      ? all
      : filter === 'messages'
        ? all.filter((e) => e.source === 'message')
        : all.filter((e) => e.kind === 'question' && e.question_status === 'open')
  const length = messageLength(draft)
  const tooLong = length > CONVERSATION_MESSAGE_MAX
  const busy = posting || asking || uploading
  const canSend =
    draft.trim().length > 0 && !tooLong && !busy && (mode === 'message' || askedId !== '')

  // Sends the files first (one upload each), then the message with their ids. Nothing is sent when an upload fails: the
  // person keeps the text and the files and sees the server's own sentence. With no files it calls the mutation at once.
  const withFiles = async (chosen: File[], then: (fileIds: string[]) => void) => {
    setUploading(true)
    try {
      const ids: string[] = []
      for (const f of chosen) ids.push(await upload(f))
      then(ids)
    } catch (e) {
      showError(e as Error)
    } finally {
      setUploading(false)
    }
  }
  const idsVar = (ids: string[]) => (ids.length > 0 ? { fileIds: ids } : {})

  const send = () => {
    if (!canSend) return
    const body = draft.trim()
    const go = (ids: string[]) => {
      if (mode === 'question') {
        void ask({
          variables: {
            ...variables,
            askedUserId: askedId,
            body,
            lineId: lineId || null,
            ...idsVar(ids),
          },
        })
      } else {
        void post({ variables: { ...variables, body, lineId: lineId || null, ...idsVar(ids) } })
      }
    }
    if (files.length === 0) go([])
    else void withFiles(files, go)
  }

  const editorLength = messageLength(editorText)
  const editorTooLong = editorLength > CONVERSATION_MESSAGE_MAX
  const canSendEditor =
    editorText.trim().length > 0 && !editorTooLong && !answering && !closingQuestion && !uploading
  const sendEditor = () => {
    if (!editor || !canSendEditor) return
    const text = editorText.trim()
    if (editor.kind === 'close') {
      void closeQuestion({ variables: { questionId: editor.id, reason: text } })
      return
    }
    const questionId = editor.id
    const go = (ids: string[]) => {
      void answer({ variables: { questionId, body: text, ...idsVar(ids) } })
    }
    if (editorFiles.length === 0) go([])
    else void withFiles(editorFiles, go)
  }
  const personLabel = (p: { name: string; detail: string | null }) => {
    const key = p.detail ? PERSON_DETAIL_KEYS[p.detail] : undefined
    const why = key ? t(key) : (p.detail ?? '')
    return why ? `${p.name} · ${why}` : p.name
  }

  const when = (value: string) => formatDateTime(value, i18n.resolvedLanguage)

  const toneColor = { success: theme.success, danger: theme.danger, info: theme.accent }

  const renderEvent = (e: ConversationEntry) => {
    const tone = e.action ? actionTone(e.action) : 'info'
    const who = e.author_name ?? systemActor
    if (tone === 'danger') {
      // The flags this rejection made, kept with it (migration 350). A rejection made before that, or one that did not go
      // through the flagging (a Finance audit), has none: the newest of those shows what is flagged on the lines right now.
      const own: FlaggedLine[] = (e.flags ?? []).map((f) => ({
        label: f.line_label,
        reason: f.reason,
        open: f.state === 'open',
        state: f.state,
      }))
      const shown = own.length > 0 ? own : e.id === lastRejection ? flaggedLines : []
      return (
        <div
          style={{
            border: `1px solid ${theme.dangerBorder}`,
            borderRadius: '12px',
            overflow: 'hidden',
            background: theme.bgSurface,
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '4px 10px',
              padding: '10px 16px',
              background: theme.dangerBg,
            }}
          >
            <span style={{ fontSize: '14px', fontWeight: 700, color: theme.danger }}>
              {actionLabel(e.action ?? '')}
            </span>
            <span style={{ fontSize: '13px', color: theme.textPrimary }}>{who}</span>
            <time
              dateTime={dateTimeAttr(e.created_at)}
              style={{ marginInlineStart: 'auto', fontSize: '13px', color: theme.textSecondary }}
            >
              {when(e.created_at)}
            </time>
          </div>
          {((e.body ?? '') !== '' || shown.length > 0) && (
            <div
              style={{
                padding: '12px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              {e.body && (
                <div
                  dir="auto"
                  style={{
                    fontSize: '14px',
                    color: theme.textPrimary,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {e.body}
                </div>
              )}
              {shown.length > 0 && (
                <div
                  role="list"
                  aria-label={t('convo.flaggedLines')}
                  style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
                >
                  {shown.map((f, i) => (
                    <div
                      key={`${f.label}-${i}`}
                      role="listitem"
                      style={{
                        border: `1px solid ${theme.border}`,
                        borderRadius: '10px',
                        padding: '8px 12px',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '6px 12px',
                      }}
                    >
                      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                        <div
                          style={{ fontSize: '13px', fontWeight: 600, color: theme.textPrimary }}
                        >
                          {f.label}
                        </div>
                        <div
                          dir="auto"
                          style={{
                            fontSize: '13px',
                            color: theme.textSecondary,
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {f.reason}
                        </div>
                      </div>
                      {f.state !== 'older' && (
                        <span
                          style={{
                            background: f.open ? theme.warningBg : theme.successBg,
                            color: f.open ? theme.warning : theme.success,
                            border: `1px solid ${f.open ? theme.warningBorder : theme.successBorder}`,
                            borderRadius: '999px',
                            padding: '1px 10px',
                            fontSize: '12px',
                            fontWeight: 600,
                          }}
                        >
                          {f.open
                            ? t('convo.flagOpen')
                            : f.state === 'resolved'
                              ? t('convo.flagResolved')
                              : t('convo.flagAnswered')}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )
    }
    return (
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '2px 4px' }}>
        <span
          aria-hidden="true"
          style={{
            width: '10px',
            height: '10px',
            borderRadius: '50%',
            background: toneColor[tone],
            marginTop: '6px',
            flexShrink: 0,
          }}
        />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: '13px', color: theme.textSecondary }}>
            <b style={{ color: theme.textPrimary, fontWeight: 600 }}>
              {actionLabel(e.action ?? '')}
            </b>
            {' · '}
            {who}
            {e.author_position ? ` (${e.author_position})` : ''}
            {' · '}
            <time dateTime={dateTimeAttr(e.created_at)}>{when(e.created_at)}</time>
          </div>
          {e.body && (
            <div
              dir="auto"
              style={{
                marginTop: '6px',
                padding: '8px 12px',
                borderInlineStart: `3px solid ${toneColor[tone]}`,
                borderRadius: '8px',
                background: theme.bgCanvas,
                fontSize: '13px',
                color: theme.textPrimary,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              }}
            >
              {e.body}
            </div>
          )}
        </div>
      </div>
    )
  }

  const renderMessage = (e: ConversationEntry) => {
    const mine = e.mine === true
    const isQuestion = e.kind === 'question'
    const kindTag = isQuestion
      ? { text: t('convo.questionTag'), color: theme.warning }
      : e.kind === 'answer'
        ? { text: t('convo.answerTag'), color: theme.success }
        : e.kind === 'closure'
          ? { text: t('convo.closureTag'), color: theme.textSecondary }
          : null
    const statusColor =
      e.question_status === 'open'
        ? theme.warning
        : e.question_status === 'answered'
          ? theme.success
          : theme.textSecondary
    const editing = editor?.id === e.id ? editor : null
    return (
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
        <div
          aria-hidden="true"
          style={{
            flex: '0 0 36px',
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '12px',
            fontWeight: 700,
            background: mine ? theme.accentBg : theme.bgCanvas,
            color: mine ? theme.accentSolid : theme.textSecondary,
            border: `1px solid ${mine ? theme.accentBorder : theme.border}`,
          }}
        >
          {initialsOf(e.author_name)}
        </div>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            border: `1px solid ${mine ? theme.accentBorder : theme.border}`,
            background: mine ? theme.accentBg : theme.bgSurface,
            borderRadius: '12px',
            padding: '10px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}
          >
            <span style={{ fontWeight: 600, fontSize: '14px', color: theme.textPrimary }}>
              {mine ? t('convo.you') : (e.author_name ?? systemActor)}
            </span>
            {kindTag && (
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: kindTag.color,
                  border: `1px solid ${kindTag.color}`,
                  borderRadius: '8px',
                  padding: '0 8px',
                }}
              >
                {kindTag.text}
              </span>
            )}
            <time
              dateTime={dateTimeAttr(e.created_at)}
              style={{ marginInlineStart: 'auto', fontSize: '13px', color: theme.textSecondary }}
            >
              {when(e.created_at)}
            </time>
          </div>
          <div
            dir="auto"
            style={{
              fontSize: '14px',
              color: theme.textPrimary,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
            }}
          >
            {e.body}
          </div>
          <FileLinks files={e.attachments} />
          {e.line_label && (
            <div>
              <span
                style={{
                  display: 'inline-block',
                  border: `1px solid ${theme.accentBorder}`,
                  background: theme.accentBg,
                  color: theme.accentSolid,
                  borderRadius: '8px',
                  padding: '2px 10px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                {e.line_label}
              </span>
            </div>
          )}
          {isQuestion && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div
                style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px' }}
              >
                <span style={{ fontSize: '13px', color: theme.textSecondary }}>
                  {t('convo.askedOf', { name: e.asked_name ?? '' })}
                </span>
                <span style={{ fontSize: '13px', fontWeight: 700, color: statusColor }}>
                  {e.question_status === 'open'
                    ? t('convo.statusOpen')
                    : e.question_status === 'answered'
                      ? t('convo.statusAnswered')
                      : t('convo.statusClosed')}
                </span>
                {!editing && (e.can_answer === true || e.can_close === true) && (
                  <span style={{ marginInlineStart: 'auto', display: 'flex', gap: '8px' }}>
                    {e.can_answer === true && (
                      <ActionButton
                        variant="solid"
                        onClick={() => {
                          setEditor({ id: e.id, kind: 'answer' })
                          setEditorText('')
                        }}
                      >
                        {t('convo.answerAction')}
                      </ActionButton>
                    )}
                    {e.can_close === true && (
                      <ActionButton
                        variant="outline"
                        onClick={() => {
                          setEditor({ id: e.id, kind: 'close' })
                          setEditorText('')
                        }}
                      >
                        {t('convo.closeAction')}
                      </ActionButton>
                    )}
                  </span>
                )}
              </div>
              {editing && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: theme.textPrimary }}>
                      {editing.kind === 'answer' ? t('convo.answerLabel') : t('convo.reasonLabel')}
                    </span>
                    <Textarea
                      field
                      rows={3}
                      value={editorText}
                      onChange={(ev) => {
                        setEditorText(ev.target.value)
                      }}
                      placeholder={
                        editing.kind === 'answer'
                          ? t('convo.answerPlaceholder')
                          : t('convo.reasonPlaceholder')
                      }
                      error={
                        editorTooLong
                          ? t('convo.tooLong', {
                              length: editorLength,
                              max: CONVERSATION_MESSAGE_MAX,
                            })
                          : undefined
                      }
                    />
                  </label>
                  {editing.kind === 'answer' && (
                    <FilePicker
                      files={editorFiles}
                      onChange={setEditorFiles}
                      disabled={answering || uploading}
                    />
                  )}
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <ActionButton variant="outline" onClick={closeEditor}>
                      {t('convo.cancel')}
                    </ActionButton>
                    <ActionButton
                      variant="solid"
                      disabled={!canSendEditor}
                      loading={answering || closingQuestion || uploading}
                      onClick={sendEditor}
                    >
                      {editing.kind === 'answer' ? t('convo.answerSend') : t('convo.closeSend')}
                    </ActionButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <Card>
        <div
          style={{
            padding: '16px 20px',
            borderBottom: `1px solid ${theme.border}`,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: '16px', color: theme.textPrimary }}>
              {t('convo.title')}
            </div>
            <div style={{ fontSize: '13px', color: theme.textSecondary }}>
              {t('convo.subtitle')}
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            {!inWindow && (
              <span title={t('convo.openInWindowHint')} style={{ display: 'inline-flex' }}>
                <ActionButton size="sm" variant="outline" onClick={openWindow}>
                  {t('convo.openInWindow')}
                </ActionButton>
              </span>
            )}
            <div
              role="group"
              aria-label={t('convo.filterLabel')}
              style={{ display: 'flex', gap: '8px' }}
            >
              <ChipButton
                selected={filter === 'all'}
                onClick={() => {
                  setFilter('all')
                }}
              >
                {t('convo.filterAll')}
              </ChipButton>
              <ChipButton
                selected={filter === 'messages'}
                onClick={() => {
                  setFilter('messages')
                }}
              >
                {t('convo.filterMessages')}
              </ChipButton>
              <ChipButton
                selected={filter === 'questions'}
                onClick={() => {
                  setFilter('questions')
                }}
              >
                {t('convo.filterQuestions')}
              </ChipButton>
            </div>
          </div>
        </div>

        <div
          style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          {documentNotes && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '10px',
                background: theme.bgCanvas,
                border: `1px solid ${theme.border}`,
              }}
            >
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: theme.textSecondary,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  marginBottom: '6px',
                }}
              >
                {t('convo.documentNotes')}
              </div>
              <div
                dir="auto"
                style={{
                  fontSize: '14px',
                  color: theme.textPrimary,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {documentNotes}
              </div>
            </div>
          )}

          {(conversation?.open_questions ?? 0) > 0 && (
            <div
              role="status"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '6px 16px',
                padding: '10px 14px',
                borderRadius: '10px',
                background: theme.warningBg,
                border: `1px solid ${theme.warningBorder}`,
                color: theme.textPrimary,
                fontSize: '14px',
              }}
            >
              <b>{t('convo.openQuestions', { n: conversation?.open_questions ?? 0 })}</b>
              {(conversation?.my_open_questions ?? 0) > 0 && (
                <b style={{ color: theme.warning }}>
                  {t('convo.waitingForYou', { n: conversation?.my_open_questions ?? 0 })}
                </b>
              )}
            </div>
          )}

          {conversation?.truncated && (
            <div style={{ fontSize: '13px', color: theme.textSecondary }}>
              {t('convo.truncated', { shown: all.length, total: conversation.total ?? all.length })}
            </div>
          )}

          {loading && !conversation && (
            <div
              style={{
                padding: '24px',
                textAlign: 'center',
                color: theme.textSecondary,
                fontSize: '14px',
              }}
            >
              {t('convo.loading')}
            </div>
          )}
          {!loading && (error ?? !conversation) && (
            <div
              role="alert"
              style={{
                padding: '24px',
                textAlign: 'center',
                color: theme.textSecondary,
                fontSize: '14px',
              }}
            >
              {t('convo.unavailable')}
            </div>
          )}
          {conversation && visible.length === 0 && (
            <div
              style={{
                padding: '24px',
                textAlign: 'center',
                color: theme.textSecondary,
                fontSize: '14px',
              }}
            >
              {filter === 'messages' ? t('convo.emptyMessages') : t('convo.empty')}
            </div>
          )}
          {conversation && visible.length > 0 && (
            <ol
              aria-label={t('convo.feedLabel')}
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              {visible.map((e) => (
                <li key={e.id}>{e.source === 'event' ? renderEvent(e) : renderMessage(e)}</li>
              ))}
            </ol>
          )}
        </div>

        {conversation && (
          <div
            style={{
              padding: '16px 20px 20px',
              borderTop: `1px solid ${theme.border}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div
              role="group"
              aria-label={t('convo.modeLabel')}
              style={{ display: 'flex', gap: '8px' }}
            >
              <ChipButton
                selected={mode === 'message'}
                onClick={() => {
                  setMode('message')
                }}
              >
                {t('convo.modeMessage')}
              </ChipButton>
              <ChipButton
                selected={mode === 'question'}
                onClick={() => {
                  setMode('question')
                }}
              >
                {t('convo.modeQuestion')}
              </ChipButton>
            </div>
            {mode === 'question' && (
              <div style={{ maxWidth: '420px' }}>
                <Select
                  field
                  label={t('convo.askWho')}
                  value={askedId}
                  onChange={(e) => {
                    setAskedId(e.target.value)
                  }}
                  options={[
                    {
                      value: '',
                      label: people.length > 0 ? t('convo.choosePerson') : t('convo.noPeople'),
                    },
                    ...people.map((p) => ({ value: p.id, label: personLabel(p) })),
                  ]}
                />
              </div>
            )}
            <label ref={composer} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: theme.textPrimary }}>
                {mode === 'question' ? t('convo.writeQuestion') : t('convo.write')}
              </span>
              <Textarea
                field
                rows={3}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                }}
                placeholder={t('convo.placeholder')}
                error={
                  tooLong
                    ? t('convo.tooLong', { length, max: CONVERSATION_MESSAGE_MAX })
                    : undefined
                }
              />
            </label>
            <FilePicker files={files} onChange={setFiles} disabled={busy} />
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
              {lines.length > 0 && (
                <div style={{ minWidth: 0, flex: '1 1 260px', maxWidth: '420px' }}>
                  <Select
                    field
                    label={t('convo.about')}
                    value={lineId}
                    onChange={(e) => {
                      setLineId(e.target.value)
                    }}
                    options={[
                      { value: '', label: t('convo.wholeDocument') },
                      ...lines.map((l) => ({ value: l.id, label: l.label })),
                    ]}
                  />
                </div>
              )}
              <div style={{ marginInlineStart: 'auto' }}>
                <ActionButton variant="solid" disabled={!canSend} loading={busy} onClick={send}>
                  {mode === 'question' ? t('convo.ask') : t('convo.send')}
                </ActionButton>
              </div>
            </div>
            <div style={{ fontSize: '12px', color: theme.textSecondary }}>
              {t('convo.permanent')}
            </div>
          </div>
        )}
      </Card>
      {/* the same conversation drawn into the floating window, as a portal: the language, theme and data are this page's own */}
      {!inWindow &&
        pip.win &&
        createPortal(
          <div
            style={{
              minHeight: '100vh',
              boxSizing: 'border-box',
              padding: '12px',
              background: theme.bgCanvas,
            }}
          >
            <ConversationTab
              docType={docType}
              docId={docId}
              actionLabel={actionLabel}
              actionTone={actionTone}
              systemActor={systemActor}
              documentNotes={documentNotes}
              lines={lines}
              flaggedLines={flaggedLines}
              inWindow
              win={pip.win}
            />
          </div>,
          pip.win.document.body,
        )}
    </>
  )
}
