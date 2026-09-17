import { Resolver, resolveNs as resolveNsDefault } from 'node:dns/promises'
import * as dnsPromises from 'node:dns/promises'

export interface ScannedRecord {
  type: string
  name: string // '@' for the root, otherwise relative (e.g. 'www', '_dmarc', 'google._domainkey')
  content: string
  ttl?: number
  priority?: number
}

// Common subdomains worth probing — there's no "list everything" DNS
// operation available to us (that requires a zone transfer/AXFR, which
// registrar-provided DNS almost always disables), so this is inherently a
// best-effort guess-and-check against conventional hostnames, not a
// guaranteed-complete inventory of every record the domain actually has.
const COMMON_SUBDOMAINS = ['www', 'mail', 'ftp', 'webmail', 'autodiscover', 'autoconfig', 'imap', 'smtp', 'pop']

// Common DKIM selector names used by popular ESPs/providers — same
// best-effort caveat as above; a custom/unusual selector won't be found.
const COMMON_DKIM_SELECTORS = ['google', 'default', 'selector1', 'selector2', 'k1', 's1', 'mail']

const QUERY_TIMEOUT_MS = 5000

/** Resolves the domain's *current* authoritative nameservers to IPs, so the
 * scan reads directly from the source of truth rather than a possibly-stale
 * public resolver cache. Returns undefined (caller falls back to the system
 * default resolver — still useful, just less guaranteed to reflect the very
 * latest state) if the NS or their IPs can't be resolved for any reason. */
async function buildAuthoritativeResolver(domain: string): Promise<Resolver | undefined> {
  try {
    const nsHosts = await resolveNsDefault(domain)
    const ips: string[] = []
    for (const host of nsHosts) {
      try {
        ips.push(...await dnsPromises.resolve4(host))
      } catch {
        // Some nameservers may only have AAAA records — not worth chasing
        // further for this best-effort scan, just skip that one.
      }
    }
    if (ips.length === 0) return undefined
    const resolver = new Resolver({ timeout: QUERY_TIMEOUT_MS })
    resolver.setServers(ips)
    return resolver
  } catch {
    return undefined
  }
}

async function tryQuery<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch {
    // ENOTFOUND/ENODATA (no such record) is the expected, normal outcome
    // for most candidates — not a real error worth surfacing.
    return undefined
  }
}

/** Best-effort scan of a domain's current DNS, querying its own
 * authoritative nameservers directly. Used to pre-populate draft DNS
 * records before moving a domain to Cloudflare, so there's something to
 * publish to the new zone before nameservers ever switch. */
export async function scanDomainDns(domain: string): Promise<ScannedRecord[]> {
  const resolver = await buildAuthoritativeResolver(domain)

  const q4 = (host: string) => tryQuery(() => resolver ? resolver.resolve4(host) : dnsPromises.resolve4(host))
  const q6 = (host: string) => tryQuery(() => resolver ? resolver.resolve6(host) : dnsPromises.resolve6(host))
  const qCname = (host: string) => tryQuery(() => resolver ? resolver.resolveCname(host) : dnsPromises.resolveCname(host))
  const qMx = (host: string) => tryQuery(() => resolver ? resolver.resolveMx(host) : dnsPromises.resolveMx(host))
  const qTxt = (host: string) => tryQuery(() => resolver ? resolver.resolveTxt(host) : dnsPromises.resolveTxt(host))
  const qCaa = (host: string) => tryQuery(() => resolver ? resolver.resolveCaa(host) : dnsPromises.resolveCaa(host))

  const records: ScannedRecord[] = []

  const addTxt = (name: string, values: string[][] | undefined) => {
    if (!values) return
    for (const chunks of values) {
      records.push({ type: 'TXT', name, content: chunks.join('') })
    }
  }

  // --- Root ---
  const [rootA, rootAaaa, rootMx, rootTxt, rootCaa] = await Promise.all([
    q4(domain), q6(domain), qMx(domain), qTxt(domain), qCaa(domain)
  ])
  for (const ip of rootA ?? []) records.push({ type: 'A', name: '@', content: ip })
  for (const ip of rootAaaa ?? []) records.push({ type: 'AAAA', name: '@', content: ip })
  for (const mx of rootMx ?? []) records.push({ type: 'MX', name: '@', content: mx.exchange, priority: mx.priority })
  addTxt('@', rootTxt)
  for (const caa of rootCaa ?? []) {
    records.push({ type: 'CAA', name: '@', content: `${caa.critical ? 128 : 0} ${caa.issue ? 'issue' : 'iodef'} "${caa.issue ?? caa.iodef ?? ''}"` })
  }

  // --- Common subdomains (A + CNAME) ---
  for (const sub of COMMON_SUBDOMAINS) {
    const host = `${sub}.${domain}`
    const [a, cname] = await Promise.all([q4(host), qCname(host)])
    for (const ip of a ?? []) records.push({ type: 'A', name: sub, content: ip })
    for (const target of cname ?? []) records.push({ type: 'CNAME', name: sub, content: target })
  }

  // --- DMARC ---
  addTxt('_dmarc', await qTxt(`_dmarc.${domain}`))

  // --- Common DKIM selectors ---
  for (const selector of COMMON_DKIM_SELECTORS) {
    const name = `${selector}._domainkey`
    addTxt(name, await qTxt(`${name}.${domain}`))
  }

  return records
}
