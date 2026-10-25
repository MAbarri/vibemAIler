/**
 * Google Postmaster Tools API client. Confirmed against Google's own docs:
 * this API is OAuth-2.0-user-consent-only - no service-account/domain-wide-
 * delegation mode exists, unlike other Workspace APIs. The user who
 * verified the domain at postmaster.google.com must click through the
 * consent screen once (server/api/oauth/google-postmaster/*); after that,
 * the refresh token stored in OAuthToken is enough for unattended polling.
 *
 * Implemented against the long-documented v1 REST shape
 * (domains.trafficStats.get). Google announced a v2 API during 2026 with a
 * different "named metrics" request shape - verify/adjust this against
 * whatever's live once a real OAuth app is registered and connected, the
 * same way server/lib/powermta-log.ts's field layout needed correcting
 * once a real PowerMTA instance existed.
 */
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const SCOPES = [
  'https://www.googleapis.com/auth/postmaster.domain',
  'https://www.googleapis.com/auth/postmaster.traffic.readonly',
]

export function buildGooglePostmasterAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent', // forces a refresh_token even on repeat consent
    state,
  })
  return `${AUTH_ENDPOINT}?${params.toString()}`
}

export interface GoogleTokenResponse {
  accessToken: string
  refreshToken?: string
  expiresInSeconds: number
  scope: string
}

export async function exchangeGoogleAuthCode(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string,
): Promise<GoogleTokenResponse> {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${await res.text()}`)
  const json = await res.json()
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresInSeconds: json.expires_in,
    scope: json.scope,
  }
}

export async function refreshGoogleAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
): Promise<{ accessToken: string; expiresInSeconds: number }> {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    }),
  })
  if (!res.ok) throw new Error(`Google token refresh failed: ${res.status} ${await res.text()}`)
  const json = await res.json()
  return { accessToken: json.access_token, expiresInSeconds: json.expires_in }
}

export interface PostmasterTrafficStats {
  domain: string
  date: string // YYYY-MM-DD
  spamRate: number | null
  domainReputation: string | null
  ipReputation: string | null
  raw: unknown
}

/** `date` as YYYYMMDD, matching the trafficStats resource name. */
export async function fetchPostmasterTrafficStats(
  domain: string,
  date: string,
  accessToken: string,
): Promise<PostmasterTrafficStats> {
  const url = `https://gmailpostmastertools.googleapis.com/v1/domains/${encodeURIComponent(domain)}/trafficStats/${date}`
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!res.ok) throw new Error(`Postmaster Tools API error: ${res.status} ${await res.text()}`)
  const json = await res.json()
  return {
    domain,
    date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
    spamRate: typeof json.userReportedSpamRatio === 'number' ? json.userReportedSpamRatio : null,
    domainReputation: json.domainReputation ?? null,
    ipReputation: Array.isArray(json.ipReputations) ? json.ipReputations.map((r: { reputation?: string }) => r.reputation).join(', ') : null,
    raw: json,
  }
}
