// One-off import of selected projects and ALL of their purchase orders from the legacy
// workflow system (MariaDB dump "workflow_fnc_v3.1") into this ERP.
//
// Usage (from packages/db):
//   pnpm seed:legacy-po -- --dump "<path to workflow_fnc_v3_1.sql>"                       # DRY RUN (default): everything is rolled back
//   pnpm seed:legacy-po -- --dump "<path>" --apply --confirm-db=<database name>          # really writes
// Optional: --created-by <admin email>  --refs BA-1,BA-2 (each ref needs an entry in PROJECT_COMPANY)
//
// Design rules (see docs/claude/domain.md, CLAUDE.md "Hard rules"):
// - NOT part of run-seeds.ts / CI / deploy: it only runs when invoked by hand.
// - No production data lives in the repo: the dump is read from a path argument.
// - Idempotent: projects are matched on (company_id, code), POs on (company_id, po_number). An existing
//   project or PO is never modified; its lines are not re-inserted.
// - One transaction. Dry run is the default and ends in ROLLBACK.
// - Money: NUMERIC only, line totals computed in SQL. PO subtotal/total_amount are filled only when all
//   lines share one currency (same rule as recalcPOTotalsGW in the gateway); mixed-currency POs get NULL.
// - Old staff are NOT created as users or employees. A name links to an existing user/employee only when the old
//   email already exists in this database; otherwise the FK stays NULL and the name is kept as text in the PO notes.
import { readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { Pool, type PoolClient } from 'pg'
import { parseDumpTables, toObjects } from './mysql-dump-parser.js'

// ---------------------------------------------------------------------------------------------
// Configuration -- the only place with business decisions. Change here, not inline.
// ---------------------------------------------------------------------------------------------
const DEFAULT_REFS = ['BA-7969-2025', 'BA-6639-2024'] // old projects.ref_number (FNC New Factory, Total Energies PSI)
// true = import only POs with no approval date that are not deleted (23 in the 1 Dec 2026 dump); false = every PO.
const ONLY_UNAPPROVED = true

// Which company owns each project (its POs follow it). Same business rule as the old importer: Basra -> Al Watanyia.
const PROJECT_COMPANY: Record<string, string> = {
  'BA-7969-2025': '00000000-0000-0000-0000-000000000002', // FNC "New Factory" -> Nishtimani Factory
  'BA-6639-2024': '00000000-0000-0000-0000-000000000003', // Total Energies PSI (Basra) -> Al Watanyia
}
const LEGACY_TZ_OFFSET = '+03:00' // Iraq; the old system stored local wall-clock time, 12h clock without AM/PM

// Old projects.project_status. Both target projects are 3 = "Approved" (screenshots from the old UI).
// Only 3 is mapped on purpose; any other code aborts so nobody imports a project with a guessed status.
const PROJECT_STATUS: Record<string, { status: string; lifecycle_phase: string }> = {
  '3': { status: 'approved', lifecycle_phase: 'execution' },
}

// Old po.po_status -> purchase_orders.status. Meaning inferred from which stage dates are filled:
//   5 / 8 : every stage incl. approval date  -> closed (history, keeps them out of every worklist)
//   7     : never completed, often no submit date -> deleted
//   3 / 4 / 10 : pipeline finished except final approval -> pending_approval
//   0     : nothing filled -> draft
const PO_STATUS: Record<string, string> = {
  '0': 'draft',
  '3': 'pending_approval',
  '4': 'pending_approval',
  '5': 'closed',
  '7': 'deleted',
  '8': 'closed',
  '10': 'pending_approval',
}

const PRIORITY: Record<string, string> = {
  'low priority': 'low',
  'high priority': 'high',
  emergency: 'emergency',
}

// ---------------------------------------------------------------------------------------------
type Row = Record<string, string | null>

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  if (i >= 0) return process.argv[i + 1]
  const pre = process.argv.find((a) => a.startsWith(name + '='))
  return pre ? pre.slice(name.length + 1) : undefined
}
const has = (name: string) => process.argv.includes(name)

function loadEnv(): void {
  if (process.env['DATABASE_URL']) return
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    process.loadEnvFile(resolve(here, '../../../../.env'))
  } catch {
    /* handled below */
  }
}

const t = (v: string | null | undefined): string => (v ?? '').trim()
const nz = (v: string | null | undefined): string | null => (t(v) === '' ? null : t(v))

/** 'dd-mm-yyyy' or 'dd-mm-yyyy | hh:mm' or 'yyyy-mm-dd' -> ISO timestamp with the legacy offset, or null. */
function parseLegacyTs(v: string | null | undefined): string | null {
  const s = t(v)
  let m = /^(\d{2})-(\d{2})-(\d{4})(?:\s*\|\s*(\d{2}):(\d{2}))?$/.exec(s)
  if (m) return `${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00'}:${m[5] ?? '00'}:00${LEGACY_TZ_OFFSET}`
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}T00:00:00${LEGACY_TZ_OFFSET}`
  return null
}
const parseLegacyDate = (v: string | null | undefined): string | null => parseLegacyTs(v)?.slice(0, 10) ?? null

const NUM = /^\d+(\.\d+)?$/
const num = (v: string | null | undefined): string | null => (NUM.test(t(v)) ? t(v) : null)
const positive = (v: string | null): boolean => v !== null && Number(v) > 0

interface Anomaly {
  kind: string
  detail: Record<string, unknown>
}

async function main(): Promise<void> {
  loadEnv()
  const connectionString = process.env['DATABASE_URL']
  if (!connectionString) {
    console.error('[legacy-import] DATABASE_URL is not set')
    process.exit(1)
  }
  const dumpPath = arg('--dump')
  if (!dumpPath) {
    console.error('[legacy-import] --dump <path to .sql dump> is required')
    process.exit(1)
  }
  const apply = has('--apply')
  const dbName = new URL(connectionString).pathname.replace(/^\//, '')
  if (apply && arg('--confirm-db') !== dbName) {
    console.error(`[legacy-import] --apply needs --confirm-db=${dbName} (the database this process is connected to)`)
    process.exit(1)
  }
  const refs = (arg('--refs') ?? DEFAULT_REFS.join(',')).split(',').map((s) => s.trim())
  const unmapped = refs.filter((r) => !PROJECT_COMPANY[r])
  if (unmapped.length) {
    console.error(`[legacy-import] no company in PROJECT_COMPANY for: ${unmapped.join(', ')}`)
    process.exit(1)
  }
  const companyIds = [...new Set(refs.map((r) => PROJECT_COMPANY[r] as string))]

  console.warn(`[legacy-import] database=${dbName} refs=${refs.map((r) => `${r}->${PROJECT_COMPANY[r]}`).join(', ')} mode=${apply ? 'APPLY' : 'DRY RUN (rollback)'}`)

  // ---- read the dump ----------------------------------------------------------------------
  const tables = parseDumpTables(readFileSync(dumpPath, 'utf8'), ['projects', 'po', 'po_items', 'po_item_comments', 'users'])
  const oldProjects = toObjects(tables['projects']!).filter((p) => refs.includes(t(p['ref_number'])))
  const missing = refs.filter((r) => !oldProjects.some((p) => t(p['ref_number']) === r))
  if (missing.length) throw new Error(`projects not found in dump: ${missing.join(', ')}`)
  const allPos = toObjects(tables['po']!).filter((p) => refs.includes(t(p['po_ref_number'])))
  // Scope decision: import ONLY unapproved POs (no approval date) that were not deleted (old status 7). Everything else is left out.
  const oldPos = ONLY_UNAPPROVED ? allPos.filter((p) => !nz(p['approved_date']) && t(p['po_status']) !== '7') : allPos
  console.warn(`[legacy-import] POs in dump for these projects: ${allPos.length}; selected for import: ${oldPos.length} (ONLY_UNAPPROVED=${ONLY_UNAPPROVED})`)
  const poIds = new Set(oldPos.map((p) => p['po_id']))
  const oldItems = toObjects(tables['po_items']!).filter((i) => poIds.has(i['po_id']))
  const itemIds = new Set(oldItems.map((i) => i['item_id']))
  const oldComments = toObjects(tables['po_item_comments']!).filter((c) => itemIds.has(c['item_id']))
  const oldUsers = toObjects(tables['users']!)
  console.warn(`[legacy-import] source: ${oldProjects.length} projects, ${oldPos.length} POs, ${oldItems.length} items, ${oldComments.length} comments`)

  const itemsByPo = new Map<string, Row[]>()
  for (const i of oldItems) {
    const k = i['po_id'] as string
    if (!itemsByPo.has(k)) itemsByPo.set(k, [])
    itemsByPo.get(k)!.push(i)
  }
  const commentsByItem = new Map<string, Row[]>()
  for (const c of oldComments) {
    const k = c['item_id'] as string
    if (!commentsByItem.has(k)) commentsByItem.set(k, [])
    commentsByItem.get(k)!.push(c)
  }

  const anomalies: Anomaly[] = []
  const pool = new Pool({ connectionString })
  const client: PoolClient = await pool.connect()
  const importedPoIds: string[] = []
  const stats = { projectsCreated: 0, projectsExisting: 0, posCreated: 0, posExisting: 0, lines: 0, comments: 0, usersCreated: 0, usersReused: 0 }

  try {
    await client.query('BEGIN')

    // ---- preflight --------------------------------------------------------------------------
    const adminEmail = arg('--created-by')
    const createdByCo = new Map<string, string>()
    for (const companyId of companyIds) {
      const co = await client.query('SELECT id FROM companies WHERE id = $1', [companyId])
      if (co.rowCount === 0) throw new Error(`company ${companyId} not found in this database`)
      const adm = adminEmail
        ? await client.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1)', [adminEmail])
        : await client.query<{ id: string }>(
            `SELECT u.id FROM users u JOIN user_company_roles r ON r.user_id = u.id
              WHERE r.company_id = $1 AND r.role = 'system_admin' AND u.is_active ORDER BY u.created_at LIMIT 1`,
            [companyId],
          )
      if (adm.rowCount === 0) throw new Error(`no admin user found for company ${companyId}; pass --created-by <email>`)
      createdByCo.set(companyId, (adm.rows[0] as { id: string }).id)
    }

    // ---- staff: old names -> EXISTING users only (matched by the old email). Nothing is created. -------
    const nameFields = ['orgnized_by', 'submit_by', 'store_keeper', 'store_price_by', 'porcurment', 'porcurment_l2', 'approved_by']
    const names = new Set<string>()
    for (const p of oldPos) for (const f of nameFields) if (nz(p[f])) names.add(t(p[f]))
    const oldUserByName = new Map(oldUsers.map((u) => [t(u['user_name']), u]))
    const userIdByName = new Map<string, string>()
    for (const name of [...names].sort()) {
      const email = nz(oldUserByName.get(name)?.['user_email'])?.toLowerCase()
      if (!email) continue
      const ex = await client.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = $1', [email])
      if ((ex.rowCount ?? 0) > 0) {
        userIdByName.set(name, (ex.rows[0] as { id: string }).id)
        stats.usersReused++
      }
    }
    const uid = (name: string | null): string | null => (nz(name) ? (userIdByName.get(t(name)) ?? null) : null)

    // approver / store keeper / store pricing / procurement columns reference `employees` (HR records), not `users`.
    // We never create employees here (payroll/headcount side effects). A name resolves only if a real employee of this
    // company is already linked to the same user; otherwise the column stays NULL and the name goes into the PO notes.
    const empIdByCompanyUser = new Map<string, string | null>()
    const eid = (name: string | null, companyId: string): string | null => {
      const u = uid(name)
      return u ? (empIdByCompanyUser.get(`${companyId}|${u}`) ?? null) : null
    }
    for (const companyId of companyIds) {
      for (const u of new Set(userIdByName.values())) {
        const e = await client.query<{ id: string }>('SELECT id FROM employees WHERE user_id = $1 AND company_id = $2 ORDER BY created_at LIMIT 1', [u, companyId])
        empIdByCompanyUser.set(`${companyId}|${u}`, e.rowCount ? (e.rows[0] as { id: string }).id : null)
      }
    }
    let employeeLinks = 0
    const unlinkedStaff = new Set<string>()

    // ---- projects ---------------------------------------------------------------------------
    const projectIdByRef = new Map<string, string>()
    for (const p of oldProjects) {
      const ref = t(p['ref_number'])
      const companyId = PROJECT_COMPANY[ref] as string
      const createdBy = createdByCo.get(companyId) as string
      const map = PROJECT_STATUS[t(p['project_status'])]
      if (!map) throw new Error(`project ${ref}: old project_status '${p['project_status']}' has no mapping in PROJECT_STATUS`)
      // New UI: "Project No" = code, "RFQ No" = rfq_number. Old UI: "RFQ Number" = ref_number, "Project Number" = project_number.
      const code = (nz(p['project_number']) ?? ref).slice(0, 50)
      const submittedAt = parseLegacyTs(p['project_submit_date'])
      const approvedAt = parseLegacyTs(p['project_approved_date'])
      const res = await client.query<{ id: string }>(
        `INSERT INTO projects
           (company_id, code, name, project_type, status, lifecycle_phase, client_name, project_location, rfq_number,
            receiving_date, submission_date, submission_time, remarks, submitted_at, approved_at, created_by)
         VALUES ($1,$2,$3,'construction',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (company_id, code) DO NOTHING
         RETURNING id`,
        [
          companyId, code, t(p['project_name']), map.status, map.lifecycle_phase, nz(p['client_name']), nz(p['client_location']), ref,
          parseLegacyDate(p['receiving_date']), parseLegacyDate(p['submission_date']), nz(p['submission_time']),
          nz(p['remarks']), submittedAt, approvedAt, createdBy,
        ],
      )
      if ((res.rowCount ?? 0) > 0) {
        projectIdByRef.set(ref, (res.rows[0] as { id: string }).id)
        stats.projectsCreated++
        console.warn(`[legacy-import] project created: ${code} (${t(p['project_name'])})`)
      } else {
        const ex = await client.query<{ id: string }>('SELECT id FROM projects WHERE company_id = $1 AND code = $2', [companyId, code])
        projectIdByRef.set(ref, (ex.rows[0] as { id: string }).id)
        stats.projectsExisting++
        anomalies.push({ kind: 'project-already-existed-not-modified', detail: { code, id: (ex.rows[0] as { id: string }).id } })
        console.warn(`[legacy-import] project already exists, NOT modified: ${code}`)
      }
    }

    // ---- purchase orders + lines + comments --------------------------------------------------
    const usedNumbers = new Set<string>()
    const sorted = [...oldPos].sort((a, b) => Number(a['po_id']) - Number(b['po_id']))
    for (const po of sorted) {
      const oldId = po['po_id'] as string
      let poNumber = t(po['po_number']).slice(0, 50)
      if (usedNumbers.has(poNumber)) {
        const alt = `${poNumber}-dup${oldId}`.slice(0, 50)
        anomalies.push({ kind: 'duplicate-po-number-renamed', detail: { oldPoId: oldId, original: poNumber, imported: alt } })
        poNumber = alt
      }
      usedNumbers.add(poNumber)

      const status = PO_STATUS[t(po['po_status'])]
      if (!status) throw new Error(`PO ${poNumber}: old po_status '${po['po_status']}' has no mapping in PO_STATUS`)
      const priority = PRIORITY[t(po['po_priority']).toLowerCase()] ?? 'low'
      const projectId = projectIdByRef.get(t(po['po_ref_number'])) as string
      const companyId = PROJECT_COMPANY[t(po['po_ref_number'])] as string // a PO always belongs to its project's company
      const createdBy = createdByCo.get(companyId) as string
      const eid2 = (n: string | null) => eid(n, companyId)
      const items = (itemsByPo.get(oldId) ?? []).sort((a, b) => Number(a['item_id']) - Number(b['item_id']))

      // Line currency: USD if a USD price exists, else IQD if an IQD price exists, else the PO's single priced currency (or IQD).
      const priceOf = (i: Row) => ({ usd: num(i['item_price_dollar']), iqd: num(i['item_price_dinar']) })
      const pricedCur = new Set<string>()
      for (const i of items) {
        const { usd, iqd } = priceOf(i)
        if (positive(usd)) pricedCur.add('USD')
        else if (positive(iqd)) pricedCur.add('IQD')
      }
      const poCurrency = pricedCur.size === 1 ? ([...pricedCur][0] as string) : 'IQD'

      // Every staff role keeps its name as text in the notes whenever the FK column ends up NULL.
      const roles: [string, string | null, (n: string | null) => string | null][] = [
        ['organizer', po['orgnized_by'], uid], ['submitted by', po['submit_by'], uid],
        ['store keeper', po['store_keeper'], eid2], ['store pricing', po['store_price_by'], eid2], ['procurement', po['porcurment'], eid2],
        ['procurement 2nd', po['porcurment_l2'], eid2], ['approved by', po['approved_by'], eid2],
      ]
      const roleNotes: string[] = []
      for (const [label, who, resolve] of roles) {
        if (!nz(who)) continue
        if (resolve(who)) employeeLinks++
        else {
          roleNotes.push(`${label}: ${t(who)}`)
          unlinkedStaff.add(t(who))
        }
      }

      const created = await client.query<{ id: string }>(
        `INSERT INTO purchase_orders
           (company_id, po_number, status, currency_code, notes, expected_delivery_date, submitted_by, submitted_at, approved_at,
            created_by, created_at, updated_at, organizer_id, assigned_approver_id, store_keeper_id, store_pricing_id,
            procurement_officer_id, procurement_2nd_id, project_id, purpose, priority)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11::timestamptz, now()),COALESCE($11::timestamptz, now()),$12,$13,$14,$15,$16,$17,$18,'project',$19)
         ON CONFLICT (company_id, po_number) DO NOTHING
         RETURNING id`,
        [
          companyId, poNumber, status, poCurrency,
          `Legacy PO #${oldId} (workflow_fnc_v3.1), old status ${t(po['po_status'])}, old ref ${t(po['po_ref_number'])}.` +
            (roleNotes.length ? `\nLegacy staff: ${roleNotes.join('; ')}` : ''),
          parseLegacyDate(po['po_deadline']), uid(po['submit_by']), parseLegacyTs(po['submit_date']), parseLegacyTs(po['approved_date']),
          uid(po['orgnized_by']) ?? createdBy, parseLegacyTs(po['open_date']),
          uid(po['orgnized_by']), eid2(po['approved_by']), eid2(po['store_keeper']), eid2(po['store_price_by']),
          eid2(po['porcurment']), eid2(po['porcurment_l2']), projectId, priority,
        ],
      )
      if ((created.rowCount ?? 0) === 0) {
        stats.posExisting++
        continue
      }
      const poUuid = (created.rows[0] as { id: string }).id
      importedPoIds.push(poUuid)
      stats.posCreated++

      // lines
      const params: unknown[] = []
      const tuples: string[] = []
      const lineItemIds: string[] = []
      items.forEach((i, idx) => {
        const lineNo = idx + 1
        const notes: string[] = []
        const { usd, iqd } = priceOf(i)
        let currency = poCurrency
        let price: string | null = null
        if (positive(usd)) {
          currency = 'USD'
          price = usd
          if (positive(iqd)) {
            notes.push(`Legacy line also had an IQD price of ${iqd}; kept the USD price.`)
            anomalies.push({ kind: 'line-priced-in-two-currencies', detail: { po: poNumber, line: lineNo, usd, iqd } })
          }
        } else if (positive(iqd)) {
          currency = 'IQD'
          price = iqd
        }
        // Negative legacy prices (credits/discounts/reversals) cannot be stored (po_lines.unit_price >= 0, deliberately unchanged).
        // The imported line is a reference record: price 0, with the original value shown in the description and kept in the notes.
        const refTags: string[] = []
        for (const [raw, cur] of [[i['item_price_dollar'], 'USD'], [i['item_price_dinar'], 'IQD']] as const) {
          if (!nz(raw) || num(raw) !== null) continue
          if (/^-\d+(\.\d+)?$/.test(t(raw))) {
            const tag = `[Legacy credit: ${t(raw)} ${cur} x qty ${t(i['item_qty'])}]`
            refTags.push(tag)
            notes.push(`${tag} Not applied: the new system does not store negative prices.`)
            anomalies.push({ kind: 'line-negative-price-kept-as-reference', detail: { po: poNumber, line: lineNo, value: t(raw), currency: cur, qty: t(i['item_qty']) } })
          } else {
            notes.push(`Legacy price cell '${t(raw)}' is not a number and was not stored.`)
            anomalies.push({ kind: 'line-price-garbled', detail: { po: poNumber, line: lineNo, value: t(raw) } })
          }
        }
        let qty = num(i['item_qty'])
        if (!positive(qty)) {
          notes.push(`Legacy quantity '${t(i['item_qty'])}' is not positive; imported as 1 with price 0 so the line total stays 0.`)
          anomalies.push({ kind: 'line-qty-invalid', detail: { po: poNumber, line: lineNo, qty: t(i['item_qty']), price } })
          if (price) notes.push(`Legacy unit price was ${price} ${currency}.`)
          qty = '1'
          price = null
        }
        let description = t(i['item_desc']) || '(no description)'
        const suffix = refTags.length ? ' ' + refTags.join(' ') : ''
        if (description.length + suffix.length > 500) {
          notes.push(`Full description: ${description}`)
          description = description.slice(0, Math.max(0, 497 - suffix.length)) + '…'
        }
        description += suffix
        let uom = t(i['item_unit']) || 'unit'
        if (uom.length > 20) {
          notes.push(`Full unit: ${uom}`)
          uom = uom.slice(0, 20)
        }
        if (nz(i['item_note'])) notes.push(`Note: ${t(i['item_note'])}`)
        if (nz(i['item_price_note'])) notes.push(`Price note: ${t(i['item_price_note'])}`)
        if (nz(i['item_price_comment'])) notes.push(`Price comment: ${t(i['item_price_comment'])}`)
        if (nz(i['item_completion_note'])) notes.push(`Completion note: ${t(i['item_completion_note'])}`)

        const sUsd = num(i['item_store_price_dollar'])
        const sIqd = num(i['item_store_price_dinar'])
        const storePrice = positive(sUsd) ? sUsd : positive(sIqd) ? sIqd : null
        const storeCur = positive(sUsd) ? 'USD' : positive(sIqd) ? 'IQD' : null
        const avail = num(i['item_stock_available'])

        const base = params.length
        params.push(
          poUuid, lineNo, description, qty, uom, price ?? '0', currency,
          storePrice, storeCur, nz(i['item_stock_note']), notes.length ? notes.join('\n') : null,
          positive(avail), avail ?? '0', positive(price) ? price : null, t(i['item_done']) === '1',
        )
        const p = (n: number) => `$${base + n}`
        tuples.push(
          `(${p(1)},${p(2)},${p(3)},${p(4)}::numeric,${p(5)},${p(6)}::numeric,${p(7)},ROUND(${p(4)}::numeric * ${p(6)}::numeric, 4),` +
            `${p(8)}::numeric,${p(9)},${p(10)},${p(11)},${p(12)},${p(13)}::numeric,${p(14)}::numeric,${p(15)})`,
        )
        lineItemIds.push(i['item_id'] as string)
      })

      if (tuples.length) {
        const ins = await client.query<{ id: string; line_number: number }>(
          `INSERT INTO po_lines
             (po_id, line_number, description, qty_ordered, uom, unit_price, currency_code, total_price,
              store_price, store_price_currency, store_price_notes, verification_notes, in_stock, qty_from_stock,
              approved_unit_price, is_bought)
           VALUES ${tuples.join(',')} RETURNING id, line_number`,
          params,
        )
        stats.lines += ins.rowCount ?? 0

        // comments (old po_item_comments -> po_line_comments)
        const cParams: unknown[] = []
        const cTuples: string[] = []
        for (const r of ins.rows) {
          const itemId = lineItemIds[r.line_number - 1] as string
          for (const c of commentsByItem.get(itemId) ?? []) {
            const b = cParams.length
            cParams.push(r.id, poUuid, t(c['comment']) || '(empty)', (t(c['comment_by']) || 'legacy').slice(0, 200), parseLegacyTs(c['comment_date']))
            cTuples.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},COALESCE($${b + 5}::timestamptz, now()))`)
          }
        }
        if (cTuples.length) {
          const cr = await client.query(
            `INSERT INTO po_line_comments (po_line_id, po_id, comment, created_by_name, created_at) VALUES ${cTuples.join(',')}`,
            cParams,
          )
          stats.comments += cr.rowCount ?? 0
        }
      }
    }

    // ---- PO totals: same rule as recalcPOTotalsGW (single currency -> value, mixed -> NULL) ---------
    if (importedPoIds.length) {
      await client.query(
        `UPDATE purchase_orders p
            SET subtotal = s.sub, total_amount = s.sub, currency_code = COALESCE(s.cur, p.currency_code)
           FROM (SELECT po_id,
                        CASE WHEN COUNT(DISTINCT currency_code) = 1 THEN SUM(total_price) END AS sub,
                        CASE WHEN COUNT(DISTINCT currency_code) = 1 THEN MIN(currency_code) END AS cur
                   FROM po_lines WHERE po_id = ANY($1::uuid[]) GROUP BY po_id) s
          WHERE p.id = s.po_id`,
        [importedPoIds],
      )
    }

    // ---- verification (inside the transaction) -------------------------------------------------
    const v = await client.query(
      `SELECT pr.code, c.name AS company, count(DISTINCT po.id) AS pos, count(l.id) AS lines,
              bool_and(po.company_id = pr.company_id) AS company_matches_project
         FROM purchase_orders po JOIN projects pr ON pr.id = po.project_id JOIN companies c ON c.id = po.company_id
         LEFT JOIN po_lines l ON l.po_id = po.id
        WHERE po.id = ANY($1::uuid[]) GROUP BY pr.code, c.name ORDER BY pr.code`,
      [importedPoIds],
    )
    console.warn('[legacy-import] per project (POs, lines):')
    for (const r of v.rows) console.warn(`   ${r.code} [${r.company}]: ${r.pos} POs, ${r.lines} lines, PO company = project company: ${r.company_matches_project}`)
    if (v.rows.some((r) => r.company_matches_project !== true)) throw new Error('a PO ended up in a different company than its project')
    const sums = await client.query(
      `SELECT l.currency_code, ROUND(SUM(l.total_price), 2) AS total FROM po_lines l WHERE l.po_id = ANY($1::uuid[]) GROUP BY 1 ORDER BY 1`,
      [importedPoIds],
    )
    console.warn('[legacy-import] imported line totals by currency:', sums.rows.map((r) => `${r.currency_code}=${r.total}`).join('  '))
    const byStatus = await client.query(
      `SELECT status, count(*) AS n FROM purchase_orders WHERE id = ANY($1::uuid[]) GROUP BY 1 ORDER BY 2 DESC`,
      [importedPoIds],
    )
    console.warn('[legacy-import] imported POs by status:', byStatus.rows.map((r) => `${r.status}=${r.n}`).join('  '))

    console.warn(`[legacy-import] staff role columns linked to existing users/employees: ${employeeLinks}; staff kept as text in PO notes only: ${[...unlinkedStaff].sort().join(', ') || 'none'}`)
    const expectLines = oldItems.length
    if (importedPoIds.length === oldPos.length && stats.lines !== expectLines) {
      throw new Error(`line count mismatch: inserted ${stats.lines}, dump has ${expectLines}`)
    }

    if (apply) {
      await client.query('COMMIT')
      console.warn('[legacy-import] COMMITTED.')
    } else {
      await client.query('ROLLBACK')
      console.warn('[legacy-import] DRY RUN: rolled back, nothing was written.')
    }
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('[legacy-import] FAILED, rolled back:', err)
    process.exitCode = 1
  } finally {
    client.release()
    await pool.end()
  }

  const report = join(tmpdir(), `legacy-import-report-${Date.now()}.json`)
  writeFileSync(report, JSON.stringify({ stats, anomalyCounts: countBy(anomalies), anomalies }, null, 2))
  console.warn('[legacy-import] stats:', JSON.stringify(stats))
  console.warn('[legacy-import] anomaly counts:', JSON.stringify(countBy(anomalies)))
  console.warn(`[legacy-import] full report: ${report}`)
}

function countBy(a: Anomaly[]): Record<string, number> {
  const o: Record<string, number> = {}
  for (const x of a) o[x.kind] = (o[x.kind] ?? 0) + 1
  return o
}

await main()
