// The Daily Reports section of a project's Execution tab (playbook #182): one card per report with its number, day, status (Draft or
// Submitted) and what it holds, and the buttons to open or delete it. Opening starts the report window; this list asks the server for nothing.
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import type { DailyReportRow } from '../../lib/dailySiteReport'

interface Props {
  reports: DailyReportRow[]
  // whoever may edit the Execution tab
  isEditable: boolean
  onOpen: (report: DailyReportRow) => void
  onDelete: (report: DailyReportRow) => void
}

const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0)

export function DailyReportList({ reports, isEditable, onOpen, onDelete }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)

  if (reports.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: 40, color: theme.textSecondary, fontSize: 13 }}>
        {t('dsr.list.empty')}
      </div>
    )
  }

  const button: React.CSSProperties = {
    padding: '6px 14px',
    borderRadius: 8,
    border: `1px solid ${theme.border}`,
    background: 'none',
    color: theme.textSecondary,
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
  }

  return (
    <ul
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {reports.map((r) => {
        const submitted = r.status === 'submitted'
        // an engineer deletes their own draft; a submitted report is for an administrator (the server decides, the button follows it)
        const canDelete = isEditable && (!submitted || r.callerCanReopen)
        return (
          <li
            key={r.id}
            data-testid={`dsr-card-${r.id}`}
            style={{
              border: `1px solid ${theme.border}`,
              borderRadius: 12,
              overflow: 'hidden',
              background: theme.bgSurface,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                padding: '12px 16px',
              }}
            >
              <span
                style={{
                  fontFamily: 'monospace',
                  fontWeight: 700,
                  fontSize: 13,
                  color: theme.textPrimary,
                }}
              >
                {r.reportNumber}
              </span>
              <span style={{ fontSize: 12, color: theme.textSecondary }}>{r.reportDate}</span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: submitted ? theme.successBg : theme.warningBg,
                  color: submitted ? theme.success : theme.warning,
                }}
              >
                {submitted ? t('dsr.statusSubmitted') : t('dsr.statusDraft')}
              </span>
              <div
                style={{
                  marginInlineStart: 'auto',
                  display: 'flex',
                  gap: 14,
                  flexWrap: 'wrap',
                  fontSize: 12,
                  color: theme.textSecondary,
                }}
              >
                <span>{t('dsr.list.activities', { n: count(r.activities) })}</span>
                <span>{t('dsr.list.photos', { n: r.photos.length })}</span>
                {r.preparedBy && <span>{t('dsr.list.by', { name: r.preparedBy })}</span>}
                {r.weatherConditions && <span>{r.weatherConditions}</span>}
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 16px',
                background: theme.bgCanvas,
                borderTop: `1px solid ${theme.border}`,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  onOpen(r)
                }}
                style={button}
              >
                {isEditable && !submitted ? t('dsr.list.continue') : t('dsr.list.view')}
              </button>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    addToast({
                      type: 'danger',
                      message: t('dsr.list.deleteConfirm', { number: r.reportNumber }),
                      actions: [
                        {
                          label: t('dsr.list.delete'),
                          variant: 'danger',
                          onClick: () => {
                            onDelete(r)
                          },
                        },
                        { label: t('dsr.close'), onClick: () => undefined },
                      ],
                    })
                  }}
                  style={{
                    ...button,
                    border: `1px solid ${theme.danger}`,
                    color: theme.danger,
                    marginInlineStart: 'auto',
                  }}
                >
                  {t('dsr.list.delete')}
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
