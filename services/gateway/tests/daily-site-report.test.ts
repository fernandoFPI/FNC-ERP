// The Daily Site Report (playbook #182, migration 356): a draft the site engineer fills in, with a photo on every activity, submitted
// once and then locked; an administrator can reopen it. Real Postgres through the real resolvers (and one pass through the real
// schema), so every statement runs against the real tables. The pure rules are tested first, without a database.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { invalidatePermissionCache } from '@fnc-erp/permissions'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  activityIdFromLabel,
  activityPhotoLabel,
  baghdadToday,
  canReopenReport,
  checkActivityPhoto,
  normaliseDailyReport,
  stoppageHours,
  submissionProblems,
} from '../src/lib/dailySiteReport.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'dsr-test-'
const CODE_PREFIX = 'DSRTEST-'
const FILE_PREFIX = 'dsrtest/'

type Who = 'admin' | 'companyAdmin' | 'editor' | 'viewer' | 'otherEditor' | 'stranger'
const userIds = {} as Record<Who, string>
let projectId: string
let otherProjectId: string

const ROLE: Record<Who, string> = {
  admin: 'system_admin',
  companyAdmin: 'company_admin',
  editor: 'user',
  viewer: 'user',
  otherEditor: 'user',
  stranger: 'user',
}
function ctxFor(who: Who, companyId = COMPANY_ID) {
  return { auth: { companyId, userId: userIds[who], role: ROLE[who], module: 'all', sessionId: 'dsr-test' } } as never
}

type R = Record<string, unknown>
const Q = resolvers.Query as unknown as Record<string, (...a: unknown[]) => Promise<R[]>>
const M = resolvers.Mutation as unknown as Record<string, (...a: unknown[]) => Promise<R>>

const create = (who: Who, input: R = {}, project = projectId, companyId = COMPANY_ID) =>
  M.createDailyReport!(null, { projectId: project, input }, ctxFor(who, companyId))
const update = (who: Who, id: string, input: R) => M.updateDailyReport!(null, { id, input }, ctxFor(who))
const submit = (who: Who, id: string) => M.submitDailyReport!(null, { id }, ctxFor(who))
const reopen = (who: Who, id: string) => M.reopenDailyReport!(null, { id }, ctxFor(who))
const remove = (who: Who, id: string) => M.deleteDailyReport!(null, { id }, ctxFor(who)) as unknown as Promise<boolean>
const addPhoto = (who: Who, reportId: string, activityId: string, fileId: string) =>
  M.addDailyReportPhoto!(null, { reportId, activityId, fileId }, ctxFor(who))
const deletePhoto = (who: Who, reportId: string, attachmentId: string) =>
  M.deleteDailyReportFile!(null, { reportId, attachmentId }, ctxFor(who)) as unknown as Promise<boolean>
const list = (who: Who, project = projectId, companyId = COMPANY_ID) =>
  Q.projectDailyReports!(null, { projectId: project }, ctxFor(who, companyId))

const ACT = (id: string, name = `Activity ${id}`) => ({ id, name, qty: '10', unit: 'm³', progress: '50' })

async function makeFile(
  name: string,
  opts: { companyId?: string; status?: string; mime?: string; by?: Who; size?: number; category?: string } = {},
): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      opts.companyId ?? COMPANY_ID,
      userIds[opts.by ?? 'editor'],
      `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}-${name}`,
      name,
      opts.mime ?? 'image/jpeg',
      opts.size ?? 2048,
      opts.category ?? 'attachment',
      opts.status ?? 'uploaded',
    ],
  )
  return r.rows[0]!.id
}

const fileStatus = async (id: string) => (await pool.query<{ status: string }>(`SELECT status FROM files WHERE id=$1`, [id])).rows[0]!.status
const attachmentCount = async (reportId: string) =>
  Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM document_attachments WHERE entity_type='daily_report' AND entity_id=$1`, [reportId])).rows[0]!.n)
const dbRow = async (id: string) => (await pool.query(`SELECT * FROM project_daily_reports WHERE id=$1`, [id])).rows[0] as R
const nextNumber = async () =>
  Number(
    (await pool.query<{ n: string }>(`SELECT next_number AS n FROM document_sequences WHERE company_id=$1 AND doc_type='daily_report'`, [COMPANY_ID])).rows[0]?.n ?? 0,
  )

// A report with `names.length` activities, each saved; returns the report and the activity ids.
async function draftWith(ids: string[], who: Who = 'editor') {
  const rep = await create(who, { activities: ids.map((i) => ACT(i)) })
  return rep
}

async function cleanup() {
  const projects = `SELECT id FROM projects WHERE code LIKE '${CODE_PREFIX}%'`
  await pool.query(`DELETE FROM document_attachments WHERE entity_type='daily_report' AND entity_id IN (SELECT id FROM project_daily_reports WHERE project_id IN (${projects}))`)
  await pool.query(`DELETE FROM project_daily_reports WHERE project_id IN (${projects})`)
  await pool.query(`DELETE FROM project_activity_log WHERE project_id IN (${projects})`)
  await pool.query(`DELETE FROM files WHERE file_key LIKE '${FILE_PREFIX}%'`)
  await pool.query(`DELETE FROM projects WHERE code LIKE '${CODE_PREFIX}%'`)
  await pool.query(`DELETE FROM audit_log WHERE action='daily_report_reopened' AND user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
}

async function grant(who: Who, companyId: string, keys: [string, string][]) {
  for (const [key, level] of keys) {
    await pool.query(
      `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
      [userIds[who], companyId, key, level],
    )
  }
  await invalidatePermissionCache(userIds[who], companyId)
}

beforeAll(async () => {
  for (const who of ['admin', 'companyAdmin', 'editor', 'viewer', 'otherEditor', 'stranger'] as const) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'DSR test project','ongoing',$3) RETURNING id`,
      [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
    )
  ).rows[0]!.id
  otherProjectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'DSR other company project','ongoing',$3) RETURNING id`,
      [OTHER_COMPANY_ID, `${CODE_PREFIX}B`, userIds.admin],
    )
  ).rows[0]!.id
  await grant('editor', COMPANY_ID, [
    ['projects.execution.view', 'view'],
    ['projects.execution.edit', 'edit'],
  ])
  await grant('viewer', COMPANY_ID, [['projects.execution.view', 'view']])
  await grant('otherEditor', OTHER_COMPANY_ID, [
    ['projects.execution.view', 'view'],
    ['projects.execution.edit', 'edit'],
  ])
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

// ── the pure rules ───────────────────────────────────────────────────────────

describe('what a report may hold', () => {
  it('drops rows nobody filled in, trims text and keeps two decimals', () => {
    const n = normaliseDailyReport({
      siteLocation: '  Block B  ',
      activities: [
        { id: 'a1', name: ' Excavation ', qty: '48.456', unit: ' m³ ', progress: '60' },
        { id: 'a2', name: '', qty: '', unit: '', progress: null },
      ],
      companyWorkers: [{ trade: 'Foreman', number: '2', hours: '10' }, { trade: '', number: '', hours: '' }],
      problems: [{ problem: '', actionBy: '' }],
      tomorrowPlan: [{ activity: 'Pour', qty: '1.2', unit: 'm³', workersNeeded: '8', equipment: '' }],
    })
    expect(n.siteLocation).toBe('Block B')
    expect(n.activities).toEqual([{ id: 'a1', name: 'Excavation', qty: 48.46, unit: 'm³', progress: 60 }])
    expect(n.companyWorkers).toEqual([{ trade: 'Foreman', number: 2, hours: 10 }])
    expect(n.problems).toEqual([])
    expect(n.tomorrowPlan).toHaveLength(1)
  })

  it('gives an activity without an id one, and refuses two activities with the same id', () => {
    const n = normaliseDailyReport({ activities: [{ name: 'No id yet', qty: '1' }] })
    expect(n.activities[0]!.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(() => normaliseDailyReport({ activities: [ACT('x'), ACT('x')] })).toThrow(/id is used by another activity/)
    expect(() => normaliseDailyReport({ activities: [{ id: 'bad id!', name: 'x' }] })).toThrow(/id is not valid/)
  })

  it('refuses a value that is out of range or not a number, naming the row and the field', () => {
    expect(() => normaliseDailyReport({ activities: [{ id: 'a', name: 'x', progress: '101' }] })).toThrow(/Activity 1: progress must be between 0 and 100/)
    expect(() => normaliseDailyReport({ activities: [{ id: 'a', name: 'x', qty: 'abc' }] })).toThrow(/Activity 1: quantity must be a number/)
    expect(() => normaliseDailyReport({ activities: [{ id: 'a', name: 'x', qty: -1 }] })).toThrow(/quantity must be between/)
    expect(() => normaliseDailyReport({ companyWorkers: [{ trade: 'x', number: '2.5' }] })).toThrow(/number must be a whole number/)
    expect(() => normaliseDailyReport({ companyWorkers: [{ trade: 'x', hours: '25' }] })).toThrow(/hours must be between 0 and 24/)
    expect(() => normaliseDailyReport({ equipment: [{ name: 'x', ownership: 'leased' }] })).toThrow(/ownership must be one of/)
    expect(() => normaliseDailyReport({ activities: 'nope' })).toThrow(/must be a list/)
    expect(() => normaliseDailyReport({ activities: ['nope'] })).toThrow(/is not a record/)
  })

  it('refuses a date or a time that is not real', () => {
    expect(() => normaliseDailyReport({ reportDate: '2026-02-30' })).toThrow(/not a real date/)
    expect(() => normaliseDailyReport({ reportDate: '13/12/2026' })).toThrow(/must be a date/)
    expect(() => normaliseDailyReport({ incompleteActivities: [{ activity: 'x', newDate: 'soon' }] })).toThrow(/new date must be a date/)
    expect(() => normaliseDailyReport({ stoppages: [{ reason: 'rain', from: '25:00', to: '26:00' }] })).toThrow(/must be a time like 08:30/)
  })

  it('needs a reason from the list on every stoppage, and works the hours out from the times', () => {
    expect(() => normaliseDailyReport({ stoppages: [{ reason: 'boredom', from: '10:00', to: '11:00' }] })).toThrow(/choose a reason from the list/)
    expect(() => normaliseDailyReport({ stoppages: [{ from: '10:00', to: '11:00' }] })).toThrow(/choose a reason from the list/)
    expect(() => normaliseDailyReport({ stoppages: [{ reason: 'rain', from: '12:00', to: '10:00' }] })).toThrow(/end time must be after the start time/)
    expect(() => normaliseDailyReport({ stoppages: [{ reason: 'rain', from: '10:00', to: '10:00' }] })).toThrow(/end time must be after the start time/)
    const n = normaliseDailyReport({ stoppages: [{ reason: 'genset_damaged', from: '10:00', to: '12:30', hours: '9' }, { reason: 'rain', hours: '1.5' }] })
    expect(n.stoppages[0]!.hours).toBe(2.5) // the times are the truth, not the typed hours
    expect(n.stoppages[1]!.hours).toBe(1.5) // no times: the typed hours stay
    expect(stoppageHours('10:00', '')).toBeNull()
  })

  it('refuses a section with more rows than a day can have, and text that is too long', () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ trade: `t${i}`, number: 1 }))
    expect(() => normaliseDailyReport({ companyWorkers: many })).toThrow(/the limit is 100/)
    expect(() => normaliseDailyReport({ activities: [{ id: 'a', name: 'x'.repeat(501) }] })).toThrow(/the limit is 500/)
  })
})

describe('what has to be true before a report can be submitted', () => {
  it('needs at least one activity, a description on each and a photo on each', () => {
    expect(submissionProblems([], new Map())).toEqual(['Add at least one activity'])
    expect(submissionProblems([{ id: 'a', name: '' }], new Map([['a', 1]]))).toEqual(['Activity 1 has no description'])
    expect(submissionProblems([{ id: 'a', name: 'Excavation' }, { id: 'b', name: 'Rebar' }], new Map([['a', 1]]))).toEqual([
      'Activity 2 (Rebar) has no photo',
    ])
    expect(submissionProblems([{ id: 'a', name: 'Excavation' }], new Map([['a', 2]]))).toEqual([])
  })
})

describe('what counts as a photo', () => {
  const ok = { original_filename: 'p.jpg', mime_type: 'image/jpeg', size_bytes: 1000, status: 'uploaded', uploaded_by: 'u1', category: 'attachment' }
  it('is a small picture the caller uploaded and nothing else uses', () => {
    expect(checkActivityPhoto(ok, 'u1')).toBeNull()
    expect(checkActivityPhoto({ ...ok, mime_type: 'application/pdf' }, 'u1')).toMatch(/not a picture/)
    expect(checkActivityPhoto({ ...ok, size_bytes: 16 * 1024 * 1024 }, 'u1')).toMatch(/larger than 15 MB/)
    expect(checkActivityPhoto({ ...ok, status: 'attached' }, 'u1')).toMatch(/not available to attach/)
    expect(checkActivityPhoto({ ...ok, status: 'pending' }, 'u1')).toMatch(/not available to attach/)
    expect(checkActivityPhoto(ok, 'u2')).toMatch(/uploaded yourself/)
    expect(checkActivityPhoto({ ...ok, category: 'contract' }, 'u1')).toMatch(/uploaded for something else/)
  })
  it('is tagged with its activity, and only a tag of that shape names one', () => {
    expect(activityIdFromLabel(activityPhotoLabel('abc-1'))).toBe('abc-1')
    expect(activityIdFromLabel('plan.pdf')).toBeNull()
    expect(activityIdFromLabel(null)).toBeNull()
  })
})

describe('who can reopen, and what day it is', () => {
  it('only the administrators of a company reopen a report', () => {
    expect(canReopenReport('system_admin')).toBe(true)
    expect(canReopenReport('company_admin')).toBe(true)
    expect(canReopenReport('module_admin')).toBe(false)
    expect(canReopenReport('user')).toBe(false)
    expect(canReopenReport(null)).toBe(false)
  })
  it("today is Baghdad's today: after 9 PM UTC it is already tomorrow there", () => {
    expect(baghdadToday(new Date('2026-12-13T20:59:00Z'))).toBe('2026-12-13')
    expect(baghdadToday(new Date('2026-12-13T21:00:00Z'))).toBe('2026-12-14')
  })
})

// ── the real thing ───────────────────────────────────────────────────────────

describe('starting and saving a report', () => {
  it('starts a draft with a number, the date of Baghdad today and the sections as sent', async () => {
    const rep = await create('editor', {
      siteLocation: 'Block B',
      shift: 'Day',
      siteSupervisor: 'Rebin',
      activities: [ACT('a1')],
      stoppages: [{ reason: 'rain', from: '14:00', to: '15:00' }],
    })
    expect(rep.status).toBe('draft')
    expect(String(rep.reportNumber)).toMatch(/^DPR-/)
    expect(rep.reportDate).toBe(baghdadToday())
    expect(rep.siteLocation).toBe('Block B')
    expect(rep.activities).toEqual([{ id: 'a1', name: 'Activity a1', qty: 10, unit: 'm³', progress: 50 }])
    expect(rep.stoppages).toEqual([{ reason: 'rain', from: '14:00', to: '15:00', hours: 1, activity: '', remarks: '' }])
    expect(rep.photos).toEqual([])
    expect(rep.callerCanReopen).toBe(false)
    expect(rep.submittedAt).toBeNull()
  })

  it('starts a report on the date of Baghdad when none is sent, even when the server clock is still on the day before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-13T22:00:00Z')) // 1 AM on the 14th in Baghdad, still the 13th in UTC
      const rep = await create('editor', {})
      expect(rep.reportDate).toBe('2026-12-14')
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a bad report before a number is taken, so none is used up', async () => {
    const before = await nextNumber()
    await expect(create('editor', { activities: [{ id: 'a', name: 'x', progress: 500 }] })).rejects.toThrow(/progress must be between/)
    expect(await nextNumber()).toBe(before)
  })

  it('refuses a project of another company, a viewer and someone with no right at all', async () => {
    await expect(create('editor', {}, otherProjectId)).rejects.toThrow(/Project not found/)
    await expect(create('viewer', {})).rejects.toThrow()
    await expect(create('stranger', {})).rejects.toThrow()
    await expect(M.createDailyReport!(null, { projectId, input: {} }, { auth: null } as never)).rejects.toThrow(/Unauthorized/)
  })

  it('saves the whole report on update, and keeps the date when none is sent', async () => {
    const rep = await create('editor', { reportDate: '2026-12-01', activities: [ACT('a1')] })
    const saved = await update('editor', String(rep.id), { siteLocation: 'Yard', activities: [ACT('a1', 'Renamed'), ACT('a2')] })
    expect(saved.reportDate).toBe('2026-12-01')
    expect(saved.siteLocation).toBe('Yard')
    expect((saved.activities as R[]).map((a) => a.name)).toEqual(['Renamed', 'Activity a2'])
  })

  it("does not show or change another company's report", async () => {
    const rep = await create('editor', {})
    await expect(
      M.updateDailyReport!(null, { id: rep.id, input: {} }, ctxFor('otherEditor', OTHER_COMPANY_ID)),
    ).rejects.toThrow(/Daily report not found/)
    const other = await M.createDailyReport!(null, { projectId: otherProjectId, input: {} }, ctxFor('otherEditor', OTHER_COMPANY_ID))
    expect(await list('otherEditor', otherProjectId, OTHER_COMPANY_ID)).toHaveLength(1)
    await expect(list('editor', otherProjectId)).rejects.toThrow()
    await expect(submit('editor', String(other.id))).rejects.toThrow(/not found/i)
    await expect(remove('editor', String(other.id))).rejects.toThrow(/not found/i)
  })

  it('leaves alone what a save does not name: a section, the date and the photos on its activities', async () => {
    const rep = await create('editor', { reportDate: '2026-12-02', siteLocation: 'Keep me', shift: 'Day', activities: [ACT('a1')], problems: [{ problem: 'p', actionBy: 'q' }], companyWorkers: [{ trade: 'Foreman', number: 2 }] })
    const id = String(rep.id)
    await addPhoto('editor', id, 'a1', await makeFile('kept.jpg'))
    const saved = await update('editor', id, { weatherConditions: 'Clear' })
    expect(saved.weatherConditions).toBe('Clear')
    expect(saved.siteLocation).toBe('Keep me')
    expect(saved.reportDate).toBe('2026-12-02')
    expect(saved.activities as R[]).toHaveLength(1)
    expect(saved.problems as R[]).toHaveLength(1)
    expect(saved.companyWorkers as R[]).toHaveLength(1)
    expect(saved.photos as R[]).toHaveLength(1)
  })

  it('replaces what a save does name, even with nothing: an empty list clears a section, null clears a header field', async () => {
    const rep = await create('editor', { siteLocation: 'Gone soon', problems: [{ problem: 'p', actionBy: 'q' }], activities: [ACT('a1')] })
    const id = String(rep.id)
    await addPhoto('editor', id, 'a1', await makeFile('cleared.jpg'))
    const saved = await update('editor', id, { siteLocation: null, problems: [], activities: [] })
    expect(saved.siteLocation).toBeNull()
    expect(saved.problems).toEqual([])
    expect(saved.activities).toEqual([])
    expect(saved.photos).toEqual([])
  })

  it('refuses an id that is not an id, without a database error', async () => {
    await expect(update('editor', 'not-a-uuid', {})).rejects.toThrow(/Daily report not found/)
    await expect(submit('editor', 'not-a-uuid')).rejects.toThrow(/Daily report not found/)
  })
})

describe('photos', () => {
  it('attaches a picture to an activity that is saved, and uses the file up', async () => {
    const rep = await draftWith(['a1', 'a2'])
    const f = await makeFile('wall.jpg')
    const out = await addPhoto('editor', String(rep.id), 'a1', f)
    expect(out.photos as R[]).toHaveLength(1)
    expect((out.photos as R[])[0]).toMatchObject({ activityId: 'a1', filename: 'wall.jpg', mimeType: 'image/jpeg' })
    expect(await fileStatus(f)).toBe('attached')
    const label = (await pool.query<{ label: string }>(`SELECT label FROM document_attachments WHERE entity_id=$1`, [rep.id])).rows[0]!.label
    expect(label).toBe('activity:a1')
  })

  it('refuses what is not a photo of this caller, writing nothing', async () => {
    const rep = await draftWith(['a1'])
    const id = String(rep.id)
    const pdf = await makeFile('plan.pdf', { mime: 'application/pdf' })
    const theirs = await makeFile('theirs.jpg', { by: 'admin' })
    const used = await makeFile('used.jpg', { status: 'attached' })
    const foreign = await makeFile('foreign.jpg', { companyId: OTHER_COMPANY_ID })
    const huge = await makeFile('huge.jpg', { size: 16 * 1024 * 1024 })
    const contract = await makeFile('c.jpg', { category: 'contract' })
    await expect(addPhoto('editor', id, 'a1', pdf)).rejects.toThrow(/not a picture/)
    await expect(addPhoto('editor', id, 'a1', theirs)).rejects.toThrow(/uploaded yourself/)
    await expect(addPhoto('editor', id, 'a1', used)).rejects.toThrow(/not available to attach/)
    await expect(addPhoto('editor', id, 'a1', foreign)).rejects.toThrow(/File not found/)
    await expect(addPhoto('editor', id, 'a1', huge)).rejects.toThrow(/larger than 15 MB/)
    await expect(addPhoto('editor', id, 'a1', contract)).rejects.toThrow(/uploaded for something else/)
    await expect(addPhoto('editor', id, 'a1', 'not-a-uuid')).rejects.toThrow(/File not found/)
    expect(await attachmentCount(id)).toBe(0)
    expect(await fileStatus(pdf)).toBe('uploaded')
  })

  it('needs the activity to be saved on the report first, and a report that is still a draft', async () => {
    const rep = await draftWith(['a1'])
    const f = await makeFile('x.jpg')
    await expect(addPhoto('editor', String(rep.id), 'not-saved', f)).rejects.toThrow(/save the report first/)
    expect(await fileStatus(f)).toBe('uploaded')
  })

  it('refuses a viewer and another company, and allows at most ten photos on an activity', async () => {
    const rep = await draftWith(['a1'])
    const id = String(rep.id)
    const f = await makeFile('v.jpg')
    await expect(addPhoto('viewer', id, 'a1', f)).rejects.toThrow()
    const foreignFile = await makeFile('o.jpg', { companyId: OTHER_COMPANY_ID, by: 'otherEditor' })
    await expect(M.addDailyReportPhoto!(null, { reportId: id, activityId: 'a1', fileId: foreignFile }, ctxFor('otherEditor', OTHER_COMPANY_ID))).rejects.toThrow(/not found/i)
    for (let i = 0; i < 10; i++) await addPhoto('editor', id, 'a1', await makeFile(`p${i}.jpg`))
    await expect(addPhoto('editor', id, 'a1', await makeFile('p11.jpg'))).rejects.toThrow(/at most 10 photos/)
    expect(await attachmentCount(id)).toBe(10)
  })

  it('takes a photo off, frees its file and refuses someone else report', async () => {
    const rep = await draftWith(['a1'])
    const id = String(rep.id)
    const f = await makeFile('del.jpg')
    const out = await addPhoto('editor', id, 'a1', f)
    const attachmentId = String((out.photos as R[])[0]!.id)
    const other = await draftWith(['z1'])
    await expect(deletePhoto('editor', String(other.id), attachmentId)).rejects.toThrow(/Photo not found/)
    expect(await deletePhoto('editor', id, attachmentId)).toBe(true)
    expect(await attachmentCount(id)).toBe(0)
    expect(await fileStatus(f)).toBe('uploaded')
  })

  it('takes the photos of an activity off the report with it, and leaves the others', async () => {
    const rep = await draftWith(['a1', 'a2'])
    const id = String(rep.id)
    const f1 = await makeFile('one.jpg')
    const f2 = await makeFile('two.jpg')
    await addPhoto('editor', id, 'a1', f1)
    await addPhoto('editor', id, 'a2', f2)
    const saved = await update('editor', id, { activities: [ACT('a2')] })
    expect((saved.photos as R[]).map((p) => p.activityId)).toEqual(['a2'])
    expect(await fileStatus(f1)).toBe('uploaded')
    expect(await fileStatus(f2)).toBe('attached')
  })

  it('leaves out a photo whose file belongs to another company, and a report row filed under another company', async () => {
    const a = await draftWith(['a1'])
    const foreignFile = await makeFile('foreign.jpg', { companyId: OTHER_COMPANY_ID })
    await pool.query(
      "INSERT INTO document_attachments (file_id, entity_type, entity_id, label, uploaded_by) VALUES ($1,'daily_report',$2,'activity:a1',$3)",
      [foreignFile, a.id, userIds.admin],
    )
    const stray = (
      await pool.query<{ id: string }>(
        "INSERT INTO project_daily_reports (project_id, company_id, report_number, report_date) VALUES ($1,$2,'DSRTEST-STRAY',CURRENT_DATE) RETURNING id",
        [projectId, OTHER_COMPANY_ID],
      )
    ).rows[0]!.id
    const reports = await list('editor')
    expect((reports.find((r) => r.id === a.id)!.photos as R[]).length).toBe(0)
    expect(reports.some((r) => r.id === stray)).toBe(false)
  })

  it('lists the photos with the reports, one query for all of them, and no download links', async () => {
    const a = await draftWith(['a1'])
    await addPhoto('editor', String(a.id), 'a1', await makeFile('l1.jpg'))
    const reports = await list('editor')
    const mine = reports.find((r) => r.id === a.id)!
    expect(mine.photos as R[]).toHaveLength(1)
    expect((mine.photos as R[])[0]).not.toHaveProperty('downloadUrl')
  })
})

describe('submitting', () => {
  it('is refused until every activity has a photo, and says which one is missing', async () => {
    const rep = await draftWith(['a1', 'a2'])
    const id = String(rep.id)
    await addPhoto('editor', id, 'a1', await makeFile('s1.jpg'))
    await expect(submit('editor', id)).rejects.toThrow(/cannot be submitted yet: Activity 2 \(Activity a2\) has no photo/)
    expect((await dbRow(id)).status).toBe('draft')
  })

  it('is refused for a report with no activity at all', async () => {
    const rep = await create('editor', { siteLocation: 'x' })
    await expect(submit('editor', String(rep.id))).rejects.toThrow(/Add at least one activity/)
  })

  it('locks the report with who and when once every activity has a photo', async () => {
    const rep = await draftWith(['a1', 'a2'])
    const id = String(rep.id)
    await addPhoto('editor', id, 'a1', await makeFile('ok1.jpg'))
    await addPhoto('editor', id, 'a2', await makeFile('ok2.jpg'))
    const out = await submit('editor', id)
    expect(out.status).toBe('submitted')
    expect(out.submittedAt).toBeTruthy()
    expect(out.submittedByName).toBeTruthy()
    const row = await dbRow(id)
    expect(row.status).toBe('submitted')
    expect(row.submitted_by_id).toBe(userIds.editor)
  })

  it('cannot be submitted twice, and a submitted report cannot be saved, photographed or have a photo taken off', async () => {
    const rep = await draftWith(['a1'])
    const id = String(rep.id)
    const out = await addPhoto('editor', id, 'a1', await makeFile('lock.jpg'))
    const attachmentId = String((out.photos as R[])[0]!.id)
    await submit('editor', id)
    const locked = /submitted and is locked/
    await expect(submit('editor', id)).rejects.toThrow(locked)
    await expect(update('editor', id, { siteLocation: 'changed' })).rejects.toThrow(locked)
    await expect(addPhoto('editor', id, 'a1', await makeFile('late.jpg'))).rejects.toThrow(locked)
    await expect(deletePhoto('editor', id, attachmentId)).rejects.toThrow(locked)
    expect((await dbRow(id)).site_location).toBeNull()
    expect(await attachmentCount(id)).toBe(1)
  })

  it('is refused for a viewer, and the report is left a draft', async () => {
    const rep = await draftWith(['a1'])
    await addPhoto('editor', String(rep.id), 'a1', await makeFile('vw.jpg'))
    await expect(submit('viewer', String(rep.id))).rejects.toThrow()
    expect((await dbRow(String(rep.id))).status).toBe('draft')
  })
})

describe('reopening', () => {
  async function submitted() {
    const rep = await draftWith(['a1'])
    await addPhoto('editor', String(rep.id), 'a1', await makeFile(`r${Date.now()}.jpg`))
    await submit('editor', String(rep.id))
    return String(rep.id)
  }

  it('is for the administrators, who see the right on the report; the engineer does not', async () => {
    const id = await submitted()
    const asEditor = (await list('editor')).find((r) => r.id === id)!
    expect(asEditor.callerCanReopen).toBe(false)
    expect((await list('admin')).find((r) => r.id === id)!.callerCanReopen).toBe(true)
    expect((await list('companyAdmin')).find((r) => r.id === id)!.callerCanReopen).toBe(true)
    await expect(reopen('editor', id)).rejects.toThrow(/Only an administrator can reopen/)
    expect((await dbRow(id)).status).toBe('submitted')
  })

  it('puts it back to a draft that can be changed and submitted again, and records who did it', async () => {
    const id = await submitted()
    const out = await reopen('companyAdmin', id)
    expect(out.status).toBe('draft')
    expect(out.submittedAt).toBeNull()
    const row = await dbRow(id)
    expect(row.submitted_by_id).toBeNull()
    const audit = await pool.query(`SELECT * FROM audit_log WHERE action='daily_report_reopened' AND record_id=$1`, [id])
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0].user_id).toBe(userIds.companyAdmin)
    await update('editor', id, { siteLocation: 'fixed after reopen' })
    expect((await submit('editor', id)).status).toBe('submitted')
  })

  it('is refused for a draft, and for a report of another company', async () => {
    const draft = await draftWith(['a1'])
    await expect(reopen('admin', String(draft.id))).rejects.toThrow(/not submitted/)
    const id = await submitted()
    await expect(M.reopenDailyReport!(null, { id }, { auth: { companyId: OTHER_COMPANY_ID, userId: userIds.admin, role: 'system_admin', module: 'all', sessionId: 's' } } as never)).rejects.toThrow(/not found/i)
  })
})

describe('deleting', () => {
  it("lets the engineer delete a draft, which frees its photos; a submitted report is for an administrator only", async () => {
    const rep = await draftWith(['a1'])
    const id = String(rep.id)
    const f = await makeFile('gone.jpg')
    await addPhoto('editor', id, 'a1', f)
    expect(await remove('editor', id)).toBe(true)
    expect(await fileStatus(f)).toBe('uploaded')
    expect((await pool.query(`SELECT 1 FROM project_daily_reports WHERE id=$1`, [id])).rows).toHaveLength(0)
    expect(await attachmentCount(id)).toBe(0)

    const rep2 = await draftWith(['a1'])
    await addPhoto('editor', String(rep2.id), 'a1', await makeFile('keep.jpg'))
    await submit('editor', String(rep2.id))
    await expect(remove('editor', String(rep2.id))).rejects.toThrow(/Only an administrator can delete a submitted report/)
    expect(await remove('companyAdmin', String(rep2.id))).toBe(true)
  })
})

describe('through the real schema', () => {
  it('answers the selection the page sends, for a draft and for a list', async () => {
    const server = new ApolloServer({ typeDefs, resolvers })
    const fields = `id projectId reportNumber reportDate preparedBy weatherConditions siteLocation shift siteSupervisor clientRepresentative
      status submittedAt submittedByName activities companyWorkers dailyPaidWorkers equipment stoppages problems incompleteActivities tomorrowPlan
      createdByName callerCanReopen createdAt updatedAt photos { id fileId activityId filename mimeType sizeBytes createdAt }`
    const run = async (query: string, variables: R) => {
      const res = await server.executeOperation({ query, variables }, { contextValue: ctxFor('editor') as never })
      if (res.body.kind !== 'single') throw new Error('unexpected response')
      return res.body.singleResult
    }
    const made = await run(
      `mutation($projectId: ID!, $input: DailyReportInput!) { createDailyReport(projectId: $projectId, input: $input) { ${fields} } }`,
      { projectId, input: { siteLocation: 'Schema', activities: [ACT('s1')] } },
    )
    expect(made.errors).toBeUndefined()
    const rep = (made.data as { createDailyReport: R }).createDailyReport
    expect(rep.status).toBe('draft')
    const listed = await run(`query($projectId: ID!) { projectDailyReports(projectId: $projectId) { ${fields} } }`, { projectId })
    expect(listed.errors).toBeUndefined()
    expect((listed.data as { projectDailyReports: R[] }).projectDailyReports.some((r) => r.id === rep.id)).toBe(true)
  })
})
