import { query, withSystemTransaction, firstRowOrThrow, SYSTEM_USER_ID } from '@fnc-erp/db'
import { createServiceLogger } from '@fnc-erp/logger'

const log = createServiceLogger('asset-depreciation')

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Runs on the 1st of each month — drafts prior month's depreciation entries for all companies (a human must post each one) */
export async function runMonthlyDepreciation(): Promise<void> {
  const now = new Date()
  now.setMonth(now.getMonth() - 1)
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  log.info({ period }, 'Starting monthly depreciation run')

  // Get all companies with pending depreciation for this period
  const companies = await query(
    `SELECT DISTINCT fa.company_id
     FROM asset_depreciation_schedule ads
     JOIN fixed_assets fa ON fa.id = ads.asset_id
     WHERE ads.period = $1 AND ads.status = 'pending' AND fa.status = 'active'`,
    [period],
  )

  if (!companies.rows.length) {
    log.info({ period }, 'No pending depreciation lines found')
    return
  }

  // A scheduled run has nobody behind it: the entries are created by the built-in System user (playbook #200).
  const createdBy = SYSTEM_USER_ID

  let totalDrafted = 0

  for (const row of companies.rows) {
    const companyId = row['company_id'] as string
    try {
      await withSystemTransaction(async (client) => {
        const lines = await client.query(
          `SELECT ads.*, fa.name AS asset_name, fa.asset_number, fa.purchase_cost,
                fa.salvage_value, fa.accumulated_depreciation AS current_accum,
                fa.dep_expense_account_id, fa.accum_dep_account_id
         FROM asset_depreciation_schedule ads
         JOIN fixed_assets fa ON fa.id = ads.asset_id
         WHERE fa.company_id = $1 AND ads.period = $2
           AND ads.status = 'pending' AND fa.status = 'active'
         FOR UPDATE OF ads`,
          [companyId, period],
        )

        for (const line of lines.rows) {
          const depAmount = Number(line['depreciation_amount'])
          const depExpAcct = line['dep_expense_account_id'] as string | null
          const accumDepAcct = line['accum_dep_account_id'] as string | null

          let journalEntryId: string | null = null

          if (depExpAcct && accumDepAcct) {
            const jeRes = await client.query(
              `INSERT INTO journal_entries (company_id, reference, description, entry_date, source_type, status, created_by)
             VALUES ($1,$2,$3,$4,'depreciation','draft',$5) RETURNING id`,
              [
                companyId,
                `DEP-${line['asset_number'] as string}-${period}`,
                `Auto-depreciation: ${line['asset_name'] as string} — ${period}`,
                `${period}-01`,
                createdBy,
              ],
            )
            journalEntryId = firstRowOrThrow(jeRes)['id'] as string

            await client.query(
              `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, amount_company_currency) VALUES ($1,$2,$3,$4,0,$4)`,
              [
                journalEntryId,
                depExpAcct,
                `Depreciation: ${line['asset_name'] as string}`,
                depAmount,
              ],
            )
            await client.query(
              `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, amount_company_currency) VALUES ($1,$2,$3,0,$4,$4)`,
              [
                journalEntryId,
                accumDepAcct,
                `Accumulated Dep: ${line['asset_name'] as string}`,
                depAmount,
              ],
            )
          }

          // The journal entry is created as a draft now — status mirrors that,
          // not 'posted', until someone explicitly posts it (postJournalEntry
          // then flips this row to 'posted' via its source_type='depreciation'
          // branch). posted_at stays unset until that actually happens.
          await client.query(
            `UPDATE asset_depreciation_schedule SET status='draft', journal_entry_id=$1 WHERE id=$2`,
            [journalEntryId, line['id']],
          )

          const newAccum = round2(Number(line['current_accum']) + depAmount)
          const newBook = round2(Number(line['purchase_cost']) - newAccum)
          const newStatus =
            newBook <= Number(line['salvage_value']) ? 'fully_depreciated' : 'active'

          await client.query(
            `UPDATE fixed_assets SET accumulated_depreciation=$1, book_value=$2, status=$3, updated_at=NOW() WHERE id=$4`,
            [newAccum, Math.max(newBook, 0), newStatus, line['asset_id']],
          )

          totalDrafted++
        }
        log.info(
          { companyId, period, count: lines.rows.length },
          'Depreciation drafted for company',
        )
      })
    } catch (err) {
      log.error({ err, companyId, period }, 'Failed to draft depreciation for company')
    }
  }

  log.info({ period, totalDrafted }, 'Monthly depreciation run complete')
}
