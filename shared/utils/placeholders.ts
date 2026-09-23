export interface PlaceholderLinks {
  unsubscribeUrl: string
  preferencesUrl: string
  offerUrl?: string
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const ALPHANUMERIC = `${LETTERS}0123456789`

function randomFrom(charset: string, length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += charset[Math.floor(Math.random() * charset.length)]
  }
  return out
}

function randomInt(min: number, max: number): number {
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  return Math.floor(Math.random() * (hi - lo + 1)) + lo
}

/** Formats a Date as `YYYY-MM-DD` — kept simple/locale-independent since this
 * is embedded directly into outgoing email content. */
function formatDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Very small merge-tag engine for personalization. Supports:
 *
 * - `{{email}}` — the recipient's email address.
 * - `{{recipient_name}}` — the recipient's name (from ListRecipient.name),
 *   falls back to an empty string if the recipient has none set.
 * - `{{unsubscribe_link}}` / `{{preferences_link}}` — static per campaign
 *   run (same URL for everyone); the unsubscribe/preferences pages just ask
 *   the visitor to type their own email rather than relying on a
 *   per-recipient secure token.
 * - `{{offer_link}}` — the same shortened (Sink) URL for every recipient in
 *   a given campaign run — see campaignEngine.ts, which resolves it once per
 *   run from the campaign's settings, not per recipient.
 * - `{{date}}`, `{{date+1D}}`, `{{date-3H}}` — current date/time, optionally
 *   offset by a number of Days or Hours. Evaluated fresh on every call (no
 *   caching), so at real send time this resolves relative to the moment
 *   each individual message is actually sent, not when the campaign started.
 * - `{{random_number:10-99}}` — random integer in an inclusive range.
 * - `{{random_string:8}}` — random string of letters only.
 * - `{{random_alphanumeric:12}}` — random string of letters + digits.
 *
 * Every occurrence of a random tag is resolved independently — two
 * `{{random_number:1-100}}` tags in the same message can (and usually will)
 * produce different values.
 *
 * Pure/isomorphic (no server-only deps) so it can be shared between the
 * server-side sender (server/utils/campaignEngine.ts / mailer.ts) and
 * client-side previews (app/pages/campaigns/[id].vue). */
export function applyPlaceholders(
  str: string | undefined,
  to: string,
  links?: PlaceholderLinks,
  name?: string
): string | undefined {
  if (!str) return str
  let result = str.replace(/{{\s*email\s*}}/gi, to)
  result = result.replace(/{{\s*recipient_name\s*}}/gi, name || '')

  if (links) {
    result = result
      .replace(/{{\s*unsubscribe_link\s*}}/gi, links.unsubscribeUrl)
      .replace(/{{\s*preferences_link\s*}}/gi, links.preferencesUrl)
    if (links.offerUrl) {
      result = result.replace(/{{\s*offer_link\s*}}/gi, links.offerUrl)
    }
  }

  result = result.replace(/{{\s*date\s*([+-])\s*(\d+)\s*([dDhH])\s*}}/g, (_m, sign: string, amount: string, unit: string) => {
    const n = Number(amount) * (sign === '-' ? -1 : 1)
    const ms = unit.toLowerCase() === 'h' ? n * 60 * 60 * 1000 : n * 24 * 60 * 60 * 1000
    return formatDate(new Date(Date.now() + ms))
  })
  result = result.replace(/{{\s*date\s*}}/gi, () => formatDate(new Date()))

  result = result.replace(/{{\s*random_number\s*:\s*(-?\d+)\s*-\s*(-?\d+)\s*}}/gi, (_m, min: string, max: string) =>
    String(randomInt(Number(min), Number(max)))
  )
  result = result.replace(/{{\s*random_string\s*:\s*(\d+)\s*}}/gi, (_m, len: string) =>
    randomFrom(LETTERS, Number(len))
  )
  result = result.replace(/{{\s*random_alphanumeric\s*:\s*(\d+)\s*}}/gi, (_m, len: string) =>
    randomFrom(ALPHANUMERIC, Number(len))
  )

  return result
}
