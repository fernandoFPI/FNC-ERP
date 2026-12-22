// One line of the Preliminary Engineering register in the shared frame (playbook #141): file tile, reference and title, the pipeline
// stepper, the status pill, ONE visible next-step button and a menu for the rest. A click opens the details (drawn by the caller as
// children). Presentational: the tab owns the data, the permission rules and the dialogs.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Badge, type BadgeVariant } from '../ui/Badge'
import { ActionButton } from '../ui/ActionButton'
import { RowMenu, type MenuItem } from '../procurement/ListKit'

export interface EngRowAction {
  label: string
  onClick: () => void
}

interface Props {
  refNumber: string
  title: string
  /** Discipline, type, who and when, already joined. */
  meta: string
  /** The three letters on the file tile ("DRG"). */
  tile: string
  revision: string | null
  purposeLabel: string | null
  statusLabel: string
  statusTone: BadgeVariant
  /** 0 to 6 along the pipeline; -1 for a status the pipeline does not know. */
  stage: number
  stageLabels: readonly string[]
  openComments: number
  clientComments: number
  openClientComments: number
  notes: string | null
  onOpenComments: () => void
  onToggleClientComments: () => void
  /** The one move drawn as a button, or null. */
  next: EngRowAction | null
  menu: MenuItem[]
  open: boolean
  onToggle: () => void
  isPhone: boolean
  /** The details, drawn under the line when it is open. */
  children?: React.ReactNode
}

export function EngPipelineStepper({
  stage,
  labels,
}: {
  stage: number
  labels: readonly string[]
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const current = stage >= 0 ? (labels[stage] ?? '') : ''
  return (
    <span
      role="img"
      aria-label={
        stage >= 0
          ? t('proj.detail.peStageOf', { stage: current, n: stage + 1, total: labels.length })
          : t('proj.detail.peStageUnknown')
      }
      title={labels.join(' > ')}
      data-stage={stage}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
    >
      {labels.map((l, i) => {
        const done = stage > i
        const now = stage === i
        return (
          <i
            key={l}
            data-state={done ? 'done' : now ? 'now' : 'todo'}
            style={{
              display: 'inline-block',
              width: now ? 16 : 9,
              height: 8,
              borderRadius: 4,
              background: done ? theme.success : now ? theme.accentSolid : theme.border,
            }}
          />
        )
      })}
    </span>
  )
}

export function EngineeringRow(p: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const chip = (alert: boolean, text: string, onClick: () => void) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '1px 7px',
        borderRadius: 5,
        fontSize: 10.5,
        fontWeight: 700,
        cursor: 'pointer',
        border: `1px solid ${alert ? theme.dangerBorder : theme.border}`,
        background: alert ? theme.dangerBg : theme.bgCanvas,
        color: alert ? theme.danger : theme.textSecondary,
      }}
    >
      {text}
    </button>
  )

  return (
    <div data-testid="eng-row" style={{ borderTop: `1px solid ${theme.border}` }}>
      <div
        onClick={p.onToggle}
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: p.isPhone ? 'wrap' : 'nowrap',
          gap: '10px 14px',
          padding: '12px 14px',
          cursor: 'pointer',
        }}
      >
        <button
          type="button"
          aria-expanded={p.open}
          aria-label={`${p.refNumber} ${p.title}`}
          style={{
            all: 'unset',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flex: '1 1 240px',
            minWidth: 0,
            cursor: 'pointer',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 38,
              height: 38,
              borderRadius: 9,
              background: theme.bgSurface,
              border: `1px solid ${theme.border}`,
              color: theme.textSecondary,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 10,
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            {p.tile}
          </span>
          <span style={{ minWidth: 0 }}>
            <b
              style={{
                display: 'block',
                fontSize: 13,
                color: theme.textPrimary,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: p.isPhone ? 'normal' : 'nowrap',
              }}
            >
              {p.title}
            </b>
            <span
              style={{
                display: 'block',
                fontSize: 11.5,
                color: theme.textSecondary,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              <span
                style={{
                  fontFamily: 'monospace',
                  fontWeight: 700,
                  color: theme.accentSolid,
                  marginInlineEnd: 6,
                }}
              >
                {p.refNumber}
              </span>
              {p.meta}
            </span>
          </span>
        </button>

        {!p.isPhone && <EngPipelineStepper stage={p.stage} labels={p.stageLabels} />}

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {p.revision && (
            <span
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                background: theme.accentBg,
                color: theme.accentSolid,
                fontSize: 11,
                fontWeight: 700,
                whiteSpace: 'nowrap',
              }}
            >
              {t('proj.detail.rev2', { revision: p.revision })}
            </span>
          )}
          <Badge variant={p.statusTone} dot size="sm">
            {p.statusLabel}
          </Badge>
        </span>

        <span
          onClick={(e) => {
            e.stopPropagation()
          }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          {p.next && (
            <ActionButton variant="solid" size="sm" onClick={p.next.onClick}>
              {p.next.label}
            </ActionButton>
          )}
          {p.menu.length > 0 && (
            <RowMenu
              items={p.menu}
              ariaLabel={t('proj.detail.cdMoreActionsFor', { title: p.title })}
            />
          )}
        </span>
      </div>

      {(p.openComments > 0 ||
        p.clientComments > 0 ||
        p.purposeLabel ||
        p.notes ||
        p.isPhone) && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            padding: '0 14px 10px 64px',
          }}
        >
          {p.isPhone && <EngPipelineStepper stage={p.stage} labels={p.stageLabels} />}
          {p.purposeLabel && (
            <span
              style={{
                padding: '1px 7px',
                borderRadius: 5,
                fontSize: 10.5,
                fontWeight: 600,
                color: theme.textSecondary,
                background: theme.bgSurface,
                border: `1px solid ${theme.border}`,
              }}
            >
              {p.purposeLabel}
            </span>
          )}
          {p.openComments > 0 &&
            chip(true, t('proj.detail.peOpenInternal', { n: p.openComments }), p.onOpenComments)}
          {p.clientComments > 0 &&
            chip(
              p.openClientComments > 0,
              p.openClientComments > 0
                ? t('proj.detail.clientOpen', { openClientCommentCount: p.openClientComments })
                : t('proj.detail.clientClosed', { clientCommentCount: p.clientComments }),
              p.onToggleClientComments,
            )}
          {p.notes && (
            <span style={{ fontSize: 11, fontStyle: 'italic', color: theme.textSecondary }}>
              {p.notes}
            </span>
          )}
        </div>
      )}

      {p.open && (
        <div
          data-testid="eng-row-details"
          style={{
            padding: '4px 14px 14px',
            background: theme.bgCanvas,
            borderTop: `1px solid ${theme.border}`,
          }}
        >
          {p.children}
        </div>
      )}
    </div>
  )
}
