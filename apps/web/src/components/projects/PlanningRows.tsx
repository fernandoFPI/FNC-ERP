// The lists of the project's Planning & Detailed Engineering tab in the shared frame: the WBS tree, the activity schedule, the resources
// and the baselines. Every row has a visible "⋮" menu (RowMenu) for what the row can do; the tab decides which items a person gets (its
// own isEditable / isAdmin rules) and what each one does, so nothing about who may edit moves here. A WBS node, an activity, a resource
// or a baseline is never deleted from the menu directly: the tab asks first.
//
// Presentational: the tab owns the data, the dialogs and the mutations. On a phone a row is a card.

import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Badge } from '../ui/Badge'
import { RowMenu, type MenuItem } from '../procurement/ListKit'
import { fmtPlanMoney } from '../../lib/planningSummary'

/** Keeps a click on the menu (and a click inside its portal, which React sends up the tree) from reaching the row. */
function MenuSlot({ children }: { children: React.ReactNode }) {
  return (
    <span
      data-testid="pl-menu-slot"
      style={{ display: 'inline-flex' }}
      onClick={(e) => {
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
      }}
    >
      {children}
    </span>
  )
}

const rowMenu = (items: MenuItem[], label: string) =>
  items.length > 0 ? (
    <MenuSlot>
      <RowMenu items={items} ariaLabel={label} />
    </MenuSlot>
  ) : null

function EmptyLine({ text }: { text: string }) {
  const { theme } = useTheme()
  return (
    <div
      style={{ padding: '24px', textAlign: 'center', color: theme.textSecondary, fontSize: '13px' }}
    >
      {text}
    </div>
  )
}

// ── WBS ──────────────────────────────────────────────────────────────────────

export interface PlanWbsNode {
  id: string
  wbsCode: string
  name: string
  budgetAmount: number
  children?: PlanWbsNode[]
}

export function PlanningWbsTree<N extends PlanWbsNode>({
  nodes,
  currency,
  isPhone,
  menuFor,
  emptyText,
}: {
  nodes: readonly N[]
  currency: string
  isPhone: boolean
  menuFor: (node: N) => MenuItem[]
  emptyText: string
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) => {
    setOpen((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const draw = (node: N, depth: number): React.ReactNode => {
    const kids = (node.children ?? []) as N[]
    const hasKids = kids.length > 0
    const expanded = open.has(node.id)
    const money = `${currency} ${node.budgetAmount.toLocaleString()}`
    return (
      <div key={node.id}>
        <div
          data-testid="pl-wbs-row"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: `8px 12px 8px ${12 + depth * 20}px`,
            borderBottom: `1px solid ${theme.border}`,
            background: depth % 2 === 0 ? theme.bgSurface : theme.bgCanvas,
          }}
        >
          {hasKids ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={`${node.wbsCode} ${node.name}`}
              onClick={() => {
                toggle(node.id)
              }}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: theme.textSecondary,
                width: 20,
                padding: 0,
                flexShrink: 0,
              }}
            >
              {expanded ? '▾' : '▸'}
            </button>
          ) : (
            <span style={{ width: 20, flexShrink: 0 }} />
          )}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              flexDirection: isPhone ? 'column' : 'row',
              alignItems: isPhone ? 'flex-start' : 'center',
              gap: isPhone ? 2 : 12,
            }}
          >
            <span
              style={{
                fontSize: 12,
                color: theme.textSecondary,
                width: isPhone ? 'auto' : 80,
                flexShrink: 0,
              }}
            >
              {node.wbsCode}
            </span>
            <span style={{ fontSize: 13, color: theme.textPrimary, flex: 1, minWidth: 0 }}>
              {node.name}
            </span>
            <span
              style={{
                fontSize: 12,
                color: theme.textSecondary,
                width: isPhone ? 'auto' : 150,
                textAlign: 'end',
                flexShrink: 0,
              }}
            >
              {money}
            </span>
          </div>
          {rowMenu(menuFor(node), t('proj.detail.plMoreActionsFor', { name: node.name }))}
        </div>
        {expanded && kids.map((c) => draw(c, depth + 1))}
      </div>
    )
  }

  return (
    <div
      data-testid="pl-wbs-tree"
      style={{ border: `1px solid ${theme.border}`, borderRadius: 12, overflow: 'hidden' }}
    >
      {!isPhone && (
        <div
          style={{
            display: 'flex',
            gap: 8,
            padding: '8px 12px',
            background: theme.bgSurface,
            borderBottom: `1px solid ${theme.border}`,
            fontSize: 11,
            fontWeight: 600,
            color: theme.textSecondary,
            textTransform: 'uppercase',
          }}
        >
          <span style={{ width: 20 }} />
          <span style={{ width: 80 }}>{t('proj.detail.code')}</span>
          <span style={{ flex: 1 }}>{t('proj.detail.name')}</span>
          <span style={{ width: 150, textAlign: 'end' }}>{t('proj.detail.budget')}</span>
          <span style={{ width: 32 }} />
        </div>
      )}
      {nodes.length === 0 && <EmptyLine text={emptyText} />}
      {nodes.map((n) => draw(n, 0))}
    </div>
  )
}

// ── Schedule ─────────────────────────────────────────────────────────────────

export interface PlanActivity {
  id: string
  activityCode: string
  name: string
  activityType: string
  plannedStart: string | null
  plannedFinish: string | null
  durationDays: number
  totalFloat: number | null
  percentComplete: number
  isCritical: boolean
  predecessors: { predecessorCode: string | null; predecessorId: string }[]
}

const ACT_GRID = '80px 1fr 100px 100px 60px 70px 80px 40px'

export function PlanningActivityList<A extends PlanActivity>({
  activities,
  isPhone,
  menuFor,
  onOpen,
  emptyText,
}: {
  activities: readonly A[]
  isPhone: boolean
  menuFor: (a: A) => MenuItem[]
  /** A click on the row (or Enter on its name) opens the activity to edit, for whoever may edit. Null: the rows are not clickable. */
  onOpen: ((a: A) => void) | null
  emptyText: string
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const badges = (a: A) => (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
      {a.isCritical && <Badge variant="danger">{t('proj.detail.critical')}</Badge>}
      {a.activityType === 'milestone' && (
        <Badge variant="accent">{t('proj.detail.milestone')}</Badge>
      )}
      {a.predecessors.length > 0 && (
        <span style={{ fontSize: 10, color: theme.textSecondary }}>
          ← {a.predecessors.map((p) => p.predecessorCode ?? p.predecessorId.slice(0, 6)).join(', ')}
        </span>
      )}
    </span>
  )

  const progress = (a: A) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span
        style={{
          background: theme.border,
          borderRadius: 3,
          height: 6,
          width: 36,
          overflow: 'hidden',
          display: 'inline-block',
        }}
      >
        <span
          style={{
            display: 'block',
            width: `${a.percentComplete}%`,
            height: '100%',
            background: theme.success,
          }}
        />
      </span>
      <span style={{ fontSize: 11, color: theme.textSecondary }}>
        {Number(a.percentComplete).toFixed(0)}%
      </span>
    </span>
  )

  const nameCell = (a: A) =>
    onOpen ? (
      <button
        type="button"
        onClick={(e) => {
          // the row opens it too (a mouse click anywhere on the row): this keeps the name's own click from doing it twice
          e.stopPropagation()
          onOpen(a)
        }}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          font: 'inherit',
          fontSize: 13,
          color: theme.textPrimary,
          textAlign: 'start',
        }}
      >
        {a.name}
      </button>
    ) : (
      <span style={{ fontSize: 13, color: theme.textPrimary }}>{a.name}</span>
    )

  const edge = (a: A) => (a.isCritical ? `3px solid ${theme.danger}` : '3px solid transparent')

  return (
    <div
      data-testid="pl-activity-list"
      style={{ border: `1px solid ${theme.border}`, borderRadius: 12, overflow: 'hidden' }}
    >
      {!isPhone && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: ACT_GRID,
            padding: '8px 12px',
            background: theme.bgSurface,
            borderBottom: `1px solid ${theme.border}`,
            fontSize: 11,
            fontWeight: 600,
            color: theme.textSecondary,
            textTransform: 'uppercase',
          }}
        >
          <span>{t('proj.detail.code')}</span>
          <span>{t('proj.detail.name')}</span>
          <span>{t('proj.detail.start2')}</span>
          <span>{t('proj.detail.finish')}</span>
          <span>{t('proj.detail.days')}</span>
          <span>{t('proj.detail.float')}</span>
          <span>%</span>
          <span />
        </div>
      )}
      {activities.length === 0 && <EmptyLine text={emptyText} />}
      {activities.map((a) =>
        isPhone ? (
          <div
            key={a.id}
            data-testid="pl-activity-row"
            style={{
              padding: '10px 12px',
              borderBottom: `1px solid ${theme.border}`,
              background: theme.bgCanvas,
              borderInlineStart: edge(a),
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, fontFamily: 'monospace', color: theme.textSecondary }}>
                  {a.activityCode}
                </div>
                {nameCell(a)}
              </div>
              {rowMenu(menuFor(a), t('proj.detail.plMoreActionsFor', { name: a.name }))}
            </div>
            {badges(a)}
            <div
              style={{
                display: 'flex',
                gap: 12,
                flexWrap: 'wrap',
                fontSize: 12,
                color: theme.textSecondary,
              }}
            >
              <span>
                {a.plannedStart ?? '—'} → {a.plannedFinish ?? '—'}
              </span>
              <span>
                {a.durationDays} {t('proj.detail.days')}
              </span>
              <span style={{ color: a.totalFloat === 0 ? theme.danger : theme.textSecondary }}>
                {t('proj.detail.float')}: {a.totalFloat ?? '—'}
              </span>
            </div>
            {progress(a)}
          </div>
        ) : (
          <div
            key={a.id}
            data-testid="pl-activity-row"
            onClick={
              onOpen
                ? () => {
                    onOpen(a)
                  }
                : undefined
            }
            style={{
              display: 'grid',
              gridTemplateColumns: ACT_GRID,
              padding: '8px 12px',
              borderBottom: `1px solid ${theme.border}`,
              background: theme.bgCanvas,
              borderInlineStart: edge(a),
              alignItems: 'center',
              cursor: onOpen ? 'pointer' : 'default',
            }}
          >
            <span style={{ fontSize: 12, fontFamily: 'monospace', color: theme.textSecondary }}>
              {a.activityCode}
            </span>
            <div>
              {nameCell(a)}
              <div style={{ marginTop: 2 }}>{badges(a)}</div>
            </div>
            <span style={{ fontSize: 12, color: theme.textSecondary }}>
              {a.plannedStart ?? '—'}
            </span>
            <span style={{ fontSize: 12, color: theme.textSecondary }}>
              {a.plannedFinish ?? '—'}
            </span>
            <span style={{ fontSize: 12, color: theme.textSecondary }}>{a.durationDays}</span>
            <span
              style={{
                fontSize: 12,
                color: a.totalFloat === 0 ? theme.danger : theme.textSecondary,
              }}
            >
              {a.totalFloat ?? '—'}
            </span>
            {progress(a)}
            {rowMenu(menuFor(a), t('proj.detail.plMoreActionsFor', { name: a.name }))}
          </div>
        ),
      )}
    </div>
  )
}

// ── Resources ────────────────────────────────────────────────────────────────

export interface PlanResource {
  id: string
  name: string
  resourceType: string
  unit: string
  maxUnitsPerDay: number
  costPerUnit: number
  currencyCode: string
}

const RES_GRID = '1fr 100px 70px 80px 110px 40px'

export function PlanningResourceList<R extends PlanResource>({
  resources,
  isPhone,
  menuFor,
}: {
  resources: readonly R[]
  isPhone: boolean
  menuFor: (r: R) => MenuItem[]
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  return (
    <div
      data-testid="pl-resource-list"
      style={{
        border: `1px solid ${theme.border}`,
        borderRadius: 12,
        overflow: 'hidden',
        marginBottom: 20,
      }}
    >
      {!isPhone && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: RES_GRID,
            padding: '8px 12px',
            background: theme.bgSurface,
            borderBottom: `1px solid ${theme.border}`,
            fontSize: 11,
            fontWeight: 600,
            color: theme.textSecondary,
            textTransform: 'uppercase',
          }}
        >
          <span>{t('proj.detail.name')}</span>
          <span>{t('proj.detail.type')}</span>
          <span>{t('proj.detail.unit')}</span>
          <span>{t('proj.detail.maxDay')}</span>
          <span>{t('proj.detail.costUnit')}</span>
          <span />
        </div>
      )}
      {resources.map((r) =>
        isPhone ? (
          <div
            key={r.id}
            data-testid="pl-resource-row"
            style={{
              padding: '10px 12px',
              borderBottom: `1px solid ${theme.border}`,
              background: theme.bgCanvas,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, color: theme.textPrimary }}>{r.name}</div>
              <div
                style={{ fontSize: 12, color: theme.textSecondary, textTransform: 'capitalize' }}
              >
                {r.resourceType} · {r.unit}
              </div>
              <div style={{ fontSize: 12, color: theme.textSecondary }}>
                {t('proj.detail.plResMax', { n: r.maxUnitsPerDay })} ·{' '}
                {fmtPlanMoney(r.costPerUnit, r.currencyCode)}
              </div>
            </div>
            {rowMenu(menuFor(r), t('proj.detail.plMoreActionsFor', { name: r.name }))}
          </div>
        ) : (
          <div
            key={r.id}
            data-testid="pl-resource-row"
            style={{
              display: 'grid',
              gridTemplateColumns: RES_GRID,
              padding: '8px 12px',
              borderBottom: `1px solid ${theme.border}`,
              background: theme.bgCanvas,
              alignItems: 'center',
            }}
          >
            <span style={{ fontSize: 13, color: theme.textPrimary }}>{r.name}</span>
            <span style={{ fontSize: 12, color: theme.textSecondary, textTransform: 'capitalize' }}>
              {r.resourceType}
            </span>
            <span style={{ fontSize: 12, color: theme.textSecondary }}>{r.unit}</span>
            <span style={{ fontSize: 12, color: theme.textSecondary }}>{r.maxUnitsPerDay}</span>
            <span style={{ fontSize: 12, color: theme.textSecondary }}>
              {r.costPerUnit} {r.currencyCode}
            </span>
            {rowMenu(menuFor(r), t('proj.detail.plMoreActionsFor', { name: r.name }))}
          </div>
        ),
      )}
    </div>
  )
}

// ── Baselines ────────────────────────────────────────────────────────────────

export interface PlanBaseline {
  id: string
  name: string
  description: string | null
  baselineDate: string
  isActive: boolean
}

export function PlanningBaselineList<B extends PlanBaseline>({
  baselines,
  menuFor,
}: {
  baselines: readonly B[]
  menuFor: (b: B) => MenuItem[]
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  return (
    <div
      data-testid="pl-baseline-list"
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      {baselines.map((b) => (
        <div
          key={b.id}
          data-testid="pl-baseline-row"
          style={{
            background: theme.bgSurface,
            border: `1px solid ${theme.border}`,
            borderInlineStart: b.isActive
              ? `4px solid ${theme.accentSolid}`
              : `1px solid ${theme.border}`,
            borderRadius: 12,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: theme.textPrimary }}>
                {b.name}
              </span>
              {b.isActive && <Badge variant="accent">{t('proj.detail.active')}</Badge>}
            </div>
            {b.description && (
              <div style={{ fontSize: 12, color: theme.textSecondary, marginTop: 2 }}>
                {b.description}
              </div>
            )}
            <div style={{ fontSize: 11, color: theme.textSecondary, marginTop: 4 }}>
              {b.baselineDate}
            </div>
          </div>
          {rowMenu(menuFor(b), t('proj.detail.plMoreActionsFor', { name: b.name }))}
        </div>
      ))}
    </div>
  )
}
