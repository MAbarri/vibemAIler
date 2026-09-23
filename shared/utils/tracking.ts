import { parse } from 'node-html-parser'

export interface ApplyTrackingOptions {
  trackOpens: boolean
  trackClicks: boolean
}

// Placeholder tokens ({{email}}, {{unsubscribe_link}}, etc. — see
// applyPlaceholders() in shared/utils/placeholders.ts) are resolved AFTER
// this function runs, so at this point an href containing one is still the
// literal `{{...}}` text, not a real URL. If we let the rewriter below wrap
// it anyway, that literal text gets percent-encoded into the tracking
// redirect's `u=` query param — and the later substitution pass can never
// find `{{...}}` again to resolve it, since it's no longer present verbatim
// anywhere in the document. Any href containing one of these tokens (whole
// or just part of it, e.g. `?email={{email}}`) is left completely untouched
// here instead, so substitution can still resolve it correctly afterward.
const PLACEHOLDER_HREF_RE = /{{\s*(email|unsubscribe_link|preferences_link|offer_link)\s*}}/i

/**
 * Injects an open-tracking pixel and/or rewrites `<a href>` links to route
 * through the click-tracking redirect endpoint, for ONE recipient's copy of
 * an HTML email body. Must be called once per recipient with a fresh token —
 * never reuse the same rewritten HTML across multiple recipients (except
 * for preview rendering, where the token is never persisted/looked up).
 *
 * Only meaningful for HTML bodies — there is no way to invisibly track opens
 * in a plain-text email, and rewriting plain-text links would mean showing
 * the recipient a literal tracking-domain URL instead of the real one.
 *
 * Pure/isomorphic (no server-only deps) so it can be shared between the
 * real sender (server/utils/campaignEngine.ts) and the client-side campaign
 * preview (app/pages/campaigns/[id].vue).
 */
export function applyTracking(html: string, token: string, baseUrl: string, options: ApplyTrackingOptions): string {
  let result = html

  if (options.trackClicks) {
    try {
      const root = parse(result)
      const links = root.querySelectorAll('a')
      for (const a of links) {
        const href = a.getAttribute('href')
        if (!href) continue
        const trimmed = href.trim()
        // Nothing meaningful to redirect through for these — leave as-is.
        if (/^(mailto:|tel:|#)/i.test(trimmed)) continue
        if (PLACEHOLDER_HREF_RE.test(trimmed)) continue
        const redirectUrl = `${baseUrl}/t/c/${token}?u=${encodeURIComponent(trimmed)}`
        a.setAttribute('href', redirectUrl)
      }
      result = root.toString()
    } catch {
      // If parsing fails for any reason, send the original body rather than
      // failing (or garbling) the whole send.
    }
  }

  if (options.trackOpens) {
    const pixel = `<img src="${baseUrl}/t/o/${token}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;" />`
    result = /<\/body>/i.test(result) ? result.replace(/<\/body>/i, `${pixel}</body>`) : `${result}${pixel}`
  }

  return result
}

/** Only allow redirecting to well-formed http(s) URLs — the click-tracking
 * endpoint is public/unauthenticated, so this prevents it being abused as an
 * open redirector to arbitrary schemes (javascript:, data:, etc). */
export function isSafeRedirectUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}
