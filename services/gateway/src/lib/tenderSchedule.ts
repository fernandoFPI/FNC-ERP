// The tender schedule asked for when a project moves from Client Enquiry to Scope Review (playbook #191, #202):
// the site visit day, the day clients' questions are due and the two times are all OPTIONAL again (the person may
// Skip them). A day or time that is given is checked and saved in the same call that moves the project; one that is
// left out stays as it was (the New RFQ form can already have set it). One function, so the "Start Scope Review"
// button and the team-ready question judge the same rule, and it runs BEFORE anything is written.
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

/** A key that is absent leaves its column alone, a string sets it (the plan only ever holds real, validated values). */
export interface TenderSchedulePlan {
  site_visit_date?: string
  question_date?: string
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
  const plan: TenderSchedulePlan = {}
  if (visit) plan.site_visit_date = visit
  if (question) plan.question_date = question
  if (args.siteVisitTime !== undefined)
    plan.site_visit_time = parseTime(args.siteVisitTime, 'The site visit time')
  if (args.questionTime !== undefined)
    plan.question_time = parseTime(args.questionTime, 'The question deadline time')
  return plan
}
