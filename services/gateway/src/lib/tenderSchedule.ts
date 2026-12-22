// The tender schedule asked for when a project moves from Client Enquiry to Scope Review (playbook #191):
// the site visit day and the day clients' questions are due are REQUIRED (the times are optional). They can be
// typed in the same call that moves the project, or already be on the project (the New RFQ form has them), but at
// least a stored or a given day must exist for each. One function, so the "Start Scope Review" button and the
// team-ready question judge the same rule, and it runs BEFORE anything is written.
import { dayText, parseProjectDay } from './projectBidPricing.js'

export interface TenderScheduleArgs {
  siteVisitDate?: string | null
  siteVisitTime?: string | null
  questionDate?: string | null
  questionTime?: string | null
}

export interface TenderScheduleStored {
  siteVisitDate: unknown
  questionDate: unknown
}

/** `undefined` leaves a column alone, a string sets it (the plan only ever holds real, validated values). */
export interface TenderSchedulePlan {
  site_visit_date: string
  question_date: string
  site_visit_time?: string | null
  question_time?: string | null
}

function parseTime(value: string | null, label: string): string | null {
  if (value === null || value === '') return null
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error(`${label} must be a time (HH:MM)`)
  return value
}

export function planTenderSchedule(
  args: TenderScheduleArgs,
  stored: TenderScheduleStored,
): TenderSchedulePlan {
  const given = (v: string | null | undefined): v is string => typeof v === 'string' && v !== ''
  const visit = given(args.siteVisitDate)
    ? parseProjectDay(args.siteVisitDate, 'The site visit date')
    : dayText(stored.siteVisitDate)
  const question = given(args.questionDate)
    ? parseProjectDay(args.questionDate, 'The question deadline date')
    : dayText(stored.questionDate)
  if (!visit) throw new Error('Set the site visit date before starting scope review')
  if (!question) throw new Error('Set the question deadline date before starting scope review')

  const plan: TenderSchedulePlan = { site_visit_date: visit, question_date: question }
  if (args.siteVisitTime !== undefined)
    plan.site_visit_time = parseTime(args.siteVisitTime, 'The site visit time')
  if (args.questionTime !== undefined)
    plan.question_time = parseTime(args.questionTime, 'The question deadline time')
  return plan
}
