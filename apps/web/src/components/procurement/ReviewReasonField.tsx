import { useTranslation } from 'react-i18next'
import { Textarea } from '../ui/Textarea'

/** The longest reason the server accepts (lib/requisitionReview.ts, REVIEW_REASON_MAX). */
export const REVIEW_REASON_MAX = 500

/**
 * "Why are you making this change?": every change the organizer makes in the review needs one (migration 341, playbook #147) and the
 * approver reads it next to the change. One box for every dialog that makes a change, so they all say it the same way. The server is
 * the authority; the dialog also refuses an empty one before sending anything.
 */
export function ReviewReasonField({
  value,
  onChange,
  disabled = false,
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <Textarea
      field
      label={t('req.review.changeReasonLabel')}
      placeholder={t('req.review.changeReasonPlaceholder')}
      value={value}
      rows={2}
      disabled={disabled}
      onChange={(e) => {
        onChange(e.target.value.slice(0, REVIEW_REASON_MAX))
      }}
    />
  )
}
