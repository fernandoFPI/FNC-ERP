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
  company: { id: string; name: string }
  advances: DashboardAdvance[]
  by_employee: EmployeeRollup[]
  totals: CurrencyTotals[]
}

interface CompanyRollup extends CurrencyTotals {
  company_id: string
  company_name: string
}

interface CompaniesDashboard {
  companies: CompanyRollup[]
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
  const [companies, setCompanies] = useState<CompaniesDashboard | null>(null)
  // null = the company the session is in. A system administrator can pick another from the Companies table.
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null)

  const viewingOther = selectedCompanyId !== null && selectedCompanyId !== sessionCompanyId

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<Dashboard>('/finance/advances/dashboard', {
        params: viewingOther ? { company_id: selectedCompanyId } : {},
      })
      setData(res.data)
    } catch (err) {
      // The shared axios client shows nothing on a refusal: say why instead of leaving an empty page.
      addToast({ type: 'error', message: serverMessage(err, t('fin.advDash.loadFailed')) })
    } finally {
      setLoading(false)
    }
  }, [viewingOther, selectedCompanyId, addToast, t])

  const loadCompanies = useCallback(async () => {
    if (!isSystemAdmin) return
    try {
      const res = await api.get<CompaniesDashboard>('/finance/advances/dashboard/companies')
      setCompanies(res.data)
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

  const totals = data?.totals ?? []
  const openAdvanceCount = totals.reduce((s, c) => s + c.open_count, 0)
  // an employee who holds open advances in two currencies is still one employee
  const employeeCount = useMemo(
    () =>
      new Set((data?.by_employee ?? []).filter((e) => e.open_count > 0).map((e) => e.employee_id))
        .size,
    [data],
  )
  const showCompanies = isSystemAdmin && companies !== null && companies.companies.length > 0
  const viewingName = data?.company.name ?? ''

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
    marginBottom: '4px',
  }
  const hint: React.CSSProperties = {
    fontSize: '12px',
    color: theme.textSecondary,
    marginBottom: '8px',
  }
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

  // one line per currency, never added across currencies
  const perCurrency = (pick: (c: CurrencyTotals) => number, colored = false, skipZero = false) => {
    const list = skipZero ? totals.filter((c) => Number(pick(c)) !== 0) : totals
    return list.length === 0 ? (
      <span style={{ color: theme.textSecondary }}>—</span>
    ) : (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
        {list.map((c) => (
          <AmountDisplay
            key={c.currency_code}
            amount={Number(pick(c))}
            currency={c.currency_code}
            size="md"
            colored={colored}
          />
        ))}
      </div>
    )
  }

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

  const kpiLabel: React.CSSProperties = {
    fontSize: '11px',
    color: theme.textSecondary,
    marginBottom: '4px',
  }
  const kpiNumber: React.CSSProperties = {
    fontSize: '22px',
    fontWeight: 700,
    color: theme.textPrimary,
  }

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

      {showCompanies && (
        <div style={{ marginBottom: '20px' }}>
          <p style={sectionTitle}>{t('fin.advDash.companies')}</p>
          <p style={hint}>{t('fin.advDash.companiesHint')}</p>
          <Card padding="none" style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr
                  style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}
                >
                  <th style={th('start')}>{t('fin.advDash.company')}</th>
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
                {companies.companies.map((c) => {
                  const selected = (selectedCompanyId ?? sessionCompanyId) === c.company_id
                  return (
                    <tr
                      key={`${c.company_id}-${c.currency_code}`}
                      data-testid={`company-row-${c.company_id}-${c.currency_code}`}
                      style={{
                        borderBottom: `1px solid ${theme.border}`,
                        background: selected ? theme.accentBg : 'transparent',
                      }}
                    >
                      <td style={{ padding: '9px 12px' }}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setSelectedCompanyId(
                              c.company_id === sessionCompanyId ? null : c.company_id,
                            )
                          }}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            cursor: 'pointer',
                            fontWeight: 600,
                            fontSize: '12px',
                            color: selected ? theme.accentSolid : theme.textPrimary,
                            textAlign: 'start',
                          }}
                        >
                          {c.company_name}
                        </button>
                        {selected && (
                          <span style={{ marginInlineStart: '8px' }}>
                            <Badge variant="info">{t('fin.advDash.viewingTag')}</Badge>
                          </span>
                        )}
                      </td>
                      <td
                        style={{
                          padding: '9px 12px',
                          textAlign: 'end',
                          color: theme.textSecondary,
                        }}
                      >
                        {c.advance_count}
                        <span style={{ marginInlineStart: '6px' }}>
                          · {t('fin.advDash.nOpen', { n: c.open_count })}
                        </span>
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                        {waitingCell(c.waiting_count, c.total_waiting, c.currency_code)}
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                        <AmountDisplay
                          amount={Number(c.total_issued)}
                          currency={c.currency_code}
                          size="sm"
                        />
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                        <AmountDisplay
                          amount={Number(c.total_settled)}
                          currency={c.currency_code}
                          size="sm"
                        />
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                        <AmountDisplay
                          amount={Number(c.total_returned)}
                          currency={c.currency_code}
                          size="sm"
                        />
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                        <AmountDisplay
                          amount={Number(c.total_outstanding)}
                          currency={c.currency_code}
                          size="sm"
                          colored
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {isSystemAdmin && viewingName && (
        <p
          data-testid="viewing-company"
          style={{ ...hint, fontWeight: 600, color: theme.textPrimary }}
        >
          {viewingName}
        </p>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))',
          gap: '12px',
          marginBottom: '20px',
        }}
      >
        <Card padding="sm">
          <p style={kpiLabel}>{t('fin.advDash.totalOutstanding')}</p>
          {perCurrency((c) => c.total_outstanding, true)}
        </Card>
        <Card padding="sm">
          <p style={kpiLabel}>{t('fin.advDash.totalIssued')}</p>
          {perCurrency((c) => c.total_issued)}
        </Card>
        <Card padding="sm">
          <p style={kpiLabel}>{t('fin.advDash.totalSettled')}</p>
          {perCurrency((c) => c.total_settled)}
        </Card>
        <Card padding="sm">
          <p style={kpiLabel} title={t('fin.advDash.notPaidYetHint')}>
            {t('fin.advDash.notPaidYet')}
          </p>
          {perCurrency((c) => c.total_waiting, false, true)}
        </Card>
        <Card padding="sm">
          <p style={kpiLabel}>{t('fin.advDash.employeesHoldingAdvances')}</p>
          <p style={kpiNumber} data-testid="kpi-employees">
            {employeeCount}
          </p>
        </Card>
        <Card padding="sm">
          <p style={kpiLabel}>{t('fin.advDash.openAdvances')}</p>
          <p style={kpiNumber} data-testid="kpi-open">
            {openAdvanceCount}
          </p>
        </Card>
      </div>

      <div style={{ marginBottom: '20px' }}>
        <p style={sectionTitle}>{t('fin.advDash.byEmployee')}</p>
        <p style={hint}>{t('fin.advDash.byEmployeeHint')}</p>
        <Card padding="none" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
            <thead>
              <tr
                style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}
              >
                <th style={th('start')}>{t('fin.advDash.employee')}</th>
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
              {loading && empty(7, t('fin.advDash.loading'))}
              {!loading && !data?.by_employee.length && empty(7, t('fin.advDash.noIssuedAdvances'))}
              {data?.by_employee.map((e) => (
                <tr
                  key={`${e.employee_id}-${e.currency_code}`}
                  data-testid={`employee-row-${e.employee_id}-${e.currency_code}`}
                  style={{ borderBottom: `1px solid ${theme.border}` }}
                >
                  <td style={{ padding: '9px 12px', fontWeight: 500, color: theme.textPrimary }}>
                    {e.employee_name}
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end', color: theme.textSecondary }}>
                    {e.advance_count}
                    <span style={{ marginInlineStart: '6px' }}>
                      · {t('fin.advDash.nOpen', { n: e.open_count })}
                    </span>
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    {waitingCell(e.waiting_count, e.total_waiting, e.currency_code)}
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    <AmountDisplay
                      amount={Number(e.total_issued)}
                      currency={e.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    <AmountDisplay
                      amount={Number(e.total_settled)}
                      currency={e.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    <AmountDisplay
                      amount={Number(e.total_returned)}
                      currency={e.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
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
        <p style={sectionTitle}>{t('fin.advDash.openAdvances')}</p>
        {viewingOther && <p style={hint}>{t('fin.advDash.switchToOpen')}</p>}
        <Card padding="none" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
            <thead>
              <tr
                style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}
              >
                <th style={th('start')}>{t('fin.advDash.ref')}</th>
                <th style={th('start')}>{t('fin.advDash.employee')}</th>
                <th style={th('end')}>{t('fin.advDash.amount')}</th>
                <th style={th('end')}>{t('fin.advDash.settled')}</th>
                <th style={th('end')}>{t('fin.advDash.returned')}</th>
                <th style={th('end')}>{t('fin.advDash.outstanding')}</th>
                <th style={th('start')}>{t('fin.advDash.status')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && empty(7, t('fin.advDash.loading'))}
              {!loading && !data?.advances.length && empty(7, t('fin.advDash.noOpenAdvances'))}
              {data?.advances.map((a) => (
                <tr
                  key={a.id}
                  style={{
                    borderBottom: `1px solid ${theme.border}`,
                    cursor: viewingOther ? 'default' : 'pointer',
                  }}
                  // An advance opens in the session's own company only (the advance page reads that company), so another
                  // company's rows are not links.
                  onClick={
                    viewingOther
                      ? undefined
                      : () => {
                          navigate(`/finance/advances/${a.id}`)
                        }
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
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    <AmountDisplay amount={Number(a.amount)} currency={a.currency_code} size="sm" />
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    <AmountDisplay
                      amount={Number(a.settled_amount)}
                      currency={a.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
                    <AmountDisplay
                      amount={Number(a.returned_amount)}
                      currency={a.currency_code}
                      size="sm"
                    />
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'end' }}>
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
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  )
}
