/**
 * Live SPF / DKIM / DMARC / PTR checks via Node's built-in DNS resolver.
 * No external dependency needed - IP_WARMUP_PLAN.md section 3/9.
 */
import { resolveTxt, reverse, resolve4 } from 'node:dns/promises'

export type CheckStatus = 'pass' | 'warn' | 'fail'

export interface CheckResult {
  status: CheckStatus
  recordValue: string | null
  detail: string
}

/** Flattens dns.resolveTxt's string[][] (TXT records can be split into chunks) into one string per record. */
function joinTxtRecords(records: string[][]): string[] {
  return records.map((chunks) => chunks.join(''))
}

export async function checkSpf(domain: string): Promise<CheckResult> {
  let records: string[][]
  try {
    records = await resolveTxt(domain)
  } catch (err) {
    return { status: 'fail', recordValue: null, detail: `DNS lookup failed: ${errMessage(err)}` }
  }

  const spfRecords = joinTxtRecords(records).filter((r) => r.toLowerCase().startsWith('v=spf1'))

  if (spfRecords.length === 0) {
    return { status: 'fail', recordValue: null, detail: 'No SPF (v=spf1) TXT record found' }
  }
  if (spfRecords.length > 1) {
    return {
      status: 'fail',
      recordValue: spfRecords.join(' | '),
      detail: 'Multiple SPF records found - this itself breaks SPF, only one is allowed',
    }
  }

  const record = spfRecords[0]
  if (!/[-~?]all\b/.test(record)) {
    return { status: 'warn', recordValue: record, detail: 'SPF record has no "all" mechanism (no defined catch-all)' }
  }
  if (/\+all\b/.test(record)) {
    return { status: 'warn', recordValue: record, detail: 'SPF uses "+all" (pass-all) - this allows anyone to spoof the domain' }
  }

  return { status: 'pass', recordValue: record, detail: 'Valid SPF record found' }
}

export async function checkDmarc(domain: string): Promise<CheckResult> {
  const target = `_dmarc.${domain}`
  let records: string[][]
  try {
    records = await resolveTxt(target)
  } catch (err) {
    return { status: 'fail', recordValue: null, detail: `DNS lookup failed: ${errMessage(err)}` }
  }

  const dmarcRecords = joinTxtRecords(records).filter((r) => r.toLowerCase().startsWith('v=dmarc1'))
  if (dmarcRecords.length === 0) {
    return { status: 'fail', recordValue: null, detail: `No DMARC TXT record found at ${target}` }
  }

  const record = dmarcRecords[0]
  const policyMatch = record.match(/p=(\w+)/i)
  const policy = policyMatch?.[1]?.toLowerCase()

  if (!policy) {
    return { status: 'fail', recordValue: record, detail: 'DMARC record found but missing a p= policy tag' }
  }
  if (policy === 'none') {
    return { status: 'warn', recordValue: record, detail: 'DMARC policy is "none" (monitoring only) - expected for this phase, but not enforcing' }
  }
  return { status: 'pass', recordValue: record, detail: `DMARC policy is "${policy}"` }
}

export async function checkDkim(domain: string, selector: string): Promise<CheckResult> {
  const target = `${selector}._domainkey.${domain}`
  let records: string[][]
  try {
    records = await resolveTxt(target)
  } catch (err) {
    return { status: 'fail', recordValue: null, detail: `DNS lookup failed for selector "${selector}": ${errMessage(err)}` }
  }

  const joined = joinTxtRecords(records)
  const dkimRecord = joined.find((r) => /v=dkim1/i.test(r)) ?? joined[0]

  if (!dkimRecord) {
    return { status: 'fail', recordValue: null, detail: `No DKIM TXT record found at ${target}` }
  }
  if (!/p=/.test(dkimRecord)) {
    return { status: 'fail', recordValue: dkimRecord, detail: 'DKIM record found but missing a public key (p= tag)' }
  }
  if (/p=;?\s*$/.test(dkimRecord) || /p=\s*$/.test(dkimRecord)) {
    return { status: 'fail', recordValue: dkimRecord, detail: 'DKIM public key is empty - selector has been revoked' }
  }

  return { status: 'pass', recordValue: dkimRecord, detail: `Valid DKIM record for selector "${selector}"` }
}

export async function checkPtr(ipAddress: string, expectedHostname: string): Promise<CheckResult> {
  let hostnames: string[]
  try {
    hostnames = await reverse(ipAddress)
  } catch (err) {
    return { status: 'fail', recordValue: null, detail: `Reverse DNS lookup failed: ${errMessage(err)}` }
  }

  if (hostnames.length === 0) {
    return { status: 'fail', recordValue: null, detail: 'No PTR record found for this IP' }
  }

  const normalizedExpected = expectedHostname.toLowerCase().replace(/\.$/, '')
  const matches = hostnames.some((h) => h.toLowerCase().replace(/\.$/, '') === normalizedExpected)

  if (!matches) {
    return {
      status: 'fail',
      recordValue: hostnames.join(', '),
      detail: `PTR resolves to "${hostnames.join(', ')}", expected "${expectedHostname}"`,
    }
  }

  return { status: 'pass', recordValue: hostnames.join(', '), detail: 'PTR matches expected hostname' }
}

function errMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Real-time DNSBL (blacklist) lookups - no external API/account needed,
 * just DNS. A hit on any zone feeds the decision engine's `blacklistHit`
 * signal (server/jobs/ramp-scheduler.ts's computeHealthMetrics) - an
 * immediate-pause condition per IP_WARMUP_PLAN.md section 6, since being
 * newly blacklisted while warming up is a stop-everything signal.
 */
const DNSBL_ZONES = ['zen.spamhaus.org', 'bl.spamcop.net', 'b.barracudacentral.org']

/**
 * Spamhaus reserves the 127.255.255.0/24 range to signal a problem with
 * the query itself, NOT a real listing - most commonly 127.255.255.254
 * ("query via public/open resolver", returned because the DNS resolution
 * ultimately goes out through a public resolver rather than Spamhaus's
 * officially supported private/recursive setup). See their public
 * "return codes" documentation. Confirmed live: zen.spamhaus.org returns
 * exactly 127.255.255.254 for every query made from this app's resolver
 * chain, both in this sandbox and from the production server itself - so
 * treating any non-empty response as a hit would make every single IP
 * this app ever checks register a false Spamhaus "fail" and get
 * auto-paused, regardless of its real reputation. Any response in this
 * /24 means "the zone did not actually evaluate this IP" and is treated
 * as inconclusive (warn), never as a hit.
 */
function isSpamhausErrorSentinel(record: string): boolean {
  return record.startsWith('127.255.255.')
}

function reverseIpv4(ip: string): string {
  return ip.split('.').reverse().join('.')
}

export async function checkDnsbl(ipAddress: string): Promise<CheckResult> {
  const reversed = reverseIpv4(ipAddress)
  const hits: string[] = []
  const inconclusive: string[] = []

  for (const zone of DNSBL_ZONES) {
    try {
      const records = await resolve4(`${reversed}.${zone}`)
      if (records.length === 0) continue
      if (records.every((r) => isSpamhausErrorSentinel(r))) {
        inconclusive.push(zone)
      } else {
        hits.push(zone)
      }
    } catch {
      // ENOTFOUND/NXDOMAIN just means "not listed on this zone" - the
      // expected, common case, not a real error.
    }
  }

  if (hits.length > 0) {
    return { status: 'fail', recordValue: hits.join(', '), detail: `Listed on: ${hits.join(', ')}` }
  }
  if (inconclusive.length > 0) {
    return {
      status: 'warn',
      recordValue: null,
      detail: `Could not be properly checked on: ${inconclusive.join(', ')} (resolver was rejected as public/open) - not treated as a listing`,
    }
  }
  return { status: 'pass', recordValue: null, detail: `Not listed on ${DNSBL_ZONES.length} checked blocklists (${DNSBL_ZONES.join(', ')})` }
}
