// The Bid pricing panel of the Bidding tab (playbook #188).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'
import i18n from '../../../i18n'
import { BidPricingPanel } from '../BidPricingPanel'

const mocks = vi.hoisted(() => ({ set: vi.fn() }))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useMutation: () => [mocks.set, { loading: false }] }
})

const PROJECT = {
  projectValue: 45100,
  rfqEstimatedCost: 31200.5,
  whtApplies: false,
  whtScenario: null,
  whtRate: 0,
}

function renderPanel(over: Partial<React.ComponentProps<typeof BidPricingPanel>> = {}) {
  const props = { projectId: 'p-1', currency: 'USD', project: PROJECT, canEdit: true, ...over }
  const view = render(
    <ThemeProvider>
      <BidPricingPanel {...props} />
    </ThemeProvider>,
  )
  const again = (next: Partial<React.ComponentProps<typeof BidPricingPanel>>) => {
    view.rerender(
      <ThemeProvider>
        <BidPricingPanel {...props} {...next} />
      </ThemeProvider>,
    )
  }
  return { ...view, again }
}

const box = (label: string): HTMLInputElement => {
  const el = screen.getByText(label).closest('div')?.querySelector('input')
  if (!el) throw new Error(`no box under "${label}"`)
  return el
}
const bid = () => box('Bid Price (USD)')
const cost = () => box('Internal Cost Estimate (USD)')
const typeIn = (el: HTMLInputElement, value: string) => {
  fireEvent.change(el, { target: { value } })
}
const save = () => screen.getByRole('button', { name: 'Save bid pricing' })
const sent = () => (mocks.set.mock.calls as [{ variables: unknown }][]).map((c) => c[0].variables)
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  mocks.set.mockReset().mockResolvedValue({ data: {} })
  useToastStore.setState({ toasts: [] })
})

describe('the figures', () => {
  it('shows the title, the hint, the two figures with the currency, and the tax off', () => {
    renderPanel()
    expect(screen.getByRole('region', { name: 'Bid pricing' })).toBeInTheDocument()
    expect(screen.getByText(/Set when the bid is prepared/)).toBeInTheDocument()
    expect(bid().value).toBe('45100')
    expect(cost().value).toBe('31200.5')
    expect(screen.getByLabelText('Apply WHT to this project')).not.toBeChecked()
    expect(screen.getByText(/No withholding tax on this project/)).toBeInTheDocument()
    expect(
      screen.getByText('Pricing material: hidden from technical-only team members.'),
    ).toBeInTheDocument()
  })

  it('names the project currency on both figures', () => {
    renderPanel({ currency: 'IQD' })
    expect(screen.getByText('Bid Price (IQD)')).toBeInTheDocument()
    expect(screen.getByText('Internal Cost Estimate (IQD)')).toBeInTheDocument()
  })

  it('shows empty boxes for a project with no figures yet', () => {
    renderPanel({ project: {} })
    expect(bid().value).toBe('')
    expect(cost().value).toBe('')
  })
})

describe('saving', () => {
  it('is held back until something changes', () => {
    renderPanel()
    expect(save()).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Discard changes' })).not.toBeInTheDocument()
    typeIn(bid(), '50000')
    expect(save()).toBeEnabled()
  })

  it('sends only the figure that changed, with the project id', async () => {
    renderPanel()
    typeIn(cost(), '800')
    fireEvent.click(save())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(sent()[0]).toEqual({ projectId: 'p-1', input: { rfqEstimatedCost: 800 } })
    await waitFor(() => {
      expect(toasts()).toContain('Bid pricing saved')
    })
  })

  it('clearing a figure sends null', async () => {
    renderPanel()
    typeIn(bid(), '')
    fireEvent.click(save())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(sent()[0]).toEqual({ projectId: 'p-1', input: { projectValue: null } })
  })

  it('a bad figure is said, nothing is sent, and the rest of the form is not blamed', () => {
    renderPanel()
    typeIn(bid(), '12.345')
    expect(screen.queryByText('At most two decimals')).not.toBeInTheDocument()
    fireEvent.click(save())
    expect(screen.getByText('At most two decimals')).toBeInTheDocument()
    expect(mocks.set).not.toHaveBeenCalled()
    typeIn(bid(), '-3')
    expect(screen.getByText('Cannot be negative')).toBeInTheDocument()
    typeIn(bid(), 'abc')
    expect(screen.getByText('Enter a number')).toBeInTheDocument()
    typeIn(bid(), '99999999999999999')
    expect(screen.getByText('That figure is too large')).toBeInTheDocument()
  })

  it('a refusal from the server is shown as a message and the typed figures stay', async () => {
    mocks.set.mockRejectedValue(
      new Error('Bid pricing is not available to technical team members of this project'),
    )
    renderPanel()
    typeIn(bid(), '50000')
    fireEvent.click(save())
    await waitFor(() => {
      expect(toasts()).toContain(
        'Bid pricing is not available to technical team members of this project',
      )
    })
    expect(bid().value).toBe('50000')
    expect(save()).toBeEnabled()
    expect(toasts()).not.toContain('Bid pricing saved')
  })

  it('Discard changes puts the stored figures back', () => {
    renderPanel()
    typeIn(bid(), '1')
    typeIn(cost(), '2')
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(bid().value).toBe('45100')
    expect(cost().value).toBe('31200.5')
    expect(save()).toBeDisabled()
  })

  it('takes the new figures when the project changes underneath it (a save, or someone else)', () => {
    const { again } = renderPanel()
    typeIn(bid(), '1')
    again({ project: { ...PROJECT, projectValue: 60000 } })
    expect(bid().value).toBe('60000')
    expect(save()).toBeDisabled()
  })
})

describe('the withholding tax', () => {
  it('ticking it shows scenario, a 3% rate and no estimate until there is a price', () => {
    renderPanel({ project: { ...PROJECT, projectValue: null } })
    fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
    expect(screen.getByText('WHT scenario')).toBeInTheDocument()
    expect(screen.getByText('Client withholds & pays tax authority')).toBeInTheDocument()
    expect(box('WHT rate (%)').value).toBe('3')
    expect(screen.getByTestId('bid-pricing-estimated-wht')).toHaveTextContent('—')
    expect(screen.getByText('Enter the Bid Price to see the amount')).toBeInTheDocument()
  })

  it('the estimate follows the price and the rate as they are typed, in the project currency', () => {
    renderPanel()
    fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
    expect(screen.getByTestId('bid-pricing-estimated-wht').textContent).toMatch(
      /^1,?353(\.00)? USD$/,
    )
    expect(screen.getByText('Bid Price × rate')).toBeInTheDocument()
    typeIn(box('WHT rate (%)'), '5')
    expect(screen.getByTestId('bid-pricing-estimated-wht').textContent).toMatch(
      /^2,?255(\.00)? USD$/,
    )
    typeIn(bid(), '200000')
    expect(screen.getByTestId('bid-pricing-estimated-wht').textContent).toMatch(
      /^10,?000(\.00)? USD$/,
    )
  })

  it('saving the tax sends the whole setting, and only that', async () => {
    renderPanel()
    fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
    typeIn(box('WHT rate (%)'), '3.25')
    fireEvent.click(save())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(sent()[0]).toEqual({
      projectId: 'p-1',
      input: { whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.0325 },
    })
  })

  it('the other scenario can be chosen and is sent', async () => {
    renderPanel()
    fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
    fireEvent.click(screen.getByText('Client withholds & pays tax authority'))
    fireEvent.mouseDown(screen.getByText('Client pays full — FNC remits annually'))
    fireEvent.click(save())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(sent()[0]).toMatchObject({
      input: { whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.03 },
    })
  })

  it('opens with the stored setting, and unticking it sends only the off switch', async () => {
    renderPanel({
      project: { ...PROJECT, whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.0325 },
    })
    expect(screen.getByLabelText('Apply WHT to this project')).toBeChecked()
    expect(box('WHT rate (%)').value).toBe('3.25')
    expect(screen.getByText('Client pays full — FNC remits annually')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
    fireEvent.click(save())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(sent()[0]).toEqual({ projectId: 'p-1', input: { whtApplies: false } })
  })

  it('a rate the server would refuse is said and nothing is sent', () => {
    renderPanel()
    fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
    for (const bad of ['150', '3.456', '-1', '']) {
      typeIn(box('WHT rate (%)'), bad)
      fireEvent.click(save())
      expect(screen.getByText('0 to 100, up to 2 decimals'), `"${bad}"`).toBeInTheDocument()
    }
    expect(mocks.set).not.toHaveBeenCalled()
  })
})

describe('someone who may look but not change', () => {
  it('sees the figures as text, with no box and no Save', () => {
    renderPanel({ canEdit: false })
    expect(screen.queryByRole('button', { name: 'Save bid pricing' })).not.toBeInTheDocument()
    expect(document.querySelector('input')).toBeNull()
    expect(screen.getByText('You can view this but not change it.')).toBeInTheDocument()
    expect(screen.getByText(/45,?100(\.00)? USD/)).toBeInTheDocument()
    expect(screen.getByText(/31,?200(\.5|\.50)? USD/)).toBeInTheDocument()
  })

  it('says "Not set" for a figure that has none, and shows the tax terms when it applies', () => {
    renderPanel({
      canEdit: false,
      project: {
        projectValue: null,
        rfqEstimatedCost: null,
        whtApplies: true,
        whtScenario: 'fnc_pays',
        whtRate: 0.05,
      },
    })
    expect(screen.getAllByText('Not set')).toHaveLength(2)
    expect(screen.getByText(/5% · Client pays full — FNC remits annually/)).toBeInTheDocument()
  })

  it('shows Not set for the tax when it is off', () => {
    renderPanel({ canEdit: false })
    expect(screen.getAllByText('Not set')).toHaveLength(1)
  })
})

describe('in Arabic', () => {
  it('has its title and button in Arabic', async () => {
    await i18n.changeLanguage('ar')
    try {
      renderPanel()
      expect(screen.getByRole('region', { name: 'تسعير العطاء' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'حفظ تسعير العطاء' })).toBeInTheDocument()
      expect(screen.queryByText(/proj\.bidPricing/)).not.toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
