import nodemailer from 'nodemailer'

export interface SmtpSettings {
  host: string
  port: number
  secure: boolean
  proxy?: string
}

export interface SendCredential {
  email: string
  pass: string
}

// Cache transporters per "email|host|port|secure|proxy" so we don't reconnect for every message.
const transporterCache = new Map<string, ReturnType<typeof nodemailer.createTransport>>()

function getTransporter({ host, port, secure, authUser, pass, proxy }: {
  host: string
  port: number
  secure: boolean
  authUser: string
  pass: string
  proxy?: string
}) {
  const key = `${authUser}|${host}|${port}|${secure}|${proxy || ''}`
  const cached = transporterCache.get(key)
  if (cached) return cached

  const transportOptions: Record<string, unknown> = {
    host,
    port: Number(port),
    secure: !!secure,
    auth: { user: authUser, pass }
  }
  if (proxy) transportOptions.proxy = proxy

  const transporter = nodemailer.createTransport(transportOptions)

  // SOCKS proxies need the optional `socks` module registered explicitly;
  // HTTP(S) proxies work out of the box via nodemailer's built-in CONNECT support.
  if (proxy && /^socks/i.test(proxy)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ;(transporter as any).set('proxy_socks_module', require('socks'))
  }

  transporterCache.set(key, transporter)
  return transporter
}

/** Parses a "Header-Name: value" per line textarea into an object. */
export function parseHeaders(raw?: string): Record<string, string> {
  const headers: Record<string, string> = {}
  if (!raw) return headers
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf(':')
    if (idx === -1) continue
    const name = trimmed.slice(0, idx).trim()
    const value = trimmed.slice(idx + 1).trim()
    if (name) headers[name] = value
  }
  return headers
}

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
 * settings, not per recipient. */
function applyPlaceholders(str: string | undefined, to: string, links?: PlaceholderLinks): string | undefined {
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

export async function sendOne({ smtp, credential, from, to, subject, text, html, encoding, headers, links }: {
  smtp: SmtpSettings
  credential: SendCredential
  from: string
  to: string
  subject?: string
  text?: string
  html?: string
  encoding?: string
  headers?: Record<string, string>
  links?: PlaceholderLinks
}) {
  const transporter = getTransporter({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    authUser: credential.email, // SMTP login must be the full email address
    pass: credential.pass,
    proxy: smtp.proxy
  })

  const mail: Record<string, unknown> = {
    from,
    to,
    subject: applyPlaceholders(subject, to, links),
    headers
  }

  if (encoding) mail.encoding = encoding
  if (text) mail.text = applyPlaceholders(text, to, links)
  if (html) mail.html = applyPlaceholders(html, to, links)

  return transporter.sendMail(mail)
}

/**
 * Heuristically decides whether a send failure means the *credential itself*
 * is done for (banned/suspended/blocked, or has bad login credentials) as
 * opposed to a per-recipient problem (bad address, mailbox full, etc).
 */
export function isCredentialBanError(err: any): boolean {
  if (!err) return false
  const msg = String(err.message || '').toLowerCase()
  if (/banned|blacklist|suspended|blocked|account\s*(is\s*)?lock/i.test(msg)) return true
  if (err.code === 'EAUTH') return true
  if (Number(err.responseCode) === 421) return true
  return false
}
