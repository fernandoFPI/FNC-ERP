import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import i18n from '../../../i18n'
import { DescriptionCounter } from '../DescriptionCounter'
import { PO_LINE_DESCRIPTION_MAX_LENGTH } from '../../../lib/poLineDescription'

const show = (value: string) =>
  render(
    <ThemeProvider>
      <DescriptionCounter value={value} />
    </ThemeProvider>,
  )

afterEach(async () => {
  if (i18n.language !== 'en') {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  }
})

describe('the description counter', () => {
  it('draws nothing under a short description', () => {
    const { container } = show('a short one')
    expect(container).toBeEmptyDOMElement()
  })

  it('says how many characters are used once the text is long', () => {
    show('x'.repeat(1700))
    expect(screen.getByRole('status')).toHaveTextContent('1,700 / 2,000 characters')
  })

  it('turns red at the limit and says the text stops there', () => {
    show('x'.repeat(PO_LINE_DESCRIPTION_MAX_LENGTH))
    const el = screen.getByRole('status')
    expect(el).toHaveTextContent('The limit of 2,000 characters is reached: the text stops here.')
    expect(el).toHaveStyle({ color: themes['light-flat'].danger })
  })

  it('is not red below the limit', () => {
    show('x'.repeat(1700))
    expect(screen.getByRole('status')).not.toHaveStyle({ color: themes['light-flat'].danger })
  })

  it('reads in Arabic too', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    show('x'.repeat(1700))
    expect(screen.getByRole('status').textContent).toMatch(/حرف/)
    expect(screen.getByRole('status').textContent).not.toMatch(/req\.form/)
  })
})
