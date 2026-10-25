import { resolveProviderSlug } from '../../../lib/oauth-provider-slugs'
import { getOAuthClientCredentials, signOAuthState } from '../../../lib/oauth-tokens'
import { buildGooglePostmasterAuthUrl } from '../../../lib/google-postmaster'
import { buildMicrosoftSndsAuthUrl } from '../../../lib/microsoft-snds'

function redirectUriFor(provider: string, publicBaseUrl: string): string {
  return `${publicBaseUrl.replace(/\/$/, '')}/api/oauth/${provider}/callback`
}

/**
 * Settings page's "Connect" button: redirects the browser to the
 * provider's consent screen. Requires client-credentials.post.ts to have
 * been called first (clientId/clientSecret registered).
 */
export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'provider')!
  const provider = resolveProviderSlug(slug)

  const creds = await getOAuthClientCredentials(provider)
  if (!creds) {
    throw createError({
      statusCode: 400,
      statusMessage: 'No OAuth client registered yet for this provider - save a Client ID/Secret first (Settings page)',
    })
  }

  const publicBaseUrl = (useRuntimeConfig().public?.baseUrl as string | undefined) || 'http://localhost:3000'
  const redirectUri = redirectUriFor(slug, publicBaseUrl)
  const state = signOAuthState(provider)

  const authUrl =
    provider === 'google_postmaster'
      ? buildGooglePostmasterAuthUrl(creds.clientId, redirectUri, state)
      : buildMicrosoftSndsAuthUrl(creds.clientId, redirectUri, state)

  return sendRedirect(event, authUrl)
})
