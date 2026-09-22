export interface PlaceholderLinks {
  unsubscribeUrl: string
  preferencesUrl: string
  offerUrl?: string
}

/** Very small {{email}}/{{unsubscribe_link}}/{{preferences_link}}/{{offer_link}}
 * placeholder support for personalization. unsubscribe/preferences links are
 * static (same URL for everyone) — the unsubscribe/preferences pages just
 * ask the visitor to type their own email rather than relying on a
 * per-recipient secure token. {{offer_link}} is likewise the same shortened
 * (Sink) URL for every recipient in a given campaign run — see
 * campaignEngine.ts, which resolves it once per run from the campaign's
 * settings, not per recipient.
 *
 * Pure/isomorphic (no server-only deps) so it can be shared between the
 * server-side sender (server/utils/mailer.ts) and client-side previews
 * (app/pages/campaigns/[id].vue). */
export function applyPlaceholders(str: string | undefined, to: string, links?: PlaceholderLinks): string | undefined {
  if (!str) return str
  let result = str.replace(/{{\s*email\s*}}/gi, to)
  if (links) {
    result = result
      .replace(/{{\s*unsubscribe_link\s*}}/gi, links.unsubscribeUrl)
      .replace(/{{\s*preferences_link\s*}}/gi, links.preferencesUrl)
    if (links.offerUrl) {
      result = result.replace(/{{\s*offer_link\s*}}/gi, links.offerUrl)
    }
  }
  return result
}
