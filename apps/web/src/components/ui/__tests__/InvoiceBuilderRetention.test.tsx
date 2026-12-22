// Retention on the create-invoice wizard (migration 360, playbook #195): a Retention % box (0 by default) on the
// options step, the amount held back shown before Net Payable, and the fraction sent with the invoice.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { InvoiceBuilder, type InvoiceBuilderResult } from '../InvoiceBuilder'
import { ThemeProvider } from '../../../theme/ThemeContext'

function setup() {
  const onConfirm = vi.fn<[InvoiceBuilderResult], Promise<void>>().mockResolvedValue(undefined)
  render(
    <ThemeProvider>
      <InvoiceBuilder
        open
        projectId="p1"
        projectName="Cool shack"
        currency="USD"
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    </ThemeProvider>,
  )
  return onConfirm
}

const next = () => fireEvent.click(screen.getByText('Next →'))
// The shared Input does not tie its label to the box: find the box inside the Retention card.
const retentionBox = () => {
  const box = screen.getByTestId('invoice-retention').querySelector('input')
  if (!box) throw new Error('no retention box')
  return box
}

/** One line, 2 x 500 = 1,000, then the options step. */
function toOptionsStep() {
  next()
  fireEvent.click(screen.getByText('+ Add Line'))
  fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: 'Chairs' } })
  const [qty, price] = screen.getAllByRole('spinbutton')
  fireEvent.change(qty, { target: { value: '2' } })
  fireEvent.change(price, { target: { value: '500' } })
  next()
}

async function confirm(onConfirm: ReturnType<typeof setup>): Promise<InvoiceBuilderResult> {
  fireEvent.click(screen.getByText('Proceed →'))
  fireEvent.click(screen.getByText('Create Invoice'))
  await vi.waitFor(() => {
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
  return onConfirm.mock.calls[0][0]
}

describe('InvoiceBuilder: retention', () => {
  it('has a Retention % box that starts at 0 and says what it does', () => {
    setup()
    toOptionsStep()
    expect(retentionBox().value).toBe('0')
    expect(screen.getByText(/held back from the amount payable now/i)).toBeTruthy()
  })

  it('sends none (0) when the box was never touched', async () => {
    const onConfirm = setup()
    toOptionsStep()
    expect((await confirm(onConfirm)).retention_pct).toBe(0)
  })

  it('sends the percentage as a fraction', async () => {
    const onConfirm = setup()
    toOptionsStep()
    fireEvent.change(retentionBox(), { target: { value: '10' } })
    expect((await confirm(onConfirm)).retention_pct).toBe(0.1)
  })

  it('keeps two decimals of a percent exactly (3.33 is 0.0333)', async () => {
    const onConfirm = setup()
    toOptionsStep()
    fireEvent.change(retentionBox(), { target: { value: '3.33' } })
    expect((await confirm(onConfirm)).retention_pct).toBe(0.0333)
  })

  it('shows the amount held back before Net Payable, and a net that is after it', () => {
    setup()
    toOptionsStep()
    fireEvent.change(retentionBox(), { target: { value: '10' } })
    expect(screen.getByText('Retention (10%)')).toBeTruthy()
    expect(screen.getByText('− 100 USD')).toBeTruthy()
    const net = screen.getByText('Net Payable').parentElement
    expect(net?.textContent).toMatch(/900/)
    expect(net?.textContent).not.toMatch(/1,000/)
  })

  it('shows no retention row when it is 0', () => {
    setup()
    toOptionsStep()
    expect(screen.queryByText(/^Retention \(/)).toBeNull()
  })

  it('holds Proceed back and says why for a figure the server would refuse', () => {
    setup()
    toOptionsStep()
    for (const bad of ['101', '-1', '3.333']) {
      fireEvent.change(retentionBox(), { target: { value: bad } })
      expect(screen.getByText(/0 to 100, with at most two decimals/i), bad).toBeTruthy()
      expect(screen.getByText('Proceed →').closest('button')?.disabled, bad).toBe(true)
    }
    fireEvent.change(retentionBox(), { target: { value: '5' } })
    expect(screen.queryByText(/0 to 100, with at most two decimals/i)).toBeNull()
    expect(screen.getByText('Proceed →').closest('button')?.disabled).toBe(false)
  })

  it('forgets the retention when the wizard is closed and opened again', () => {
    setup()
    toOptionsStep()
    fireEvent.change(retentionBox(), { target: { value: '10' } })
    fireEvent.click(screen.getByText('← Back'))
    fireEvent.click(screen.getByText('← Back'))
    fireEvent.click(screen.getByText('Cancel'))
    toOptionsStep()
    expect(retentionBox().value).toBe('0')
  })

  it('treats an empty box as none', async () => {
    const onConfirm = setup()
    toOptionsStep()
    fireEvent.change(retentionBox(), { target: { value: '' } })
    expect((await confirm(onConfirm)).retention_pct).toBe(0)
  })
})
