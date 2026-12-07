// The route of the conversation window (lib/conversationWindow.ts opens it): the Conversation of one requisition or purchase
// order on a page of its own, outside the app shell, to sit beside the document. The same tab also floats as a picture-in-picture
// window (ConversationTab draws itself into it), which has no address bar. This window loads only the conversation, not the
// document, so it has no "About line" picker and no list of lines flagged right now; the flags each rejection made are in the feed.
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ConversationTab } from '../../components/procurement/ConversationTab'
import type { ConversationDocType } from '../../graphql/conversation'
import {
  getRequisitionLogActionLabel,
  getRequisitionLogActionTone,
} from '../../lib/requisition-constants'
import { getPOLogActionLabel, getPOLogActionTone } from '../../lib/po-constants'
import { saveConversationGeometry, windowGeometry } from '../../lib/conversationWindow'

export default function ConversationWindowPage({ docType }: { docType: ConversationDocType }) {
  const { id } = useParams<{ id: string }>()
  const { t } = useTranslation()
  const { theme } = useTheme()
  const isReq = docType === 'requisition'

  // Remember where the person put this window (second screen, size) for the next time it is opened
  useEffect(() => {
    let last = ''
    const save = () => {
      const text = JSON.stringify(windowGeometry(window))
      if (text === last) return
      last = text
      saveConversationGeometry(windowGeometry(window))
    }
    const timer = window.setInterval(save, 1500)
    window.addEventListener('resize', save)
    window.addEventListener('beforeunload', save)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', save)
      window.removeEventListener('beforeunload', save)
    }
  }, [])

  return (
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
        docId={id ?? ''}
        actionLabel={isReq ? getRequisitionLogActionLabel : getPOLogActionLabel}
        actionTone={isReq ? getRequisitionLogActionTone : getPOLogActionTone}
        systemActor={t(isReq ? 'req.detail.systemActor' : 'po.detail.systemActor')}
        inWindow
        win={window}
      />
    </div>
  )
}
