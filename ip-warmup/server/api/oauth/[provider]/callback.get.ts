import { resolveProviderSlug } from '../../../lib/oauth-provider-slugs'
import { getOAuthClientCredentials, saveOAuthTokens, verifyOAuthState } from '../../../lib/oauth-tokens'
import { exchangeGoogleAuthCode } from '../../../lib/google-postmaster'
import { exchangeMicrosoftAuthCode } from '../../../lib/microsoft-snds'

function redirectUriFor(provider: string, publicBaseUrl: string): string {
  return `${publicBaseUrl.replace(/\/$/, '')}/api/oauth/${provider}/callback`
}

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'provider')!
  const provider = resolveProviderSlug(slug)
  const query = getQuery(event)
  const code = query.code as string | undefined
  const state = query.state as string | undefined

  if (!code) {
    throw createError({ statusCode: 400, statusMessage: `OAuth callback missing "code" (error: ${query.error ?? 'unknown'})` })
  }
  if (!verifyOAuthState(provider, state)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid or expired OAuth state - restart the connect flow' })
  }

  const creds = await getOAuthClientCredentials(provider)
  if (!creds) {
    throw createError({ statusCode: 400, statusMessage: 'No OAuth client registered for this provider' })
  }

  const publicBaseUrl = (useRuntimeConfig().public?.baseUrl as string | undefined) || 'http://localhost:3000'
  const redirectUri = redirectUriFor(slug, publicBaseUrl)

  const tokens =
    provider === 'google_postmaster'
      ? await exchangeGoogleAuthCode(code, creds.clientId, creds.clientSecret, redirectUri)
      : await exchangeMicrosoftAuthCode(code, creds.clientId, creds.clientSecret, redirectUri)

  await saveOAuthTokens(provider, {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    scope: tokens.scope,
    expiresInSeconds: tokens.expiresInSeconds,
  })

  // Land back on the Settings page so the user sees "Connected" immediately.
  return sendRedirect(event, '/settings?oauth_connected=' + slug)
})
