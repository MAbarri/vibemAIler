import { parse } from 'node-html-parser'

export interface ApplyTrackingOptions {
  trackOpens: boolean
  trackClicks: boolean
}

// Placeholder tokens ({{email}}, {{unsubscribe_link}}, etc. — see
// applyPlaceholders() in shared/utils/placeholders.ts) are resolved AFTER
// this function runs, so at this point an href/src containing one is still
// the literal `{{...}}` text, not a real URL. Left completely untouched here
// so substitution can still resolve it correctly afterward.
const PLACEHOLDER_RE = /{{\s*(email|unsubscribe_link|preferences_link|offer_link)\s*}}/i

export interface TrackedLinkMaps {
  // Sink short URL (no query string) for each original <a href>, keyed by
  // the exact trimmed href text. A URL with no entry here is left untouched
  // — either tracking is off, or provisioning that URL failed upstream.
  clickLinks: Record<string, string>
  // Same, for <img src>.
  openLinks: Record<string, string>
}

function appendToken(shortLink: string, token: string): string {
  const separator = shortLink.includes('?') ? '&' : '?'
  return `${shortLink}${separator}t=${encodeURIComponent(token)}`
}

/**
 * Rewrites `<a href>` / `<img src>` in ONE recipient's copy of an HTML email
 * body to route through that URL's campaign-wide Sink short link (see
 * server/utils/trackedLinks.ts), with this recipient's own EmailSend token
 * appended as `?t=`. Must be called once per recipient with a fresh token —
 * never reuse the same rewritten HTML across multiple recipients (except
 * for preview rendering, where the token is never persisted/looked up).
 *
 * Opens are detected from the images already present in the template (an
 * `<img>` request is treated as an "open" signal) rather than an injected
 * invisible 1x1 pixel — mail clients' anti-tracking heuristics reliably
 * strip bare `display:none`/1x1 pixels, but not normal content images.
 * A template with no images has no open signal at all; that's expected,
 * not a bug — include at least one real image (e.g. a footer logo) in any
 * template where open tracking matters.
 *
 * Pure/isomorphic (no server-only deps) so it can be shared between the
 * real sender (server/utils/campaignEngine.ts) and the client-side campaign
 * preview (app/pages/campaigns/[id].vue).
 */
export function applyTracking(html: string, token: string, links: TrackedLinkMaps, options: ApplyTrackingOptions): string {
  if (!options.trackOpens && !options.trackClicks) return html

  try {
    const root = parse(html)

    if (options.trackClicks) {
      for (const a of root.querySelectorAll('a')) {
        const href = a.getAttribute('href')
        if (!href) continue
        const trimmed = href.trim()
        if (/^(mailto:|tel:|#)/i.test(trimmed)) continue
        if (PLACEHOLDER_RE.test(trimmed)) continue
        const shortLink = links.clickLinks[trimmed]
        if (!shortLink) continue
        a.setAttribute('href', appendToken(shortLink, token))
      }
    }

    if (options.trackOpens) {
      for (const img of root.querySelectorAll('img')) {
        const src = img.getAttribute('src')
        if (!src) continue
        const trimmed = src.trim()
        if (PLACEHOLDER_RE.test(trimmed)) continue
        const shortLink = links.openLinks[trimmed]
        if (!shortLink) continue
        img.setAttribute('src', appendToken(shortLink, token))
      }
    }

    return root.toString()
  } catch {
    // If parsing fails for any reason, send the original body rather than
    // failing (or garbling) the whole send.
    return html
  }
}
