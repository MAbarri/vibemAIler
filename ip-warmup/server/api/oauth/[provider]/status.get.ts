import { resolveProviderSlug } from '../../../lib/oauth-provider-slugs'
import { getOAuthTokenView } from '../../../lib/oauth-tokens'

export default defineEventHandler(async (event) => {
  const provider = resolveProviderSlug(getRouterParam(event, 'provider'))
  return getOAuthTokenView(provider)
})
