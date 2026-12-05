// The last step of the Invoice Builder printed the raw key "fin.invBuilder.invoiceFor" under "Ready to create invoice":
// that <Trans> key had no text in either locale file (playbook #51). This renders the real <Trans> the way the builder
// does, in both languages, and checks the text is words with the project name in the highlighted part.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Trans } from 'react-i18next'
import i18n from '../index'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe.each(['en', 'ar'])('Invoice Builder confirm step in %s', (lang) => {
  it('"Invoice for <project>" is real text with the project name highlighted', async () => {
    await i18n.changeLanguage(lang)
    render(
      <p>
        <Trans
          i18nKey="fin.invBuilder.invoiceFor"
          values={{ projectName: 'Ratawi Field Road Traffic Signs' }}
          components={[<strong data-testid="hl" />]}
        />
      </p>,
    )
    expect(document.body.textContent).not.toContain('fin.invBuilder')
    expect(screen.getByTestId('hl').textContent).toBe('Ratawi Field Road Traffic Signs')
  })
})
