/**
 * Generic OAuth token storage for Google Postmaster Tools / Microsoft SNDS
 * (both APIs are OAuth-2.0-user-consent-only - no service-account mode
 * exists for either, confirmed against their official docs). One row per
 * provider in OAuthToken, access/refresh tokens + client secret encrypted
 * at rest via server/lib/secrets.ts.
 */
import { prisma } from './prisma'
import { encryptSecret, decryptSecret } from './secrets'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { OAuthProvider } from '@prisma/client'

export interface OAuthTokenView {
  provider: OAuthProvider
  connected: boolean
  clientId: string | null
  scope: string | null
  expiresAt: Date | null
}

export async function getOAuthTokenView(provider: OAuthProvider): Promise<OAuthTokenView> {
  const row = await prisma.oAuthToken.findUnique({ where: { provider } })
  return {
    provider,
    connected: !!row?.encryptedRefreshToken,
    clientId: row?.clientId ?? null,
    scope: row?.scope ?? null,
    expiresAt: row?.expiresAt ?? null,
  }
}

export async function saveOAuthClientCredentials(provider: OAuthProvider, clientId: string, clientSecret: string) {
  await prisma.oAuthToken.upsert({
    where: { provider },
    create: { provider, clientId, encryptedClientSecret: encryptSecret(clientSecret) },
    update: { clientId, encryptedClientSecret: encryptSecret(clientSecret) },
  })
}

export async function getOAuthClientCredentials(provider: OAuthProvider): Promise<{ clientId: string; clientSecret: string } | null> {
  const row = await prisma.oAuthToken.findUnique({ where: { provider } })
  if (!row?.clientId || !row.encryptedClientSecret) return null
  return { clientId: row.clientId, clientSecret: decryptSecret(row.encryptedClientSecret) }
}

export async function saveOAuthTokens(
  provider: OAuthProvider,
  input: { accessToken: string; refreshToken?: string; scope?: string; expiresInSeconds?: number },
) {
  const expiresAt = input.expiresInSeconds ? new Date(Date.now() + input.expiresInSeconds * 1000) : undefined
  await prisma.oAuthToken.update({
    where: { provider },
    data: {
      encryptedAccessToken: encryptSecret(input.accessToken),
      ...(input.refreshToken ? { encryptedRefreshToken: encryptSecret(input.refreshToken) } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    },
  })
}

export async function getStoredRefreshToken(provider: OAuthProvider): Promise<string | null> {
  const row = await prisma.oAuthToken.findUnique({ where: { provider } })
  if (!row?.encryptedRefreshToken) return null
  return decryptSecret(row.encryptedRefreshToken)
}

/** Returns a still-valid access token, refreshing first if it's expired/missing. */
export async function getValidAccessToken(
  provider: OAuthProvider,
  refresh: (refreshToken: string, clientId: string, clientSecret: string) => Promise<{ accessToken: string; expiresInSeconds: number }>,
): Promise<string | null> {
  const row = await prisma.oAuthToken.findUnique({ where: { provider } })
  if (!row?.encryptedRefreshToken || !row.clientId || !row.encryptedClientSecret) return null

  const stillValid = row.encryptedAccessToken && row.expiresAt && row.expiresAt.getTime() - Date.now() > 60_000
  if (stillValid) return decryptSecret(row.encryptedAccessToken!)

  const refreshToken = decryptSecret(row.encryptedRefreshToken)
  const clientSecret = decryptSecret(row.encryptedClientSecret)
  const { accessToken, expiresInSeconds } = await refresh(refreshToken, row.clientId, clientSecret)
  await saveOAuthTokens(provider, { accessToken, expiresInSeconds })
  return accessToken
}

/**
 * Lightweight CSRF protection for the OAuth redirect round-trip - this app
 * has no auth/session system yet (internal-only tool, by design per the
 * README), so this is a signed, time-boxed token rather than a session-tied
 * nonce.
 */
export function signOAuthState(provider: OAuthProvider): string {
  const timestamp = Date.now().toString()
  const mac = createHmac('sha256', process.env.ENCRYPTION_KEY ?? 'dev-only-insecure-oauth-state-secret')
    .update(`${provider}:${timestamp}`)
    .digest('base64url')
  return `${timestamp}.${mac}`
}

export function verifyOAuthState(provider: OAuthProvider, state: string | undefined, maxAgeMs = 10 * 60 * 1000): boolean {
  if (!state) return false
  const [timestamp, mac] = state.split('.')
  if (!timestamp || !mac) return false
  if (Date.now() - Number(timestamp) > maxAgeMs) return false

  const expectedMac = createHmac('sha256', process.env.ENCRYPTION_KEY ?? 'dev-only-insecure-oauth-state-secret')
    .update(`${provider}:${timestamp}`)
    .digest('base64url')
  const a = Buffer.from(mac)
  const b = Buffer.from(expectedMac)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}
