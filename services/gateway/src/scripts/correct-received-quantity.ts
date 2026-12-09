// One-off correction (playbook #171): ONE item of a goods receipt was recorded with too many units, and a Store Out then issued
// every one of them, so the receipt can no longer be reversed (nothing is left on the shelf) and the order cannot be lowered to the
// real quantity. Case: NF-PO-2026-0226, celery (KIT-097), 20 recorded and issued, 10 really delivered.
//
// It brings FOUR records down to the real quantity together, in one transaction, so the shelf and every document still agree:
//   - the receipt line (po_receipt_lines.qty_received) and the order line's received quantity (po_lines.qty_received),
//   - the Store Out line (qty_issued, and total_cost = quantity x unit cost),
//   - the two stock moves, corrected the way the app's own admin correction does it: the old row is stamped superseded, a
//     reversal row is added (already superseded) and a corrected row is added. The append-only ledger is never edited in place.
// The order of the stock steps keeps the shelf from dipping below zero at any point:
//   1. reverse the issue (the units come back), 2. post the corrected receipt, 3. reverse the old receipt, 4. post the corrected issue.
// The shelf ends where it started. The order's ORDERED quantity is not touched: the organizer lowers it in the review afterwards.
//
// It refuses (writes nothing) unless the case is exactly the simple one: a confirmed receipt, an issued Store Out of that order with
// no project, exactly one live move each, the same quantity on all four records, a real shelf, no vendor invoice, return or project
// cost on the line, no lot, and no equipment. It does not touch any other item of the receipt or the Store Out.
//
// Three modes. Default: reads and prints what it would do (writes nothing). --rehearse: does every write, prints the state before
// and after, then ROLLS BACK and checks the database is as it was. --apply: does the writes, COMMITS, then re-reads the COMMITTED
// state on a second connection and fails if anything differs. Both --rehearse and --apply need --actor-email. Take a pg_dump first.
//
// Run on the server, from the gateway folder, after sourcing the app's .env:
//   node dist/scripts/correct-received-quantity.js --company "Nishtimani Factory" --po NF-PO-2026-0226 --receipt NF-SI-2026-000180 \
//     --store-out NF-SO-2026-00429 --sku KIT-097 --qty 10 --reason "Vendor receipt shows 10" [--rehearse | --apply] --actor-email you@company.com
/* eslint-disable no-console -- a command-line script: printing is its output */
import { pathToFileURL } from 'node:url'
import { pool, type PoolClient } from '@fnc-erp/db'

export interface CorrectionOptions {
  mode: 'plan' | 'rehearse' | 'apply'
  // A company id or its exact name.
  company: string
  po: string
  receipt: string
  storeOut: string
  sku: string
  // The real quantity: more than 0 and less than what is recorded now.
  qty: number
  reason: string
  actorEmail?: string
}

type Exec = Pick<PoolClient, 'query'>

interface MoveRow {
  id: string
  company_id: string
  product_id: string
  from_location_id: string
  to_location_id: string
  qty: string
  unit_cost: string
  source_type: string
  source_id: string
  po_line_id: string | null
  po_receipt_line_id: string | null
  currency_code: string | null
  lot_id: string | null
}

export interface Target {
  companyId: string
  company: string
  poId: string
  poNumber: string
  receiptId: string
  receiptNumber: string
  issueId: string
  issueNumber: string
  productId: string
  sku: string
  poLineId: string
  receiptLineId: string
  issueLineId: string
  shelfId: string
  shelfName: string
  oldQty: number
  receiptMove: MoveRow
  issueMove: MoveRow
}

export interface Snapshot {
  receiptLineQty: string
  poLineReceived: string
  poLineOrdered: string
  issueLineQty: string
  issueLineCost: string
  receiptTotal: string
  issueTotal: string
  liveReceiptMoves: string[]
  liveIssueMoves: string[]
  shelfOnHand: string
}

export interface CorrectionReport {
  mode: CorrectionOptions['mode']
  target: Target
  newQty: number
  before: Snapshot
  after: Snapshot | null
  steps: string[]
  verified: boolean
}

const EPS = 0.00005
const one = <T>(rows: T[], what: string): T => {
  if (rows.length !== 1) throw new Error(`Expected exactly one ${what}, found ${rows.length}`)
  return rows[0]
}

export async function loadTarget(
  exec: Exec,
  opts: CorrectionOptions,
  lock: boolean,
): Promise<Target> {
  const forUpdate = lock ? ' FOR UPDATE' : ''
  const companies = await exec.query<{ id: string; name: string }>(
    `SELECT id, name FROM companies WHERE id::text = $1 OR lower(name) = lower($1)`,
    [opts.company],
  )
  const company = one(companies.rows, `company matching "${opts.company}"`)

  const po = one(
    (
      await exec.query<{ id: string; po_number: string }>(
        `SELECT id, po_number FROM purchase_orders WHERE company_id = $1 AND po_number = $2${forUpdate}`,
        [company.id, opts.po],
      )
    ).rows,
    `purchase order ${opts.po} of ${company.name}`,
  )
  const receipt = one(
    (
      await exec.query<{ id: string; status: string }>(
        `SELECT id, status FROM po_receipts WHERE po_id = $1 AND receipt_number = $2`,
        [po.id, opts.receipt],
      )
    ).rows,
    `receipt ${opts.receipt} of ${opts.po}`,
  )
  if (receipt.status !== 'confirmed')
    throw new Error(
      `Receipt ${opts.receipt} is '${receipt.status}', only a confirmed receipt is corrected here`,
    )
  const issue = one(
    (
      await exec.query<{
        id: string
        status: string
        po_id: string | null
        project_id: string | null
      }>(
        `SELECT id, status, po_id, project_id FROM project_material_issues WHERE company_id = $1 AND issue_number = $2`,
        [company.id, opts.storeOut],
      )
    ).rows,
    `Store Out ${opts.storeOut} of ${company.name}`,
  )
  if (issue.status !== 'issued')
    throw new Error(
      `Store Out ${opts.storeOut} is '${issue.status}', only an issued Store Out is corrected here`,
    )
  if (issue.po_id !== po.id)
    throw new Error(`Store Out ${opts.storeOut} is not linked to purchase order ${opts.po}`)
  if (issue.project_id)
    throw new Error(
      `Store Out ${opts.storeOut} belongs to a project, so project cost was booked: this script does not correct that`,
    )

  const product = one(
    (
      await exec.query<{ id: string }>(
        `SELECT id FROM products WHERE company_id = $1 AND sku = $2`,
        [company.id, opts.sku],
      )
    ).rows,
    `product ${opts.sku} of ${company.name}`,
  )
  const poLine = one(
    (
      await exec.query<{ id: string; qty_received: string }>(
        `SELECT id, qty_received FROM po_lines WHERE po_id = $1 AND product_id = $2${forUpdate}`,
        [po.id, product.id],
      )
    ).rows,
    `line of ${opts.po} for ${opts.sku}`,
  )
  const receiptLine = one(
    (
      await exec.query<{ id: string; qty_received: string }>(
        `SELECT id, qty_received FROM po_receipt_lines WHERE receipt_id = $1 AND po_line_id = $2${forUpdate}`,
        [receipt.id, poLine.id],
      )
    ).rows,
    `line of receipt ${opts.receipt} for ${opts.sku}`,
  )
  const issueLine = one(
    (
      await exec.query<{
        id: string
        qty_issued: string
        is_returnable: boolean | null
        lot_id: string | null
      }>(
        `SELECT id, qty_issued, is_returnable, lot_id FROM project_material_issue_lines
          WHERE issue_id = $1 AND product_id = $2${forUpdate}`,
        [issue.id, product.id],
      )
    ).rows,
    `line of Store Out ${opts.storeOut} for ${opts.sku}`,
  )
  if (issueLine.is_returnable === true)
    throw new Error(
      `The ${opts.sku} line of Store Out ${opts.storeOut} is equipment: it is not corrected here`,
    )
  if (issueLine.lot_id)
    throw new Error(
      `The ${opts.sku} line of Store Out ${opts.storeOut} is lot tracked: not corrected here`,
    )

  const receiptMove = one(
    (
      await exec.query<MoveRow>(
        `SELECT * FROM stock_moves WHERE po_receipt_line_id = $1 AND superseded_at IS NULL`,
        [receiptLine.id],
      )
    ).rows,
    `live stock move of the receipt line`,
  )
  const issueMove = one(
    (
      await exec.query<MoveRow>(
        `SELECT * FROM stock_moves WHERE source_type = 'material_issue' AND source_id = $1 AND product_id = $2
            AND superseded_at IS NULL`,
        [issue.id, product.id],
      )
    ).rows,
    `live stock move of the Store Out line`,
  )
  if (receiptMove.lot_id !== null || issueMove.lot_id !== null)
    throw new Error('A lot tracked move is not corrected here')

  const oldQty = parseFloat(receiptLine.qty_received)
  const same = [poLine.qty_received, issueLine.qty_issued, receiptMove.qty, issueMove.qty].map(
    parseFloat,
  )
  if (same.some((q) => Math.abs(q - oldQty) > EPS))
    throw new Error(
      `The four records do not hold the same quantity (receipt line ${oldQty}, order line received ${same[0]}, Store Out line ${same[1]}, receipt move ${same[2]}, issue move ${same[3]}): this is not the simple case`,
    )
  if (!(opts.qty > 0) || !(opts.qty < oldQty - EPS))
    throw new Error(`The new quantity must be more than 0 and less than ${oldQty}`)

  // The shelf: where the receipt put the units and the Store Out took them from, a real place, with the usual virtual ends.
  if (receiptMove.to_location_id !== issueMove.from_location_id)
    throw new Error(
      'The receipt put the units somewhere other than the shelf the Store Out took them from',
    )
  const locs = await exec.query<{ id: string; type: string; name: string }>(
    `SELECT id, type, name FROM stock_locations WHERE id = ANY($1::uuid[])`,
    [[receiptMove.from_location_id, receiptMove.to_location_id, issueMove.to_location_id]],
  )
  const typeOf = (id: string): string => locs.rows.find((l) => l.id === id)?.type ?? '?'
  if (typeOf(receiptMove.from_location_id) !== 'virtual_in')
    throw new Error('The receipt move does not come from Virtual Receipts')
  if (typeOf(issueMove.to_location_id) !== 'virtual_out')
    throw new Error('The Store Out move does not go to Virtual Consumption')
  if (['virtual_in', 'virtual_out', 'transit'].includes(typeOf(receiptMove.to_location_id)))
    throw new Error('The shelf is not a real location')
  const shelf = locs.rows.find((l) => l.id === receiptMove.to_location_id)

  // Nothing downstream that this script does not know how to correct.
  const invoiced = await exec.query(
    `SELECT 1 FROM vendor_invoice_lines WHERE po_line_id = $1 LIMIT 1`,
    [poLine.id],
  )
  if (invoiced.rows.length > 0)
    throw new Error(`Line ${opts.sku} is on a vendor invoice: reconcile that first`)
  const returned = await exec.query(`SELECT 1 FROM po_return_items WHERE po_line_id = $1 LIMIT 1`, [
    poLine.id,
  ])
  if (returned.rows.length > 0)
    throw new Error(`Line ${opts.sku} is covered by a vendor return: reconcile that first`)
  const otherReceipts = await exec.query(
    `SELECT 1 FROM po_receipt_lines prl JOIN po_receipts r ON r.id = prl.receipt_id
      WHERE prl.po_line_id = $1 AND prl.id <> $2 AND r.status <> 'reversed' LIMIT 1`,
    [poLine.id, receiptLine.id],
  )
  if (otherReceipts.rows.length > 0)
    throw new Error(`Line ${opts.sku} has another receipt: not the simple case`)
  const cost = await exec.query(
    `SELECT 1 FROM project_cost_actuals WHERE source_id = ANY($1::uuid[]) LIMIT 1`,
    [[issue.id, issueLine.id, receiptLine.id, poLine.id]],
  )
  if (cost.rows.length > 0)
    throw new Error('Project cost was booked against one of these records: not corrected here')

  return {
    companyId: company.id,
    company: company.name,
    poId: po.id,
    poNumber: po.po_number,
    receiptId: receipt.id,
    receiptNumber: opts.receipt,
    issueId: issue.id,
    issueNumber: opts.storeOut,
    productId: product.id,
    sku: opts.sku,
    poLineId: poLine.id,
    receiptLineId: receiptLine.id,
    issueLineId: issueLine.id,
    shelfId: receiptMove.to_location_id,
    shelfName: shelf?.name ?? receiptMove.to_location_id,
    oldQty,
    receiptMove,
    issueMove,
  }
}

export async function snapshotOf(exec: Exec, t: Target): Promise<Snapshot> {
  const str = async (sql: string, params: unknown[]): Promise<string> => {
    const r = await exec.query<{ v: string | null }>(sql, params)
    return String(r.rows[0]?.v ?? '0')
  }
  const ids = async (sql: string, params: unknown[]): Promise<string[]> => {
    const r = await exec.query<{ q: string }>(sql, params)
    return r.rows.map((x) => String(x.q))
  }
  return {
    receiptLineQty: await str(`SELECT qty_received AS v FROM po_receipt_lines WHERE id = $1`, [
      t.receiptLineId,
    ]),
    poLineReceived: await str(`SELECT qty_received AS v FROM po_lines WHERE id = $1`, [t.poLineId]),
    poLineOrdered: await str(`SELECT qty_ordered AS v FROM po_lines WHERE id = $1`, [t.poLineId]),
    issueLineQty: await str(
      `SELECT qty_issued AS v FROM project_material_issue_lines WHERE id = $1`,
      [t.issueLineId],
    ),
    issueLineCost: await str(
      `SELECT total_cost AS v FROM project_material_issue_lines WHERE id = $1`,
      [t.issueLineId],
    ),
    receiptTotal: await str(
      `-- currency-safe: one receipt of one company, shown to the person running the script only
       SELECT SUM(prl.qty_received * pl.unit_price) AS v FROM po_receipt_lines prl
         JOIN po_lines pl ON pl.id = prl.po_line_id WHERE prl.receipt_id = $1`,
      [t.receiptId],
    ),
    issueTotal: await str(
      `-- currency-safe: one Store Out of one company, shown to the person running the script only
       SELECT SUM(total_cost) AS v FROM project_material_issue_lines WHERE issue_id = $1`,
      [t.issueId],
    ),
    liveReceiptMoves: await ids(
      `SELECT qty::text AS q FROM stock_moves WHERE po_receipt_line_id = $1 AND superseded_at IS NULL`,
      [t.receiptLineId],
    ),
    liveIssueMoves: await ids(
      `SELECT qty::text AS q FROM stock_moves WHERE source_type = 'material_issue' AND source_id = $1
          AND product_id = $2 AND superseded_at IS NULL`,
      [t.issueId, t.productId],
    ),
    shelfOnHand: await str(
      `SELECT qty_on_hand AS v FROM stock_balances WHERE product_id = $1 AND location_id = $2 AND lot_id IS NULL`,
      [t.productId, t.shelfId],
    ),
  }
}

// What the correction does, in the order it does it (printed by every mode).
export function stepsFor(t: Target, newQty: number): string[] {
  return [
    `1. Reverse the Store Out issue: ${t.oldQty} unit(s) come back to ${t.shelfName}`,
    `2. Post the corrected receipt: ${newQty} unit(s) into ${t.shelfName}`,
    `3. Reverse the old receipt: ${t.oldQty} unit(s) out of ${t.shelfName}`,
    `4. Post the corrected issue: ${newQty} unit(s) out of ${t.shelfName}`,
    `5. Receipt line ${t.oldQty} -> ${newQty}; order line received ${t.oldQty} -> ${newQty}; Store Out line ${t.oldQty} -> ${newQty} (cost = quantity x unit cost)`,
  ]
}

async function insertMove(
  client: Exec,
  orig: MoveRow,
  o: { reverse: boolean; qty: number; note: string; actorId: string },
): Promise<void> {
  await client.query(
    `INSERT INTO stock_moves
       (company_id, product_id, from_location_id, to_location_id, moved_at, qty, unit_cost, total_cost, source_type, source_id,
        notes, moved_by, po_line_id, po_receipt_line_id, currency_code, superseded_at)
     VALUES ($1, $2, $3, $4, NOW(), $5::numeric, $6::numeric, ROUND($5::numeric * $6::numeric, 4), $7, $8, $9, $10, $11, $12,
             COALESCE($13::text, 'IQD'), CASE WHEN $14::boolean THEN NOW() ELSE NULL END)`,
    [
      orig.company_id,
      orig.product_id,
      o.reverse ? orig.to_location_id : orig.from_location_id,
      o.reverse ? orig.from_location_id : orig.to_location_id,
      o.qty,
      orig.unit_cost,
      orig.source_type,
      orig.source_id,
      o.note,
      o.actorId,
      orig.po_line_id,
      orig.po_receipt_line_id,
      orig.currency_code,
      o.reverse,
    ],
  )
}

async function writeCorrection(
  client: PoolClient,
  t: Target,
  newQty: number,
  actorId: string,
  reason: string,
): Promise<void> {
  const note = (what: string, id: string): string =>
    `Quantity correction (${reason}): ${what} ${id}`

  // A correction is not a physical movement: remember when each balance row last moved and put that back afterwards.
  const places = [t.receiptMove.from_location_id, t.shelfId, t.issueMove.to_location_id]
  const moved = await client.query<{ location_id: string; last_move_at: string | null }>(
    `SELECT location_id, last_move_at FROM stock_balances
      WHERE product_id = $1 AND location_id = ANY($2::uuid[]) AND lot_id IS NULL FOR UPDATE`,
    [t.productId, places],
  )

  // The shelf is read under a lock first; every step below keeps it at zero or more.
  await client.query(
    `UPDATE stock_moves SET superseded_at = NOW() WHERE id = ANY($1::uuid[]) AND superseded_at IS NULL`,
    [[t.issueMove.id, t.receiptMove.id]],
  )
  await insertMove(client, t.issueMove, {
    reverse: true,
    qty: t.oldQty,
    note: note('reversal of', t.issueMove.id),
    actorId,
  })
  await insertMove(client, t.receiptMove, {
    reverse: false,
    qty: newQty,
    note: note('corrected receipt for', t.receiptMove.id),
    actorId,
  })
  await insertMove(client, t.receiptMove, {
    reverse: true,
    qty: t.oldQty,
    note: note('reversal of', t.receiptMove.id),
    actorId,
  })
  await insertMove(client, t.issueMove, {
    reverse: false,
    qty: newQty,
    note: note('corrected issue for', t.issueMove.id),
    actorId,
  })

  for (const m of moved.rows)
    await client.query(
      `UPDATE stock_balances SET last_move_at = $3 WHERE product_id = $1 AND location_id = $2 AND lot_id IS NULL`,
      [t.productId, m.location_id, m.last_move_at],
    )

  const recvLine = await client.query(
    `UPDATE po_receipt_lines SET qty_received = $2 WHERE id = $1 AND qty_received = $3::numeric`,
    [t.receiptLineId, newQty, t.oldQty],
  )
  if (recvLine.rowCount !== 1) throw new Error('The receipt line changed while the correction ran')
  await client.query(
    `UPDATE po_lines SET qty_received = (
       -- currency-safe: qty_received is a quantity, not money
       SELECT COALESCE(SUM(prl.qty_received), 0) FROM po_receipt_lines prl
         JOIN po_receipts pr2 ON pr2.id = prl.receipt_id
        WHERE prl.po_line_id = $1 AND pr2.status <> 'reversed') WHERE id = $1`,
    [t.poLineId],
  )
  const issueLine = await client.query(
    `UPDATE project_material_issue_lines SET qty_issued = $2::numeric, total_cost = ROUND($2::numeric * unit_cost, 4)
      WHERE id = $1 AND qty_issued = $3::numeric`,
    [t.issueLineId, newQty, t.oldQty],
  )
  if (issueLine.rowCount !== 1)
    throw new Error('The Store Out line changed while the correction ran')

  // Plain SQL, not logAudit: logAudit swallows its own errors, and a failed insert inside the transaction would turn COMMIT
  // into a silent ROLLBACK while this script printed APPLIED (playbook #48).
  const audit = async (table: string, id: string, oldV: object, newV: object): Promise<void> => {
    await client.query(
      `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values)
       VALUES ($1, $2, 'correct_received_quantity', $3, $4, $5::jsonb, $6::jsonb)`,
      [
        actorId,
        t.companyId,
        table,
        id,
        JSON.stringify({ ...oldV, reason }),
        JSON.stringify({ ...newV, reason }),
      ],
    )
  }
  await audit(
    'po_receipt_lines',
    t.receiptLineId,
    { qty_received: t.oldQty, receipt: t.receiptNumber },
    { qty_received: newQty },
  )
  await audit(
    'po_lines',
    t.poLineId,
    { qty_received: t.oldQty, po: t.poNumber },
    { qty_received: newQty },
  )
  await audit(
    'project_material_issue_lines',
    t.issueLineId,
    { qty_issued: t.oldQty, store_out: t.issueNumber },
    { qty_issued: newQty },
  )
}

function expectedAfter(before: Snapshot, newQty: number): Partial<Snapshot> {
  return {
    receiptLineQty: String(newQty),
    poLineReceived: String(newQty),
    issueLineQty: String(newQty),
    liveReceiptMoves: [String(newQty)],
    liveIssueMoves: [String(newQty)],
    // the shelf ends where it started
    shelfOnHand: before.shelfOnHand,
  }
}

const sameNumber = (a: string, b: string): boolean => Math.abs(parseFloat(a) - parseFloat(b)) < EPS

// Compares a snapshot with what it must be after the correction; returns the differences (empty means correct).
export function differences(before: Snapshot, after: Snapshot, newQty: number): string[] {
  const want = expectedAfter(before, newQty)
  const out: string[] = []
  const num = (k: keyof Snapshot): void => {
    if (!sameNumber(String(after[k]), String(want[k])))
      out.push(`${k}: ${String(after[k])} (wanted ${String(want[k])})`)
  }
  num('receiptLineQty')
  num('poLineReceived')
  num('issueLineQty')
  num('shelfOnHand')
  for (const k of ['liveReceiptMoves', 'liveIssueMoves'] as const) {
    const got = after[k]
    if (got.length !== 1 || !sameNumber(got[0] ?? '0', String(newQty)))
      out.push(`${k}: ${JSON.stringify(got)} (wanted one move of ${newQty})`)
  }
  if (after.poLineOrdered !== before.poLineOrdered)
    out.push('the ordered quantity changed, it must not')
  return out
}

export async function correctReceivedQuantity(opts: CorrectionOptions): Promise<CorrectionReport> {
  if (!opts.reason.trim()) throw new Error('--reason is required')
  if (opts.mode !== 'plan' && !opts.actorEmail)
    throw new Error('--rehearse and --apply need --actor-email <administrator>')

  if (opts.mode === 'plan') {
    const t = await loadTarget(pool, opts, false)
    return {
      mode: 'plan',
      target: t,
      newQty: opts.qty,
      before: await snapshotOf(pool, t),
      after: null,
      steps: stepsFor(t, opts.qty),
      verified: false,
    }
  }

  const actor = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1)`,
    [opts.actorEmail],
  )
  if (!actor.rows[0]) throw new Error(`No user with the email ${String(opts.actorEmail)}`)
  const actorId = actor.rows[0].id

  const client = await pool.connect()
  let target: Target | null = null
  let before: Snapshot | null = null
  let after: Snapshot | null = null
  try {
    await client.query('BEGIN')
    target = await loadTarget(client, opts, true)
    before = await snapshotOf(client, target)
    await writeCorrection(client, target, opts.qty, actorId, opts.reason)
    after = await snapshotOf(client, target)
    const wrong = differences(before, after, opts.qty)
    if (wrong.length > 0)
      throw new Error(`The corrected state is not what it should be: ${wrong.join('; ')}`)
    if (opts.mode === 'rehearse') {
      await client.query('ROLLBACK')
    } else {
      await client.query('COMMIT')
    }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw e
  } finally {
    client.release()
  }

  // Read the database again on a different connection before saying it worked.
  const reread = await snapshotOf(pool, target)
  if (opts.mode === 'rehearse') {
    if (JSON.stringify(reread) !== JSON.stringify(before))
      throw new Error(
        'The rehearsal was NOT rolled back cleanly: the database differs from before. Check it now.',
      )
  } else {
    const wrong = differences(before, reread, opts.qty)
    if (wrong.length > 0)
      throw new Error(`After COMMIT the data is not as expected: ${wrong.join('; ')}`)
    const audited = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
        WHERE action = 'correct_received_quantity' AND user_id = $1 AND record_id = ANY($2::uuid[])`,
      [actorId, [target.receiptLineId, target.poLineId, target.issueLineId]],
    )
    if (parseInt(audited.rows[0]?.n ?? '0', 10) < 3)
      throw new Error('The audit rows are missing after COMMIT; check the database')
  }
  return {
    mode: opts.mode,
    target,
    newQty: opts.qty,
    before,
    after: opts.mode === 'rehearse' ? after : reread,
    steps: stepsFor(target, opts.qty),
    verified: true,
  }
}

function printReport(r: CorrectionReport): void {
  const t = r.target
  console.log(
    `\n${t.company}: ${t.poNumber}, receipt ${t.receiptNumber}, Store Out ${t.issueNumber}, ${t.sku}`,
  )
  console.log(`Quantity ${t.oldQty} -> ${r.newQty} on ${t.shelfName}\n`)
  for (const s of r.steps) console.log(`   ${s}`)
  const row = (label: string, a: string, b: string | undefined): void => {
    console.log(
      `   ${label.padEnd(34)} ${a.padStart(14)}${b === undefined ? '' : `  ->  ${b.padStart(14)}`}`,
    )
  }
  console.log('\n   State                                        before               after')
  const after = r.after
  row('Receipt line quantity', r.before.receiptLineQty, after?.receiptLineQty)
  row('Order line received', r.before.poLineReceived, after?.poLineReceived)
  row('Order line ordered (not changed)', r.before.poLineOrdered, after?.poLineOrdered)
  row('Store Out line quantity', r.before.issueLineQty, after?.issueLineQty)
  row('Store Out line cost', r.before.issueLineCost, after?.issueLineCost)
  row('Receipt total (all lines)', r.before.receiptTotal, after?.receiptTotal)
  row('Store Out total (all lines)', r.before.issueTotal, after?.issueTotal)
  row(
    'Live receipt move(s)',
    r.before.liveReceiptMoves.join(', '),
    after?.liveReceiptMoves.join(', '),
  )
  row('Live issue move(s)', r.before.liveIssueMoves.join(', '), after?.liveIssueMoves.join(', '))
  row('On hand at the shelf', r.before.shelfOnHand, after?.shelfOnHand)
  if (r.mode === 'plan')
    console.log(
      '\nDRY RUN (nothing written). Add --rehearse to run it and roll back, or --apply to make the change.',
    )
  else if (r.mode === 'rehearse')
    console.log(
      '\nREHEARSAL: every write ran, the result above was checked, then it was ROLLED BACK and the database re-read as unchanged.',
    )
  else console.log('\nAPPLIED (verified by a second read of the committed data).')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const valueOf = (flag: string): string | undefined => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const need = (flag: string): string => {
    const v = valueOf(flag)
    if (!v) throw new Error(`${flag} is required`)
    return v
  }
  try {
    const actorEmail = valueOf('--actor-email')
    const report = await correctReceivedQuantity({
      mode: args.includes('--apply') ? 'apply' : args.includes('--rehearse') ? 'rehearse' : 'plan',
      company: need('--company'),
      po: need('--po'),
      receipt: need('--receipt'),
      storeOut: need('--store-out'),
      sku: need('--sku'),
      qty: parseFloat(need('--qty')),
      reason: need('--reason'),
      ...(actorEmail ? { actorEmail } : {}),
    })
    printReport(report)
    process.exitCode = 0
  } catch (e) {
    console.error(`\nFAILED: ${(e as Error).message}`)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
  process.exit()
}

// Runs only when started from the command line, never when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
