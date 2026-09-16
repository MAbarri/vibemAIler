import { XMLParser } from 'fast-xml-parser'

const NAMECHEAP_API_URL = 'https://api.namecheap.com/xml.response'

export interface NamecheapCredentials {
  apiUser: string
  apiKey: string
  username: string
  clientIp: string
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })

/** Splits "example.com" into { sld: "example", tld: "com" } — Namecheap's API
 * wants these as separate params for several commands. This is a simple
 * last-dot split; it does NOT correctly handle compound TLDs like "co.uk"
 * (it would produce sld="example", tld="co.uk" — actually correct in that
 * case — but something like "example.co.uk" registered domains generally
 * still work with this split since Namecheap treats "co.uk" as the TLD
 * portion; genuinely ambiguous multi-part TLDs are a known limitation). */
function splitDomain(domain: string): { sld: string, tld: string } {
  const trimmed = domain.trim().toLowerCase()
  const firstDot = trimmed.indexOf('.')
  if (firstDot === -1) throw new Error(`"${domain}" doesn't look like a valid domain name`)
  return { sld: trimmed.slice(0, firstDot), tld: trimmed.slice(firstDot + 1) }
}

function textOf(node: unknown): string | undefined {
  if (node == null) return undefined
  if (typeof node === 'string') return node
  if (typeof node === 'object' && '#text' in (node as Record<string, unknown>)) {
    return String((node as Record<string, unknown>)['#text'])
  }
  return undefined
}

async function callNamecheap(creds: NamecheapCredentials, command: string, params: Record<string, string>) {
  const query = new URLSearchParams({
    ApiUser: creds.apiUser,
    ApiKey: creds.apiKey,
    UserName: creds.username,
    ClientIp: creds.clientIp,
    Command: command,
    ...params
  })

  let raw: string
  try {
    raw = await $fetch<string>(`${NAMECHEAP_API_URL}?${query.toString()}`, { responseType: 'text' })
  } catch (err: any) {
    throw new Error(`Could not reach Namecheap API: ${err.message}`)
  }

  const parsed = parser.parse(raw)
  const apiResponse = parsed?.ApiResponse

  if (!apiResponse) {
    throw new Error('Unexpected response from Namecheap API')
  }

  if (apiResponse['@_Status'] !== 'OK') {
    const rawErrors = apiResponse.Errors?.Error
    const errorList = Array.isArray(rawErrors) ? rawErrors : rawErrors ? [rawErrors] : []
    const messages = errorList.map(e => textOf(e) || 'Unknown error').filter(Boolean)
    throw new Error(`Namecheap API error: ${messages.join('; ') || 'request failed'}`)
  }

  return apiResponse.CommandResponse
}

export interface NamecheapDomainInfo {
  status: string
  created?: string
  expires?: string
  isUsingOurDns: boolean
  nameservers: string[]
}

/** Looks up registration + nameserver info for a domain via
 * `namecheap.domains.getInfo`. Throws if the domain isn't in this Namecheap
 * account. */
export async function namecheapGetDomainInfo(creds: NamecheapCredentials, domain: string): Promise<NamecheapDomainInfo> {
  const commandResponse = await callNamecheap(creds, 'namecheap.domains.getInfo', { DomainName: domain })
  const result = commandResponse?.DomainGetInfoResult
  const dnsDetails = result?.DnsDetails
  const nsRaw = dnsDetails?.Nameserver
  const nameservers: string[] = Array.isArray(nsRaw) ? nsRaw : nsRaw ? [nsRaw] : []

  return {
    status: result?.['@_Status'] || 'Unknown',
    created: result?.DomainDetails?.CreatedDate,
    expires: result?.DomainDetails?.ExpiredDate,
    isUsingOurDns: String(dnsDetails?.['@_IsUsingOurDNS']).toLowerCase() === 'true',
    nameservers
  }
}

/** Sets custom nameservers on a domain via `namecheap.domains.dns.setCustom`
 * — this is the actual "point this domain at Cloudflare" step. Returns
 * whether Namecheap confirmed the update. */
export async function namecheapSetCustomNameservers(creds: NamecheapCredentials, domain: string, nameservers: string[]): Promise<boolean> {
  const { sld, tld } = splitDomain(domain)
  const commandResponse = await callNamecheap(creds, 'namecheap.domains.dns.setCustom', {
    SLD: sld,
    TLD: tld,
    Nameservers: nameservers.join(',')
  })
  const result = commandResponse?.DomainDNSSetCustomResult
  return String(result?.['@_Updated']).toLowerCase() === 'true'
}
