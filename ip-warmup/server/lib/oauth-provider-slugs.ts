import type { OAuthProvider } from '@prisma/client'

/** Maps the URL-friendly provider slug to the Prisma enum value. */
export const PROVIDER_SLUGS: Record<string, OAuthProvider> = {
  'google-postmaster': 'google_postmaster',
  'microsoft-snds': 'microsoft_snds',
}

export function resolveProviderSlug(slug: string | undefined): OAuthProvider {
  const provider = slug ? PROVIDER_SLUGS[slug] : undefined
  if (!provider) {
    throw createError({ statusCode: 404, statusMessage: `Unknown OAuth provider "${slug}"` })
  }
  return provider
}
