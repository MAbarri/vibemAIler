const CLOUDFLARE_API_URL = 'https://api.cloudflare.com/client/v4'

export interface CloudflareRecordInput {
  type: string
  name: string
  content: string
  ttl?: number
  priority?: number
  proxied?: boolean
}

export interface CloudflareRecord extends CloudflareRecordInput {
  id: string
}

interface CloudflareEnvelope<T> {
  success: boolean
  errors: { code: number, message: string }[]
  result: T
}

async function cloudflareRequest<T>(token: string, path: string, options: { method?: string, body?: object } = {}): Promise<T> {
  let envelope: CloudflareEnvelope<T>
  try {
    envelope = await $fetch<CloudflareEnvelope<T>>(`${CLOUDFLARE_API_URL}${path}`, {
      method: (options.method || 'GET') as any,
      headers: { Authorization: `Bearer ${token}` },
      body: options.body as Record<string, unknown> | undefined
    })
  } catch (err: any) {
    // ofetch throws on non-2xx with the parsed body still available at err.data
    const data = err?.data as CloudflareEnvelope<T> | undefined
    const messages = data?.errors?.map(e => e.message).join('; ')
    throw new Error(messages || err.message || 'Cloudflare API request failed')
  }

  if (!envelope.success) {
    throw new Error(envelope.errors?.map(e => e.message).join('; ') || 'Cloudflare API request failed')
  }

  return envelope.result
}

export interface CloudflareZone {
  id: string
  name: string
  status: string // pending | active | ...
  name_servers: string[]
}

/** Creates a new zone (adds the domain to Cloudflare). If the zone already
 * exists on this account, Cloudflare returns an error — callers should catch
 * that and fall back to looking the existing zone up instead. */
export async function cloudflareCreateZone(token: string, accountId: string, domain: string): Promise<CloudflareZone> {
  return cloudflareRequest<CloudflareZone>(token, '/zones', {
    method: 'POST',
    body: { name: domain, account: { id: accountId } }
  })
}

export async function cloudflareFindZoneByName(token: string, domain: string): Promise<CloudflareZone | undefined> {
  const zones = await cloudflareRequest<CloudflareZone[]>(token, `/zones?name=${encodeURIComponent(domain)}`)
  return zones[0]
}

export async function cloudflareGetZone(token: string, zoneId: string): Promise<CloudflareZone> {
  return cloudflareRequest<CloudflareZone>(token, `/zones/${zoneId}`)
}

export async function cloudflareListDnsRecords(token: string, zoneId: string): Promise<CloudflareRecord[]> {
  return cloudflareRequest<CloudflareRecord[]>(token, `/zones/${zoneId}/dns_records?per_page=100`)
}

export async function cloudflareCreateDnsRecord(token: string, zoneId: string, record: CloudflareRecordInput): Promise<CloudflareRecord> {
  return cloudflareRequest<CloudflareRecord>(token, `/zones/${zoneId}/dns_records`, {
    method: 'POST',
    body: record
  })
}

export async function cloudflareUpdateDnsRecord(token: string, zoneId: string, recordId: string, record: CloudflareRecordInput): Promise<CloudflareRecord> {
  return cloudflareRequest<CloudflareRecord>(token, `/zones/${zoneId}/dns_records/${recordId}`, {
    method: 'PUT',
    body: record
  })
}

export async function cloudflareDeleteDnsRecord(token: string, zoneId: string, recordId: string): Promise<void> {
  await cloudflareRequest<{ id: string }>(token, `/zones/${zoneId}/dns_records/${recordId}`, { method: 'DELETE' })
}

export interface CloudflareWorkerDomain {
  id: string
  zone_id: string
  zone_name: string
  hostname: string
  service: string
  environment: string
}

/** Binds a hostname to a Worker script as a Cloudflare "Custom Domain" —
 * this both creates the binding and auto-provisions the necessary DNS
 * record on the given zone, so no separate DNS record needs to be created. */
export async function cloudflareCreateWorkerCustomDomain(
  token: string,
  accountId: string,
  input: { hostname: string, zoneId: string, service: string, environment?: string }
): Promise<CloudflareWorkerDomain> {
  return cloudflareRequest<CloudflareWorkerDomain>(token, `/accounts/${accountId}/workers/domains`, {
    method: 'PUT',
    body: {
      hostname: input.hostname,
      zone_id: input.zoneId,
      service: input.service,
      environment: input.environment || 'production'
    }
  })
}

/** Best-effort removal of a Worker Custom Domain binding. Callers should
 * swallow errors from this (mirrors how DNS record deletes are handled). */
export async function cloudflareDeleteWorkerCustomDomain(token: string, accountId: string, domainId: string): Promise<void> {
  await cloudflareRequest<{ id: string }>(token, `/accounts/${accountId}/workers/domains/${domainId}`, { method: 'DELETE' })
}
