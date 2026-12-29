// The Bid pricing panel at the top of a project's Bidding tab (playbook #188): Bid Price, Internal Cost Estimate
// and the withholding tax settings. They used to be typed on the New RFQ / Edit Project form, long before there was
// anything to price; they belong where the bid is prepared. The panel sends only what changed (the server leaves a
// field it is not given alone and clears one given as null), and the server decides who may use it: the people who
// may edit the Bidding tab and are not a plain technical member of the project, the same rule as the Commercial bid.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation } from '@apollo/client'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { SET_PROJECT_BID_PRICING } from '../../graphql/projects'
import { Input } from '../ui/Input'
import { Checkbox } from '../ui/Checkbox'
import { ActionButton } from '../ui/ActionButton'
import { SearchableSelect } from '../ui/SearchableSelect'
import { formatCurrency } from '../../lib/format'
import {
  estimateProjectWht,
  whtRateFromPercent,
  type ProjectWhtScenario,
} from '../../lib/projectWht'
import {
  amountToReceive,
  draftFromProject,
  parseMoneyText,
  planBidPricingSave,
  type BidPricingDraft,
  type BidPricingSource,
  type MoneyProblem,
} from '../../lib/projectBidPricing'

interface Props {
  projectId: string
  /** The project's own currency: what the Bid Price and the estimate are labelled with. */
  currency: string
  project: BidPricingSource
  /** May this person change the figures? (The server checks again.) */
  canEdit: boolean
}

const PROBLEM_KEY: Record<MoneyProblem, string> = {
  number: 'proj.bidPricing.errNumber',
  negative: 'proj.bidPricing.errNegative',
  decimals: 'proj.bidPricing.errDecimals',
  large: 'proj.bidPricing.errLarge',
}

export function BidPricingPanel({ projectId, currency, project, canEdit }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [setPricing, { loading: saving }] = useMutation(SET_PROJECT_BID_PRICING)

  const initial = useMemo(
    () => draftFromProject(project),
    [
      project.projectValue,
      project.rfqEstimatedCost,
      project.whtApplies,
      project.whtScenario,
      project.whtRate,
    ],
  )
  const [draft, setDraft] = useState<BidPricingDraft>(initial)
  const [showErrors, setShowErrors] = useState(false)
  // A save (or a change made elsewhere) brings new figures: show them.
  useEffect(() => {
    setDraft(initial)
    setShowErrors(false)
  }, [initial])

  const plan = planBidPricingSave(initial, draft)
  const problemText = (p?: MoneyProblem) => (showErrors && p ? t(PROBLEM_KEY[p]) : undefined)

  const save = async () => {
    setShowErrors(true)
    if (!plan.input) return
    try {
      await setPricing({ variables: { projectId, input: plan.input } })
      addToast({ type: 'success', message: t('proj.bidPricing.saved') })
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const label: CSSProperties = {
    fontSize: '12px',
    fontWeight: 500,
    color: theme.textSecondary,
    marginBottom: '5px',
    display: 'block',
  }
  const set = <K extends keyof BidPricingDraft>(key: K, value: BidPricingDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }))
  }

  const bidValue = parseMoneyText(draft.projectValue)
  const rate = whtRateFromPercent(draft.whtRatePct)
  const whtAmount = estimateProjectWht(bidValue.ok ? bidValue.value : null, rate)

  const readRow = (text: string, value: string) => (
    <div
      style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}
    >
      <span style={{ color: theme.textSecondary }}>{text}</span>
      <strong style={{ color: theme.textPrimary, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </strong>
    </div>
  )

  // From the SAVED figures only: it appears, and changes, when Save bid pricing goes through.
  const receive = amountToReceive(project)
  const receiveCard = receive && (
    <section
      aria-label={t('proj.bidPricing.receiveTitle')}
      data-testid="bid-amount-to-receive"
      style={{
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        borderRadius: '12px',
        padding: '18px 20px',
        marginBottom: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: '15px', fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.bidPricing.receiveTitle')}
        </div>
        <div
          data-testid="bid-amount-to-receive-figure"
          style={{
            fontSize: '20px',
            fontWeight: 700,
            color: theme.textPrimary,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {formatCurrency(receive.amount, currency)}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {readRow(t('proj.bidPricing.receiveBid'), formatCurrency(receive.bidPrice, currency))}
        {receive.mode === 'client_withholds' &&
          readRow(
            t('proj.bidPricing.receiveLessWht', { rate: receive.ratePct }),
            `− ${formatCurrency(receive.deducted, currency)}`,
          )}
      </div>
      <div style={{ fontSize: '12px', color: theme.textSecondary }}>
        {receive.mode === 'no_wht' && t('proj.bidPricing.receiveNoWht')}
        {receive.mode === 'client_withholds' && t('proj.bidPricing.receiveClientWithholds')}
        {receive.mode === 'fnc_pays' &&
          t('proj.bidPricing.receiveFncPays', {
            amount: formatCurrency(receive.wht ?? 0, currency),
          })}
      </div>
      {canEdit && plan.changed && (
        <div style={{ fontSize: '12px', color: theme.warning }}>
          {t('proj.bidPricing.receiveUnsaved')}
        </div>
      )}
    </section>
  )

  const panel = (
    <section
      aria-label={t('proj.bidPricing.title')}
      data-testid="bid-pricing-panel"
      style={{
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        borderRadius: '12px',
        padding: '18px 20px',
        marginBottom: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
      }}
    >
      <div>
        <div style={{ fontSize: '15px', fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.bidPricing.title')}
        </div>
        <div style={{ fontSize: '12px', color: theme.textSecondary, marginTop: '2px' }}>
          {canEdit ? t('proj.bidPricing.hint') : t('proj.bidPricing.readOnlyHint')}
        </div>
      </div>

      {canEdit ? (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '14px',
            }}
          >
            <Input
              field
              label={t('proj.bidPricing.bidPrice', { currency })}
              value={draft.projectValue}
              inputMode="decimal"
              placeholder="0.00"
              error={problemText(plan.errors.projectValue)}
              onChange={(e) => {
                set('projectValue', e.target.value)
              }}
            />
            <div>
              <Input
                field
                label={t('proj.bidPricing.internalCost', { currency })}
                value={draft.rfqEstimatedCost}
                inputMode="decimal"
                placeholder="0.00"
                error={problemText(plan.errors.rfqEstimatedCost)}
                onChange={(e) => {
                  set('rfqEstimatedCost', e.target.value)
                }}
              />
              <div style={{ fontSize: '11px', color: theme.textSecondary, marginTop: '4px' }}>
                {t('proj.bidPricing.internalCostHint')}
              </div>
            </div>
          </div>

          <div
            style={{
              borderTop: `1px solid ${theme.border}`,
              paddingTop: '14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <Checkbox
              label={t('proj.form.applyWhtToThisProject')}
              checked={draft.whtApplies}
              onChange={(checked) => {
                set('whtApplies', checked)
              }}
            />
            {draft.whtApplies ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '14px',
                  alignItems: 'start',
                }}
              >
                <SearchableSelect
                  field
                  label={t('proj.form.whtScenario')}
                  value={draft.whtScenario}
                  onChange={(v) => {
                    set(
                      'whtScenario',
                      v === 'fnc_pays' ? ('fnc_pays' as ProjectWhtScenario) : 'client_withholds',
                    )
                  }}
                  options={[
                    {
                      value: 'client_withholds',
                      label: t('proj.form.clientWithholdsPaysTaxAuthority'),
                    },
                    { value: 'fnc_pays', label: t('proj.form.clientPaysFullFncRemitsAnnually') },
                  ]}
                />
                <Input
                  field
                  label={t('proj.form.whtRate')}
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={draft.whtRatePct}
                  error={
                    showErrors && plan.errors.whtRate ? t('proj.form.whtRateInvalid') : undefined
                  }
                  onChange={(e) => {
                    set('whtRatePct', e.target.value)
                  }}
                />
                <div>
                  <span style={label}>{t('proj.form.estimatedWht')}</span>
                  <div
                    data-testid="bid-pricing-estimated-wht"
                    style={{
                      minHeight: '40px',
                      display: 'flex',
                      alignItems: 'center',
                      padding: '0 12px',
                      borderRadius: '10px',
                      border: `1px solid ${theme.border}`,
                      fontWeight: whtAmount === null ? 400 : 700,
                      color: whtAmount === null ? theme.textSecondary : theme.textPrimary,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {whtAmount === null ? '—' : formatCurrency(whtAmount, currency)}
                  </div>
                  <div style={{ fontSize: '11px', color: theme.textSecondary, marginTop: '4px' }}>
                    {whtAmount === null
                      ? t('proj.form.enterBidPriceToSeeWht')
                      : t('proj.form.bidPriceTimesRate')}
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '12px', color: theme.textSecondary }}>
                {t('proj.form.whtOffHint')}
              </div>
            )}
          </div>

          <div
            style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}
          >
            {plan.changed && (
              <ActionButton
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setDraft(initial)
                  setShowErrors(false)
                }}
              >
                {t('proj.bidPricing.reset')}
              </ActionButton>
            )}
            <ActionButton
              variant="solid"
              loading={saving}
              disabled={!plan.changed || saving}
              onClick={() => void save()}
            >
              {saving ? t('proj.bidPricing.saving') : t('proj.bidPricing.save')}
            </ActionButton>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {readRow(
            t('proj.bidPricing.bidPrice', { currency }),
            project.projectValue != null
              ? formatCurrency(project.projectValue, currency)
              : t('proj.bidPricing.notSet'),
          )}
          {readRow(
            t('proj.bidPricing.internalCost', { currency }),
            project.rfqEstimatedCost != null
              ? formatCurrency(project.rfqEstimatedCost, currency)
              : t('proj.bidPricing.notSet'),
          )}
          {readRow(
            t('proj.form.withholdingTax'),
            project.whtApplies === true
              ? `${initial.whtRatePct}% · ${
                  project.whtScenario === 'fnc_pays'
                    ? t('proj.form.clientPaysFullFncRemitsAnnually')
                    : t('proj.form.clientWithholdsPaysTaxAuthority')
                }`
              : t('proj.bidPricing.notSet'),
          )}
        </div>
      )}
    </section>
  )

  return (
    <>
      {panel}
      {receiveCard}
    </>
  )
}
