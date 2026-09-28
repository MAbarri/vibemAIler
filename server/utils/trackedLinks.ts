import { parse } from 'node-html-parser'
import { createOrUpdateSinkLink } from './sink'
import { getSinkApiToken } from './appSettings'

// Same placeholder-skip rule as applyPlaceholders/applyTracking — an href/src
// that's still a literal `{{...}}` token at this point (offer_link etc.) is
// resolved later, per-recipient, not something to wrap here.
const PLACEHOLDER_RE = /{{\s*(email|unsubscribe_link|preferences_link|offer_link)\s*}}/i

export type TrackedLinkKind = 'OPEN' | 'CLICK'

export interface CampaignTrackedLinkMaps {
  // Sink short URL (no query string yet) keyed by the exact trimmed
  // original href/src text it replaces. Missing entries mean "leave
  // untouched" (either tracking is off, or provisioning that one URL failed).
  clickLinks: Record<string, string>
  openLinks: Record<string, string>
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Finds every distinct trackable URL in a template: `<a href>` for clicks,
 * `<img src>` for opens (an image request is the "open" signal — no
 * synthetic 1x1 pixel is used, since those get stripped by mail-client
 * anti-tracking heuristics far more aggressively than a normal content
 * image does; see the images already embedded in the template instead). */
function extractTrackableUrls(html: string): { clickUrls: Set<string>, openUrls: Set<string> } {
  const clickUrls = new Set<string>()
  const openUrls = new Set<string>()
  try {
    const root = parse(html)

    for (const a of root.querySelectorAll('a')) {
      const href = a.getAttribute('href')?.trim()
      if (!href) continue
      if (/^(mailto:|tel:|#)/i.test(href)) continue
      if (PLACEHOLDER_RE.test(href)) continue
      if (!isSafeUrl(href)) continue
      clickUrls.add(href)
    }

    for (const img of root.querySelectorAll('img')) {
      const src = img.getAttribute('src')?.trim()
      if (!src) continue
      if (PLACEHOLDER_RE.test(src)) continue
      if (!isSafeUrl(src)) continue
      openUrls.add(src)
    }
  } catch {
    // fail open — provision nothing rather than crash a campaign start
  }
  return { clickUrls, openUrls }
}

/**
 * Ensures every trackable `<a href>` / `<img src>` in a campaign's HTML body
 * has a corresponding Sink short link — ONE per unique URL per campaign, not
 * per recipient (see CampaignTrackedLink's schema comment for why). Safe to
 * call on every start()/resume() — existing rows are reused as-is, so only
 * genuinely new URLs (a template edit) trigger a Sink API call.
 *
 * Per-recipient identity is added later, at send time, by appending
 * `?t=<EmailSend.token>` to whichever short link this function returns for
 * a given URL (see applyTracking in shared/utils/tracking.ts) — this
 * function itself never touches EmailSend/tokens.
 */
export async function ensureCampaignTrackedLinks(
  campaignId: number,
  html: string | undefined,
  domain: string,
  options: { trackOpens: boolean, trackClicks: boolean }
): Promise<CampaignTrackedLinkMaps> {
  const clickLinks: Record<string, string> = {}
  const openLinks: Record<string, string> = {}
  if (!html || (!options.trackOpens && !options.trackClicks)) return { clickLinks, openLinks }

  const { clickUrls, openUrls } = extractTrackableUrls(html)
  const wanted: { url: string, kind: TrackedLinkKind }[] = [
    ...(options.trackClicks ? [...clickUrls].map(url => ({ url, kind: 'CLICK' as const })) : []),
    ...(options.trackOpens ? [...openUrls].map(url => ({ url, kind: 'OPEN' as const })) : [])
  ]
  if (wanted.length === 0) return { clickLinks, openLinks }

  const existing = await prisma.campaignTrackedLink.findMany({
    where: { campaignId, OR: wanted.map(w => ({ kind: w.kind, originalUrl: w.url })) }
  })
  const existingByKey = new Map(existing.map(row => [`${row.kind}:${row.originalUrl}`, row]))

  const sinkToken = await getSinkApiToken()

  for (const { url, kind } of wanted) {
    const map = kind === 'CLICK' ? clickLinks : openLinks
    const existingRow = existingByKey.get(`${kind}:${url}`)
    if (existingRow) {
      map[url] = `https://${existingRow.sinkDomain}/${existingRow.sinkSlug}`
      continue
    }

    try {
      const result = await createOrUpdateSinkLink(domain, sinkToken, {
        url,
        cloaking: false,
        // Note: doesn't need to pass a `redirectWithQuery` flag — this
        // Sink deployment always forwards the query to the destination
        // now (see the fork's server/middleware/1.redirect.ts), regardless
        // of anything set on the link itself.
        comment: `vibemailer campaign #${campaignId} (${kind.toLowerCase()} tracking)`,
        tags: ['vibemailer', kind.toLowerCase()]
      })
      await prisma.campaignTrackedLink.create({
        data: { campaignId, kind, originalUrl: url, sinkSlug: result.slug, sinkDomain: domain }
      })
      map[url] = result.shortLink
    } catch (err) {
      // Best-effort per URL — one unreachable/broken URL shouldn't stop the
      // whole campaign from being provisioned; it's just left untracked
      // (applyTracking leaves the original href/src untouched when no entry
      // is found for it).
      console.error(`[trackedLinks] failed to provision Sink link for campaign ${campaignId} (${kind} ${url}):`, err)
    }
  }

  return { clickLinks, openLinks }
}
