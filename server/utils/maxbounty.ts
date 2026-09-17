const MAXBOUNTY_API_URL = 'https://api.maxbounty.com/affiliates/api'

export interface MaxBountyCredentials {
  email: string
  password: string
}

export type OfferListName
  = | 'new'
    | 'popular'
    | 'suggested'
    | 'top'
    | 'trending'
    | 'recentlyViewed'
    | 'recentlyApproved'
    | 'bookmarked'
    | 'amPicks'

// --- Token cache -----------------------------------------------------------
// MaxBounty tokens expire every 2 hours. Cached in-memory per process (same
// pattern as the nodemailer transporter cache in mailer.ts) — on a restart
// the next call just re-authenticates using the stored email/password.
// Refreshed a little early (5 min buffer) to avoid racing the real expiry.
// A single in-flight promise is shared so concurrent requests that arrive
// while the token is missing/expired don't each fire their own login call.
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000

let cachedToken: { token: string, expiresAt: number } | undefined
let inFlightAuth: Promise<string> | undefined

interface AuthResponse {
  'success': boolean
  'mb-api-token': string
}

async function authenticate(creds: MaxBountyCredentials): Promise<string> {
  let res: AuthResponse
  try {
    res = await $fetch<AuthResponse>(`${MAXBOUNTY_API_URL}/authentication`, {
      method: 'POST',
      body: { email: creds.email, password: creds.password }
    })
  } catch (err: any) {
    const message = err?.data?.message || err?.message || 'request failed'
    throw new Error(`MaxBounty authentication failed: ${message}`, { cause: err })
  }

  if (!res?.success || !res['mb-api-token']) {
    throw new Error('MaxBounty authentication failed: no token returned')
  }

  cachedToken = { token: res['mb-api-token'], expiresAt: Date.now() + TOKEN_TTL_MS - TOKEN_REFRESH_BUFFER_MS }
  return cachedToken.token
}

async function getValidToken(creds: MaxBountyCredentials, forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token
  }
  if (!inFlightAuth) {
    inFlightAuth = authenticate(creds).finally(() => {
      inFlightAuth = undefined
    })
  }
  return inFlightAuth
}

interface MaxBountyEnvelope {
  success: boolean
  message?: string
  [key: string]: unknown
}

async function maxbountyRequest<T extends MaxBountyEnvelope>(
  creds: MaxBountyCredentials,
  path: string,
  options: { method?: 'GET' | 'POST', query?: Record<string, string | number | undefined>, body?: object } = {}
): Promise<T> {
  const call = async (token: string): Promise<T> => {
    const res = await $fetch(`${MAXBOUNTY_API_URL}${path}`, {
      method: (options.method || 'GET') as any,
      headers: { 'x-access-token': token },
      query: options.query,
      body: options.body as Record<string, unknown> | undefined
    })
    return res as T
  }

  let token = await getValidToken(creds)
  try {
    const result = await call(token)
    if (!result?.success) throw new Error(result?.message || 'MaxBounty API request failed')
    return result
  } catch (err: any) {
    // A 401 most likely means our cached token expired early/was revoked —
    // re-authenticate once and retry before giving up.
    if (err?.response?.status === 401 || err?.statusCode === 401) {
      token = await getValidToken(creds, true)
      const result = await call(token)
      if (!result?.success) throw new Error(result?.message || 'MaxBounty API request failed', { cause: err })
      return result
    }
    const message = err?.data?.message || err?.message || 'request failed'
    throw new Error(`MaxBounty API error: ${message}`, { cause: err })
  }
}

export interface MaxBountyAffiliateInfo {
  publisher_id: number
  affiliate_personal_information?: { name?: string, company?: string, email?: string }
}

/** Used by the Settings page's "Test connection" button — authenticates (or
 * reuses the cached token) and fetches /affiliate, which is otherwise
 * pointless data on its own but is the cheapest authenticated call to prove
 * the credentials actually work. */
export async function getAffiliateInfo(creds: MaxBountyCredentials): Promise<MaxBountyAffiliateInfo> {
  return maxbountyRequest<MaxBountyEnvelope & MaxBountyAffiliateInfo>(creds, '/affiliate') as Promise<MaxBountyAffiliateInfo>
}

// --- Offers / campaigns -----------------------------------------------------

export interface MaxBountyCampaignSummary {
  campaign_id: number
  name: string
  default_rate: number
  status: string
  rate_type: string
  thumbnail: string
  highlight: string
}

export async function listCampaigns(
  creds: MaxBountyCredentials,
  list: OfferListName,
  page?: number,
  limit?: number
): Promise<MaxBountyCampaignSummary[]> {
  const res = await maxbountyRequest<MaxBountyEnvelope & { campaigns: MaxBountyCampaignSummary[] }>(
    creds,
    `/campaigns/${list}`,
    { query: { page, limit } }
  )
  return res.campaigns || []
}

export interface MaxBountyExpiredCampaign {
  campaign_id: number
  name: string
  status_date: string
}

export async function listExpiredCampaigns(creds: MaxBountyCredentials): Promise<MaxBountyExpiredCampaign[]> {
  const res = await maxbountyRequest<MaxBountyEnvelope & { expired_campaigns: MaxBountyExpiredCampaign[] }>(
    creds,
    '/campaigns/expired'
  )
  return res.expired_campaigns || []
}

export interface MaxBountyCampaignDetails {
  campaign_id: number
  details: {
    name: string
    description: string
    keywords: string
    tracking_type: string
    epc: number
    geo_filtering: string
    os_filtering: string
    desktop_traffic: string
    mobile_traffic: string
    status: string
    affiliate_campaign_status: string
    landing_page_sample: string
    daily_cap: string
    expiry_date: string
    thumbnail: string
  }
  allowed_countries: string[]
  allowed_traffic_types: Record<string, string>
  commission: {
    name: string
    rate: number
    rate_type: string
    default_rate: string
    description: string
    status: string
    conversion_type: string
  }
  dayparting?: unknown
}

export async function getCampaignDetails(creds: MaxBountyCredentials, campaignId: number): Promise<MaxBountyCampaignDetails> {
  return maxbountyRequest<MaxBountyEnvelope & MaxBountyCampaignDetails>(creds, `/campaign/${campaignId}`) as Promise<MaxBountyCampaignDetails>
}

export async function addBookmark(creds: MaxBountyCredentials, campaignId: number): Promise<void> {
  await maxbountyRequest(creds, `/campaign/${campaignId}/addBookmark`, { method: 'POST' })
}

export async function removeBookmark(creds: MaxBountyCredentials, campaignId: number): Promise<void> {
  await maxbountyRequest(creds, `/campaign/${campaignId}/removeBookmark`, { method: 'POST' })
}

export interface TrackingLinkOptions {
  creativeId?: number
  sub1?: string
  sub2?: string
  sub3?: string
  sub4?: string
  sub5?: string
}

export async function getTrackingLink(creds: MaxBountyCredentials, campaignId: number, options: TrackingLinkOptions = {}): Promise<string> {
  const res = await maxbountyRequest<MaxBountyEnvelope & { 'tracking-link': string }>(creds, '/trackinglink', {
    method: 'POST',
    body: {
      campaign_id: campaignId,
      ...(options.creativeId ? { creative_id: options.creativeId } : {}),
      ...(options.sub1 ? { sub1: options.sub1 } : {}),
      ...(options.sub2 ? { sub2: options.sub2 } : {}),
      ...(options.sub3 ? { sub3: options.sub3 } : {}),
      ...(options.sub4 ? { sub4: options.sub4 } : {}),
      ...(options.sub5 ? { sub5: options.sub5 } : {})
    }
  })
  return res['tracking-link']
}

// --- Reports -----------------------------------------------------------

export interface DateRange {
  startDate?: string
  endDate?: string
}

export async function getEarningsReport(creds: MaxBountyCredentials, range: DateRange = {}) {
  const res = await maxbountyRequest(creds, '/reports/earnings', { query: { ...range } })
  return res
}

export async function getConversionsReport(creds: MaxBountyCredentials, opts: DateRange & { oid?: number, cid?: number, lpid?: number, subid?: string, page?: number } = {}) {
  const res = await maxbountyRequest(creds, '/reports/conversions', { query: { ...opts } })
  return res
}

export async function getClicksReport(creds: MaxBountyCredentials, opts: DateRange & { oid?: number, lpid?: number, cid?: number, subid?: string } = {}) {
  const res = await maxbountyRequest(creds, '/reports/clicks', { query: { ...opts } })
  return res
}

export async function getSubidReport(creds: MaxBountyCredentials, opts: DateRange & { oid?: number } = {}) {
  const res = await maxbountyRequest(creds, '/reports/subid', { query: { ...opts } })
  return res
}

export async function getLandingPagesReport(creds: MaxBountyCredentials, opts: DateRange & { oid?: number } = {}) {
  const res = await maxbountyRequest(creds, '/reports/landingPages', { query: { ...opts } })
  return res
}

export async function getReversalsReport(creds: MaxBountyCredentials, opts: DateRange & { page?: number } = {}) {
  const res = await maxbountyRequest(creds, '/reports/reversals', { query: { ...opts } })
  return res
}

export async function getReferralsReport(creds: MaxBountyCredentials) {
  const res = await maxbountyRequest(creds, '/reports/referrals')
  return res
}

export async function getAccountBalance(creds: MaxBountyCredentials, year: number) {
  const res = await maxbountyRequest(creds, `/accountBalance/${year}`)
  return res
}
