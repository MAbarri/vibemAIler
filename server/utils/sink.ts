// Thin client for a self-hosted Sink (link shortener) deployment's REST API.
// Sink link records are NOT domain-scoped (no domain column at all) — the
// same slug resolves under ANY Cloudflare custom domain routed to that one
// Worker. Its `POST /api/link/create` response's `shortLink` field is built
// from whatever hostname the request came in on (`getRequestHost()` on
// Sink's side), so "which domain to use for this campaign's link" is simply
// a matter of which hostname we call the API through — nothing needs to be
// configured on Sink's side at all.

export interface SinkLinkInput {
  url: string
  slug?: string
  cloaking?: boolean
  comment?: string
  tags?: string[]
}

export interface SinkLinkResult {
  slug: string
  shortLink: string
}

function apiUrl(domain: string, path: string): string {
  return `https://${domain}${path}`
}

async function sinkRequest<T>(domain: string, token: string, path: string, options: { method?: 'GET' | 'POST' | 'PUT', body?: object } = {}): Promise<T> {
  try {
    const res = await $fetch(apiUrl(domain, path), {
      method: (options.method || 'GET') as any,
      headers: { Authorization: `Bearer ${token}` },
      body: options.body as Record<string, unknown> | undefined
    })
    return res as T
  } catch (err: any) {
    const message = err?.data?.statusMessage || err?.data?.message || err?.message || 'request failed'
    throw new Error(`Sink API error (${domain}): ${message}`, { cause: err })
  }
}

interface SinkCreateOrEditResponse {
  link: { slug: string }
  shortLink: string
}

/**
 * Creates a new Sink short link, or — if `input.slug` is already known (e.g.
 * regenerating a campaign's offer link) — repoints that existing link's
 * destination in place via `PUT /api/link/edit`, so the short URL already
 * embedded in a campaign's content keeps working unchanged.
 *
 * Note: Sink's own `POST /api/link/upsert` is NOT a real upsert (it silently
 * ignores the new payload if the slug already exists), so `edit` is used
 * instead whenever a slug is already known.
 */
export async function createOrUpdateSinkLink(domain: string, token: string, input: SinkLinkInput): Promise<SinkLinkResult> {
  const body = {
    url: input.url,
    ...(input.slug ? { slug: input.slug } : {}),
    cloaking: input.cloaking ?? true,
    ...(input.comment ? { comment: input.comment } : {}),
    ...(input.tags ? { tags: input.tags } : {})
  }

  const res = input.slug
    ? await sinkRequest<SinkCreateOrEditResponse>(domain, token, '/api/link/edit', { method: 'PUT', body })
    : await sinkRequest<SinkCreateOrEditResponse>(domain, token, '/api/link/create', { method: 'POST', body })

  return { slug: res.link.slug, shortLink: res.shortLink }
}

/** Best-effort deletion — used for cleanup when a campaign referencing this
 * link is deleted. Callers should swallow errors rather than block the
 * campaign delete on Sink being unreachable. */
export async function deleteSinkLink(domain: string, token: string, slug: string): Promise<void> {
  await sinkRequest(domain, token, '/api/link/delete', { method: 'POST', body: { slug } })
}

export interface SinkVerifyResult {
  name: string
  url: string
}

/** GET /api/verify — the cheapest authenticated call, used for the
 * Settings page's "Test connection" button. */
export async function verifySinkToken(domain: string, token: string): Promise<SinkVerifyResult> {
  return sinkRequest<SinkVerifyResult>(domain, token, '/api/verify')
}

export interface SinkLogEvent {
  slug: string
  // Raw querystring the hit arrived with (blob17 in the underlying
  // Analytics Engine row — see the Sink fork's server/utils/access-log.ts).
  // This is where our own `?t=<EmailSend.token>` lives, the same value the
  // `link.clicked` webhook forwards in its payload — see
  // server/utils/trackingSync.ts for how it's used to replay hits the
  // webhook never managed to deliver.
  query: string
  // Unix seconds.
  timestamp: number
}

/** GET /api/logs/events — raw (non-aggregated) access-log rows for one
 * slug, newest first, within [startAt, endAt] (unix seconds, inclusive).
 * Capped server-side at the Sink deployment's `listQueryLimit` (500 by
 * default) per call — see trackingSync.ts's fetchAllSinkEvents for how a
 * wider window is paginated across multiple calls. */
export async function listSinkEvents(domain: string, token: string, params: { slug: string, startAt: number, endAt: number, limit?: number }): Promise<SinkLogEvent[]> {
  const query = new URLSearchParams({
    slug: params.slug,
    startAt: String(params.startAt),
    endAt: String(params.endAt),
    limit: String(params.limit ?? 500)
  })
  return sinkRequest<SinkLogEvent[]>(domain, token, `/api/logs/events?${query.toString()}`)
}
