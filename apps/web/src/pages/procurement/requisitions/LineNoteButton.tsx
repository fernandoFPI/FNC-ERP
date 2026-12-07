import { useTranslation } from 'react-i18next'
import { useTheme } from '../../../theme/ThemeContext'

// The note button of a line, on the requisition page and on the purchase order page: "+ Note" while nobody has written about the
// line, "💬 N" once there are messages about it. A click switches the page to its Conversation tab with this line chosen
// ("About"), because a note on a line is a conversation message about that line (migration 351). Flags and "resolve" were dropped
// with the old comments dialog. Kept as its own small component for the reason LineCommentsModal was: RequisitionDetail.tsx is
// large enough to push esbuild over a memory ceiling in vitest.
export function LineNoteButton({ count, onClick }: { count: number; onClick: () => void }) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const label = count > 0 ? `💬 ${count}` : t('req.detail.addNote')

  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        cursor: 'pointer',
        background: count > 0 ? `${theme.accent}12` : theme.bgSurface,
        border: `1px solid ${count > 0 ? theme.accent : theme.border}`,
        borderRadius: '6px',
        padding: '4px 10px',
        fontSize: '12px',
        color: count > 0 ? theme.accent : theme.textSecondary,
        display: 'flex',
        alignItems: 'center',
        gap: '5px',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  )
}
