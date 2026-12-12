import { useTranslation } from 'react-i18next'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTheme } from '../../../theme/ThemeContext'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { Badge } from '../../../components/ui/Badge'
import { AmountDisplay } from '../../../components/ui/AmountDisplay'
import { api } from '../../../lib/axios'
import { advanceStatusLabel } from '../../../lib/advanceStatus'
import { useAuthStore } from '../../../store/authStore'
import { useToastStore } from '../../../store/toastStore'

interface DashboardAdvance {
  id: string
  company_id: string
  company_name: string
  advance_number: string
  employee_id: string
  employee_name: string
  amount: number
  settled_amount: number
  returned_amount: number
  outstanding_amount: number
  currency_code: string
  status: string
  approved_at: string | null
}

interface EmployeeRollup {
  company_id: string
  company_name: string
  employee_id: string
  employee_name: string
  currency_code: string
  advance_count: number
  open_count: number
  waiting_count: number
  total_waiting: number
  total_issued: number
  total_settled: number
  total_returned: number
  total_outstanding: number
}

interface CurrencyTotals {
  currency_code: string
  advance_count: number
  open_count: number
  employee_count: number
  waiting_count: number
  total_waiting: number
  total_issued: number
  total_settled: number
  total_returned: number
  total_outstanding: number
}

interface Dashboard {
  companies: { id: string; name: string }[]
  advances: DashboardAdvance[]
  by_employee: EmployeeRollup[]
  totals: CurrencyTotals[]
}

interface CompaniesDashboard {
  accessibleCompanies: { id: string; name: string }[]
}

const STATUS_BADGE: Record<string, 'neutral' | 'info' | 'success' | 'danger' | 'warning'> = {
  approved: 'warning',
  partially_settled: 'warning',
}

const serverMessage = (err: unknown, fallback: string): string => {
  const apiError = err as { response?: { data?: { error?: { message?: string } } } }
  return apiError.response?.data?.error?.message ?? fallback
}

export default function EmployeeAdvanceDashboard() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const addToast = useToastStore((s) => s.addToast)
  const sessionCompanyId = useAuthStore((s) => s.user?.companyId ?? '')
  // The server decides; this only decides whether to ASK for the other companies (it refuses anyone else).
  const isSystemAdmin = useAuthStore((s) => s.user?.role === 'system_admin')

  const [data, setData] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [accessible, setAccessible] = useState<{ id: string; name: string }[]>([])
  // null = only the company the session is in. A system administrator ticks the companies to add together.
  const [selected, setSelected] = useState<string[] | null>(null)

  const selectedIds = useMemo(() => selected ?? [sessionCompanyId], [selected, sessionCompanyId])
  const selectedKey = selectedIds.join(',')
  const onlySession = selectedIds.length === 1 && selectedIds[0] === sessionCompanyId

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<Dashboard>('/finance/advances/dashboard', {
        params: onlySession ? {} : { company_ids: selectedKey },
      })
      setData(res.data)
    } catch (err) {
      // The shared axios client shows nothing on a refusal: say why instead of leaving an empty page.
      addToast({ type: 'error', message: serverMessage(err, t('fin.advDash.loadFailed')) })
    } finally {
      setLoading(false)
    }
  }, [onlySession, selectedKey, addToast, t])

  const loadCompanies = useCallback(async () => {
    if (!isSystemAdmin) return
    try {
      const res = await api.get<CompaniesDashboard>('/finance/advances/dashboard/companies')
      setAccessible(res.data.accessibleCompanies)
    } catch (err) {
      addToast({ type: 'error', message: serverMessage(err, t('fin.advDash.loadFailed')) })
    }
  }, [isSystemAdmin, addToast, t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadCompanies()
  }, [loadCompanies])

  const toggleCompany = (id: string) => {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((x) => x !== id)
      : [...selectedIds, id]
    // at least one company always stays ticked
    if (next.length === 0) return
    setSelected(next)
  }

  const companyCount = data?.companies.length ?? 1
  const manyCompanies = companyCount > 1
  const showChips = isSystemAdmin && accessible.length > 1
  const totals = data?.totals ?? []
  const hasOtherCompanyRows = (data?.advances ?? []).some((a) => a.company_id !== sessionCompanyId)

  const th = (align: 'start' | 'end'): React.CSSProperties => ({
    padding: '9px 12px',
    textAlign: align,
    color: theme.textSecondary,
    fontWeight: 500,
  })
  const sectionTitle: React.CSSProperties = {
    fontSize: '11px',
    fontWeight: 600,
    color: theme.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  }
  const note: React.CSSProperties = { fontSize: '12px', color: theme.textSecondary }
  const empty = (cols: number, text: string) => (
    <tr>
      <td
        colSpan={cols}
        style={{ padding: '24px', textAlign: 'center', color: theme.textSecondary }}
      >
        {text}
      </td>
    </tr>
  )
  const cellEnd: React.CSSProperties = { padding: '9px 12px', textAlign: 'end' }
  const statLabel: React.CSSProperties = { fontSize: '11px', color: theme.textSecondary }

  // Requested or approved, but the cash has not been handed over yet: its own figure, never part of issued, settled or
  // outstanding.
  const waitingCell = (count: number, amount: number, currency: string) =>
    count === 0 ? (
      <span style={{ color: theme.textSecondary }}>—</span>
    ) : (
      <>
        <AmountDisplay amount={Number(amount)} currency={currency} size="sm" />
        <div style={{ fontSize: '11px', color: theme.textSecondary }}>
          {t('fin.advDash.nWaiting', { n: count })}
        </div>
      </>
    )

  return (
    <div style={{ padding: '24px' }}>
      <PageHeader
        title={t('fin.advDash.advancesDashboard')}
        subtitle={t('fin.advDash.companyWideOutstandingCashAdvancesBy')}
        actions={
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                navigate('/finance/advances')
              }}
            >
              {t('fin.advDash.backToAdvances')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void load()
                void loadCompanies()
              }}
            >
              {t('fin.advDash.refresh')}
            </Button>
          </div>
        }
      />

      {showChips && (
        <Card style={{ marginBottom: '20px' }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: '8px',
              marginBottom: '12px',
            }}
          >
            <div>
              <span style={sectionTitle}>{t('fin.advDash.companies')}</span>
              <span style={{ ...note, marginInlineStart: '10px' }}>
                {t('fin.advDash.companiesHint')}
              </span>
            </div>
            <div style={{ display: 'flex', gap: '4px' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelected(accessible.map((c) => c.id))
                }}
              >
                {t('fin.advDash.selectAll')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelected(null)
                }}
              >
                {t('fin.advDash.onlyMine')}
              </Button>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            {accessible.map((c) => {
              const on = selectedIds.includes(c.id)
              return (
                <label
                  key={c.id}
                  data-testid={`company-chip-${c.id}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 14px',
                    border: `1px solid ${on ? theme.accentSolid : theme.borderField}`,
                    borderRadius: '999px',
                    background: on ? theme.accentBg : theme.bgSurface,
                    color: on ? theme.accentSolid : theme.textPrimary,
                    fontSize: '13px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => {
                      toggleCompany(c.id)
                    }}
                    style={{
                      width: '16px',
                      height: '16px',
                      margin: 0,
                      accentColor: theme.accentSolid,
                    }}
                  />
                  {c.name}
                </label>
              )
            })}
          </div>
        </Card>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        {totals.map((c) => (
          <div
            key={c.currency_code}
            data-testid={`currency-card-${c.currency_code}`}
            style={{ flex: '1 1 360px', minWidth: 0, display: 'flex' }}
          >
            <Card style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: '12px',
                  marginBottom: '12px',
                }}
              >
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 700,
                    letterSpacing: '0.06em',
                    color: theme.accentSolid,
                  }}
                >
                  {c.currency_code}
                </span>
                <span style={note}>
                  {manyCompanies
                    ? t('fin.advDash.companiesAddedTogether', { n: companyCount })
                    : (data?.companies[0]?.name ?? '')}
                </span>
              </div>
              <div style={statLabel}>{t('fin.advDash.outstanding')}</div>
              <div style={{ marginBottom: '4px' }} data-testid={`outstanding-${c.currency_code}`}>
                <AmountDisplay
                  amount={Number(c.total_outstanding)}
                  currency={c.currency_code}
                  size="lg"
                  colored
                />
              </div>
              <div style={{ ...note, marginBottom: '14px' }}>
                {t('fin.advDash.openAndEmployees', {
                  open: c.open_count,
                  employees: c.employee_count,
                })}
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: '12px',
                  borderTop: `1px solid ${theme.border}`,
                  paddingTop: '14px',
                }}
              >
                <div>
                  <div style={statLabel}>{t('fin.advDash.issued')}</div>
                  <AmountDisplay
                    amount={Number(c.total_issued)}
                    currency={c.currency_code}
                    size="sm"
                  />
                </div>
                <div>
                  <div style={statLabel}>{t('fin.advDash.settled')}</div>
                  <AmountDisplay
                    amount={Number(c.total_settled)}
                    currency={c.currency_code}
                    size="sm"
                  />
                </div>
                <div>
                  <div style={statLabel}>{t('fin.advDash.returned')}</div>
                  <AmountDisplay
                    amount={Number(c.total_returned)}
                    currency={c.currency_code}
                    size="sm"
                  />
                </div>
                <div title={t('fin.advDash.notPaidYetHint')}>
                  <div style={statLabel}>{t('fin.advDash.notPaidYet')}</div>
                  {waitingCell(c.waiting_count, c.total_waiting, c.currency_code)}
                </div>
              </div>
            </Card>
          </div>
        ))}
      </div>

      <div style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', marginBottom: '4px' }}>
          <span style={sectionTitle}>{t('fin.advDash.byEmployee')}</span>
          {manyCompanies && (
            <span style={note}>{t('fin.advDash.acrossCompanies', { n: companyCount })}</span>
          )}
        </div>
        <p style={{ ...note, margin: '0 0 8px' }}>{t('fin.advDash.byEmployeeHint')}</p>
        <Card padding="none" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
            <thead>
              <tr
                style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}
              >
                <th style={th('start')}>{t('fin.advDash.employee')}</th>
                {manyCompanies && <th style={th('start')}>{t('fin.advDash.company')}</th>}
                <th style={th('end')}>{t('fin.advDash.advances')}</th>
                <th style={th('end')} title={t('fin.advDash.notPaidYetHint')}>
                  {t('fin.advDash.notPaidYet')}
                </th>
                <th style={th('end')}>{t('fin.advDash.issued')}</th>
                <th style={th('end')}>{t('fin.advDash.settled')}</th>
                <th style={th('end')}>{t('fin.advDash.returned')}</th>
                <th style={th('end')}>{t('fin.advDash.outstanding')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && empty(manyCompanies ? 8 : 7, t('fin.advDash.loading'))}
              {!loading &&
                !data?.by_employee.length &&
                empty(manyCompanies ? 8 : 7, t('fin.advDash.noIssuedAdvances'))}
              {data?.by_employee.map((e) => (
                <tr
                  key={`${e.company_id}-${e.employee_id}-${e.currency_code}`}
                  data-testid={`employee-row-${e.company_id}-${e.employee_id}-${e.currency_code}`}
                  style={{ borderBottom: `1px solid ${theme.border}` }}
                >
                  <td style={{ padding: '9px 12px', fontWeight: 500, color: theme.textPrimary }}>
                    {e.employee_name}
                  </td>
                  {manyCompanies && (
                    <td style={{ padding: '9px 12px', color: theme.textSecondary }}>
                      {e.company_name}
                    </td>
                  )}
                  <td style={{ ...cellEnd, color: theme.textSecondary }}>
                    {e.advance_count}
                    <span style={{ marginInlineStart: '6px' }}>
                      · {t('fin.advDash.nOpen', { n: e.open_count })}
                    </span>
                  </td>
                  <td style={cellEnd}>
                    {waitingCell(e.waiting_count, e.total_waiting, e.currency_code)}
                  </td>
                  <td style={cellEnd}>
                    <AmountDisplay
                      amount={Number(e.total_issued)}
                      currency={e.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={cellEnd}>
                    <AmountDisplay
                      amount={Number(e.total_settled)}
                      currency={e.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={cellEnd}>
                    <AmountDisplay
                      amount={Number(e.total_returned)}
                      currency={e.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={cellEnd}>
                    <AmountDisplay
                      amount={Number(e.total_outstanding)}
                      currency={e.currency_code}
                      size="sm"
                      colored
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <div>
        <p style={{ ...sectionTitle, marginBottom: '4px' }}>{t('fin.advDash.openAdvances')}</p>
        {hasOtherCompanyRows && (
          <p style={{ ...note, margin: '0 0 8px' }}>{t('fin.advDash.switchToOpen')}</p>
        )}
        <Card padding="none" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
            <thead>
              <tr
                style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}
              >
                <th style={th('start')}>{t('fin.advDash.ref')}</th>
                <th style={th('start')}>{t('fin.advDash.employee')}</th>
                {manyCompanies && <th style={th('start')}>{t('fin.advDash.company')}</th>}
                <th style={th('end')}>{t('fin.advDash.amount')}</th>
                <th style={th('end')}>{t('fin.advDash.settled')}</th>
                <th style={th('end')}>{t('fin.advDash.returned')}</th>
                <th style={th('end')}>{t('fin.advDash.outstanding')}</th>
                <th style={th('start')}>{t('fin.advDash.status')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && empty(manyCompanies ? 8 : 7, t('fin.advDash.loading'))}
              {!loading &&
                !data?.advances.length &&
                empty(manyCompanies ? 8 : 7, t('fin.advDash.noOpenAdvances'))}
              {data?.advances.map((a) => {
                // An advance opens in the session's own company only (the advance page reads that company), so another
                // company's rows are not links.
                const openable = a.company_id === sessionCompanyId
                return (
                  <tr
                    key={a.id}
                    style={{
                      borderBottom: `1px solid ${theme.border}`,
                      cursor: openable ? 'pointer' : 'default',
                    }}
                    onClick={
                      openable
                        ? () => {
                            navigate(`/finance/advances/${a.id}`)
                          }
                        : undefined
                    }
                  >
                    <td
                      style={{
                        padding: '9px 12px',
                        color: theme.accentSolid,
                        fontFamily: 'monospace',
                        fontSize: '11px',
                      }}
                    >
                      {a.advance_number}
                    </td>
                    <td style={{ padding: '9px 12px', fontWeight: 500, color: theme.textPrimary }}>
                      {a.employee_name}
                    </td>
                    {manyCompanies && (
                      <td style={{ padding: '9px 12px', color: theme.textSecondary }}>
                        {a.company_name}
                      </td>
                    )}
                    <td style={cellEnd}>
                      <AmountDisplay
                        amount={Number(a.amount)}
                        currency={a.currency_code}
                        size="sm"
                      />
                    </td>
                    <td style={cellEnd}>
                      <AmountDisplay
                        amount={Number(a.settled_amount)}
                        currency={a.currency_code}
                        size="sm"
                      />
                    </td>
                    <td style={cellEnd}>
                      <AmountDisplay
                        amount={Number(a.returned_amount)}
                        currency={a.currency_code}
                        size="sm"
                      />
                    </td>
                    <td style={cellEnd}>
                      <AmountDisplay
                        amount={Number(a.outstanding_amount)}
                        currency={a.currency_code}
                        size="sm"
                        colored
                      />
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <Badge variant={STATUS_BADGE[a.status] ?? 'neutral'}>
                        {advanceStatusLabel(a.status)}
                      </Badge>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  )
}
