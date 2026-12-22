// The status colours of the Handover, Risk Register and Meetings tabs (the shared project-tab frame). A status word is drawn as a pill whose
// colours come from the theme (never a hard-coded hex); this file only decides WHICH tone a status gets, so a test pins every mapping and the
// pill component stays dumb. Pure.

import type { ThemeTokens } from '../theme/tokens'

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface ToneColors {
  bg: string
  fg: string
  border: string
}

/** The pill colours of a tone in the current theme. */
export function toneColors(theme: ThemeTokens, tone: Tone): ToneColors {
  switch (tone) {
    case 'accent':
      return { bg: theme.accentBg, fg: theme.accentSolid, border: theme.accentBorder }
    case 'success':
      return { bg: theme.successBg, fg: theme.success, border: theme.successBorder }
    case 'warning':
      return { bg: theme.warningBg, fg: theme.warning, border: theme.warningBorder }
    case 'danger':
      return { bg: theme.dangerBg, fg: theme.danger, border: theme.dangerBorder }
    default:
      return { bg: theme.bgCanvas, fg: theme.textSecondary, border: theme.border }
  }
}
