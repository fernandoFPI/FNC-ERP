import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'

// A document preview with Print / Save as PDF, for the printed forms that have no page of their own to show it in
// (the requester's popups). The document is built by one of the lib/*Html.ts builders and handed in as `html`.
export function PrintPreviewModal({
  open,
  onClose,
  title,
  iframeTitle,
  html,
}: {
  open: boolean
  onClose: () => void
  title: string
  iframeTitle: string
  html: string
}) {
  const { t } = useTranslation()
  const iframeRef = useRef<HTMLIFrameElement>(null)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="2xl"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('fin.expDetail.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => iframeRef.current?.contentWindow?.print()}
          >
            {t('fin.expDetail.printSaveAsPdf')}
          </Button>
        </>
      }
    >
      <iframe
        ref={iframeRef}
        srcDoc={html}
        title={iframeTitle}
        style={{
          width: '100%',
          height: '68vh',
          border: 'none',
          display: 'block',
          background: '#f3f4f6',
        }}
      />
    </Modal>
  )
}
