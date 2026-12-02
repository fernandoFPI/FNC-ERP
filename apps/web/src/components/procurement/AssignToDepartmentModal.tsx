import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Modal } from '../ui/Modal'
import { ActionButton } from '../ui/ActionButton'
import { SearchableSelect, type SearchableSelectOption } from '../ui/SearchableSelect'
import { DEPARTMENT_REVIEW_EMPLOYEES_QUERY } from '../../graphql/departmentReview'
import type { DepartmentReviewEmployeesQuery } from '../../graphql/generated'

// "Assign to department" (migration 339, playbook #143), shared by the requisition page and the expense claim page. One
// searchable list of every employee of the company who has a login (without one they could never open the document), and
// the person chosen. Whether the caller may assign, and every other rule, is decided by the server; this dialog only asks.

export interface DepartmentEmployeeChoice {
  id: string
  name: string
}

interface Props {
  open: boolean
  /** What is being assigned, for the title: "REQ-2026-0042", "EXP-2026-0007". */
  documentNumber?: string | null
  /** The employee it is already assigned to (a reassignment), left out of the choices. */
  currentEmployeeId?: string | null
  busy?: boolean
  onAssign: (employee: DepartmentEmployeeChoice) => void
  onClose: () => void
}

export function employeeName(e: { first_name: string; last_name: string }): string {
  return `${e.first_name} ${e.last_name}`.trim()
}

// Mounted only while it is open: the page that holds it stays free of the employee query (and of Apollo itself, for the
// pages tested without a provider) until somebody presses Assign, and every opening starts with a fresh choice.
export function AssignToDepartmentModal(props: Props) {
  if (!props.open) return null
  return <AssignToDepartmentDialog {...props} />
}

function AssignToDepartmentDialog({
  open,
  documentNumber,
  currentEmployeeId,
  busy = false,
  onAssign,
  onClose,
}: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const [employeeId, setEmployeeId] = useState('')
  const { data, loading } = useQuery<DepartmentReviewEmployeesQuery>(
    DEPARTMENT_REVIEW_EMPLOYEES_QUERY,
    {
      fetchPolicy: 'cache-and-network',
    },
  )

  const employees = useMemo(
    () =>
      (data?.employees ?? []).filter(
        (e): e is NonNullable<typeof e> & { user_id: string } =>
          !!e && !!e.user_id && e.id !== currentEmployeeId,
      ),
    [data, currentEmployeeId],
  )
  const options: SearchableSelectOption[] = useMemo(
    () =>
      employees.map((e) => ({
        value: e.id,
        label: employeeName(e),
        // matched by search, shown under the name: what the person does and where
        keywords: [e.job_title, e.department_name].filter(Boolean).join(' · '),
      })),
    [employees],
  )
  const chosen = employees.find((e) => e.id === employeeId)

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose()
      }}
      title={
        documentNumber
          ? t('deptReview.modalTitleFor', { number: documentNumber })
          : t('deptReview.modalTitle')
      }
      description={t('deptReview.modalHint')}
      size="md"
      footer={
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
          <ActionButton variant="outline" onClick={onClose} disabled={busy}>
            {t('deptReview.cancel')}
          </ActionButton>
          <ActionButton
            variant="solid"
            loading={busy}
            disabled={!chosen || busy}
            onClick={() => {
              if (chosen) onAssign({ id: chosen.id, name: employeeName(chosen) })
            }}
          >
            {t('deptReview.confirmAssign')}
          </ActionButton>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minHeight: '120px' }}>
        <SearchableSelect
          field
          label={t('deptReview.employee')}
          value={employeeId}
          onChange={setEmployeeId}
          options={options}
          placeholder={
            loading && !data
              ? t('deptReview.loadingEmployees')
              : t('deptReview.employeePlaceholder')
          }
        />
        {!loading && employees.length === 0 && (
          <span style={{ fontSize: '12px', color: theme.textSecondary }}>
            {t('deptReview.noEmployees')}
          </span>
        )}
      </div>
    </Modal>
  )
}
