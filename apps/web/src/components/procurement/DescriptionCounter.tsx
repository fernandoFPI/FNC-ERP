import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import {
  PO_LINE_DESCRIPTION_MAX_LENGTH,
  descriptionLength,
  showDescriptionCounter,
} from '../../lib/poLineDescription'

/**
 * "1,950 / 2,000" under a line's description box, shown only when it is getting long. At the limit it turns red and says the
 * box stops there: the box also refuses more characters (`maxLength`), so a pasted specification is cut at the limit rather
 * than failing at Create (playbook #211).
 */
export function DescriptionCounter({ value }: { value: string }) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  if (!showDescriptionCounter(value)) return null
  const length = descriptionLength(value)
  const atLimit = length >= PO_LINE_DESCRIPTION_MAX_LENGTH
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        fontSize: '12px',
        fontVariantNumeric: 'tabular-nums',
        color: atLimit ? theme.danger : theme.textSecondary,
        fontWeight: atLimit ? 600 : 400,
      }}
    >
      {atLimit
        ? t('req.form.descriptionAtLimit', {
            max: PO_LINE_DESCRIPTION_MAX_LENGTH.toLocaleString('en-US'),
          })
        : t('req.form.descriptionCounter', {
            n: length.toLocaleString('en-US'),
            max: PO_LINE_DESCRIPTION_MAX_LENGTH.toLocaleString('en-US'),
          })}
    </div>
  )
}
