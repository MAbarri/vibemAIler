import { z } from 'zod'
import { resolveProviderSlug } from '../../../lib/oauth-provider-slugs'
import { saveOAuthClientCredentials } from '../../../lib/oauth-tokens'

const schema = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) })

/**
 * Settings page's "Connect" flow, step 1: register the OAuth client
 * created in Google Cloud Console / Azure AD app registration for this
 * provider. Needed before /start can build a real consent URL.
 */
export default defineEventHandler(async (event) => {
  const provider = resolveProviderSlug(getRouterParam(event, 'provider'))
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  await saveOAuthClientCredentials(provider, parsed.data.clientId, parsed.data.clientSecret)
  return { ok: true }
})
