/**
 * Parser for PowerMTA's accounting log (CSV), matched against the ACTUAL
 * field layout configured on the production box (server1,
 * `/etc/pmta/parameters/pmta_accounting.conf`), not PowerMTA's generic
 * documented default - verified by reading a real sample row from the
 * live server. The config splits records across three directories by
 * type rather than one combined file, but all three use the same
 * `record-fields` list, so one header applies to all of them:
 *
 *   type,bounceCat,vmta,jobId,envId,dsnDiag
 *
 * Notably there's no per-record recipient address or dsnStatus/SMTP-code
 * field in this config (that's fine - recipient/IP attribution happens
 * via jobId -> send_events and vmta -> ip_pool instead, see
 * server/lib/pmta-log-ingest.ts). `type` itself already carries the
 * permanent-vs-transient distinction (this box's <acct-file> blocks are
 * split into "Bounces" (type b, permanent) and "Deffered" (type t,
 * transient) - there's no separate 4xx/5xx code to re-derive it from).
 */

import type { BounceType } from '@prisma/client'

export interface AccountingRecord {
  type: string
  bounceCat: string
  vmta: string
  jobId: string
  envId: string
  dsnDiag: string
}

/** PowerMTA `type` codes we care about for warmup health. */
const DELIVERY_TYPES = new Set(['d'])
const BOUNCE_TYPES = new Set(['b', 'e']) // bounce, expired - both permanent per this config's split
const DEFERRAL_TYPES = new Set(['t']) // transient (temp-fail)
const COMPLAINT_TYPES = new Set(['f']) // feedback-loop (FBL) report - not configured on this box
// today (complaints arrive via Microsoft JMRP IMAP polling instead - see
// server/lib/jmrp-poll.ts), kept here for forward compatibility.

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
 * used by the decision engine. Returns null for records that aren't
 * bounces/deferrals at all (e.g. a successful delivery or an FBL
 * complaint, which is handled separately).
 */
export function classifyBounceType(record: AccountingRecord): BounceType | null {
  if (DEFERRAL_TYPES.has(record.type)) {
    return 'deferral'
  }
  if (BOUNCE_TYPES.has(record.type)) {
    if (isSpamtrapSuspected(record)) {
      return 'spamtrap_suspected'
    }
    return 'hard'
  }
  return null
}
