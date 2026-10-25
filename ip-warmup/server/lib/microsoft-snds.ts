/**
 * Microsoft SNDS client. The OAuth flow (Microsoft identity platform,
 * authorization-code grant) is the stable, well-documented part. The
 * actual data-fetching endpoint is NOT - Microsoft migrated SNDS off its
 * old static-URL/basic-auth model to a REST API under active change, and
 * public documentation of its exact response shape is thin/"observed"
 * rather than officially specified. The endpoint path below
 * (`/api/report/status/ip`) reflects the best available information at
 * the time this was written - verify/adjust it against the real response
 * once a live token exists, the same way server/lib/powermta-log.ts's
 * field layout needed correcting once a real PowerMTA instance existed.
 */
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
const AUTH_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
// SNDS's actual required scope/resource identifier should be confirmed from
// the SNDS portal's own "Automated Data Access" / API registration docs at
// connect time - this is a placeholder matching the general Microsoft
// identity platform delegated-permission shape.
const SCOPES = ['offline_access', 'https://snds.ip.microsoft.com/.default']

export function buildMicrosoftSndsAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
  })
  return `${AUTH_ENDPOINT}?${params.toString()}`
}

export interface MicrosoftTokenResponse {
  accessToken: string
  refreshToken?: string
  expiresInSeconds: number
  scope: string
}

export async function exchangeMicrosoftAuthCode(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string,
): Promise<MicrosoftTokenResponse> {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      scope: SCOPES.join(' '),
    }),
  })
  if (!res.ok) throw new Error(`Microsoft token exchange failed: ${res.status} ${await res.text()}`)
  const json = await res.json()
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresInSeconds: json.expires_in,
    scope: json.scope,
  }
}

export async function refreshMicrosoftAccessToken(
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
      scope: SCOPES.join(' '),
    }),
  })
  if (!res.ok) throw new Error(`Microsoft token refresh failed: ${res.status} ${await res.text()}`)
  const json = await res.json()
  return { accessToken: json.access_token, expiresInSeconds: json.expires_in }
}

export interface SndsIpStatus {
  ipAddress: string
  blocked: boolean
  reason: string | null
}

/** Best-effort against SNDS's current (undocumented-stable) status report endpoint. */
export async function fetchSndsIpStatus(accessToken: string): Promise<SndsIpStatus[]> {
  const res = await fetch('https://snds.ip.microsoft.com/api/report/status/ip', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) throw new Error(`SNDS API error: ${res.status} ${await res.text()}`)
  const body = (await res.text()).trim()
  if (!body) return []

  // Observed shape: headerless CSV, `ip,ip,True|False,reason`.
  return body
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [ip, , flag, ...reasonParts] = line.split(',')
      return { ipAddress: ip.trim(), blocked: flag?.trim().toLowerCase() === 'true', reason: reasonParts.join(',').trim() || null }
    })
}
