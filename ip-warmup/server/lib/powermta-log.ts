/**
 * Parser for PowerMTA's accounting log (CSV, one record per delivery
 * attempt). Field names follow PowerMTA's default accounting config
 * (`type,timeLogged,orig,rcpt,dsnAction,dsnStatus,dsnDiag,dsnMta,srcMta,vmta,jobId,...`).
 *
 * This is deliberately built against the documented format so it can be
 * written/tested before a real PowerMTA instance exists (see
 * IP_WARMUP_PLAN.md section 2 / "what can start immediately"). Once PowerMTA
 * is actually running, re-validate field names against its live `config`
 * (the exact column set depends on the `accounting-fields-*` directives).
 */

import type { BounceType } from '@prisma/client'

export interface AccountingRecord {
  type: string
  timeLogged: string
  orig: string
  rcpt: string
  dsnAction: string
  dsnStatus: string
  dsnDiag: string
  dsnMta: string
  vmta: string
  jobId: string
}

/** PowerMTA `type` codes we care about for warmup health. */
const DELIVERY_TYPES = new Set(['d'])
const BOUNCE_TYPES = new Set(['b', 'e']) // bounce, expired
const DEFERRAL_TYPES = new Set(['t']) // temp-fail
const COMPLAINT_TYPES = new Set(['f']) // feedback-loop (FBL) report

/**
 * Heuristic patterns for recognizing likely spamtrap hits from bounce
 * diagnostic text. Spamtraps don't announce themselves, so this is a
 * starting point to refine once we see real bounce diagnostics in Phase 1 -
 * not a reliable detector on its own. Treat any match as "investigate",
 * which is exactly what the decision engine's pause action does.
 */
const SPAMTRAP_SUSPECT_PATTERNS = [
  /unknown user/i,
  /no such user/i,
  /mailbox (unavailable|not found)/i,
  /user doesn'?t exist/i,
]

export function parseAccountingLine(header: string[], line: string): AccountingRecord {
  const fields = splitCsvLine(line)
  const record: Record<string, string> = {}
  header.forEach((name, i) => {
    record[name] = fields[i] ?? ''
  })
  return record as unknown as AccountingRecord
}

function splitCsvLine(line: string): string[] {
  // Minimal CSV split: PowerMTA accounting fields don't contain embedded
  // commas in practice (diag text is quoted when it does), so handle the
  // quoted case explicitly rather than pulling in a CSV dependency.
  const result: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') {
      inQuotes = !inQuotes
    } else if (char === ',' && !inQuotes) {
      result.push(current)
      current = ''
    } else {
      current += char
    }
  }
  result.push(current)
  return result
}

export function isDelivery(record: AccountingRecord): boolean {
  return DELIVERY_TYPES.has(record.type)
}

export function isComplaint(record: AccountingRecord): boolean {
  return COMPLAINT_TYPES.has(record.type)
}

export function isSpamtrapSuspected(record: AccountingRecord): boolean {
  return SPAMTRAP_SUSPECT_PATTERNS.some((pattern) => pattern.test(record.dsnDiag))
}

/**
 * Classify a bounce/deferral accounting record into the bounce_type enum
 * used by the decision engine (IP_WARMUP_PLAN.md section 8).
 * Returns null for records that aren't bounces/deferrals at all (e.g. a
 * successful delivery or an FBL complaint, which is handled separately).
 */
export function classifyBounceType(record: AccountingRecord): BounceType | null {
  if (DEFERRAL_TYPES.has(record.type)) {
    return 'deferral'
  }
  if (BOUNCE_TYPES.has(record.type)) {
    if (isSpamtrapSuspected(record)) {
      return 'spamtrap_suspected'
    }
    // dsnStatus follows RFC 3463, e.g. "5.1.1" (hard) vs "4.x.x" (soft/temp).
    const enhancedCodeClass = record.dsnStatus?.trim()?.[0]
    if (enhancedCodeClass === '5') return 'hard'
    if (enhancedCodeClass === '4') return 'soft'
    return 'block'
  }
  return null
}
