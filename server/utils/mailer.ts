import nodemailer from 'nodemailer'
import { applyPlaceholders, type PlaceholderLinks } from '#shared/utils/placeholders'

export interface SmtpSettings {
  host: string
  port: number
  secure: boolean
  proxy?: string
  // Set when relaying through an MtaServer (PowerMTA) that trusts this
  // app's IP instead of requiring SMTP AUTH — see MtaServer.trustedRelayIps
  // and server/utils/mtaServerInstall.ts. No `credential` login is sent in
  // this case; PMTA only cares that the connection comes from a trusted
  // source IP.
  noAuth?: boolean
}

export interface SendCredential {
  email: string
  pass: string
}

// Cache transporters per "email|host|port|secure|proxy" so we don't reconnect for every message.
const transporterCache = new Map<string, ReturnType<typeof nodemailer.createTransport>>()

function getTransporter({ host, port, secure, authUser, pass, proxy, noAuth }: {
  host: string
  port: number
  secure: boolean
  authUser: string
  pass: string
  proxy?: string
  noAuth?: boolean
}) {
  const key = `${noAuth ? '(no-auth)' : authUser}|${host}|${port}|${secure}|${proxy || ''}`
  const cached = transporterCache.get(key)
  if (cached) return cached

  const transportOptions: Record<string, unknown> = {
    host,
    port: Number(port),
    secure: !!secure
  }
  if (!noAuth) transportOptions.auth = { user: authUser, pass }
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

export async function sendOne({ smtp, credential, from, to, name, subject, text, html, encoding, headers, links }: {
  smtp: SmtpSettings
  credential: SendCredential
  from: string
  to: string
  name?: string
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
    proxy: smtp.proxy,
    noAuth: smtp.noAuth
  })

  const mail: Record<string, unknown> = {
    from,
    to,
    subject: applyPlaceholders(subject, to, links, name),
    headers
  }

  if (encoding) mail.encoding = encoding
  if (text) mail.text = applyPlaceholders(text, to, links, name)
  if (html) mail.html = applyPlaceholders(html, to, links, name)

  return transporter.sendMail(mail)
}

export type SendFailureCategory =
  // Real, provider-side account suspension/lockout, or bad login
  // credentials — nothing about this self-heals; requires a human to fix
  // the password or manually Unban once the underlying issue is resolved.
  | 'ban'
  // Provider-side sending quota/rate exhausted (Gmail's daily cap, generic
  // "550 ... quota/limit" wording) — self-heals given enough time; handled
  // via the escalating cooldown in server/utils/credentialHealth.ts rather
  // than a permanent ban.
  | 'quota'
  // Transient connection/rate-limit issue at the SMTP-session level (421
  // "out of connection slots", "too many connections", "try again later")
  // — typically clears up within seconds to minutes, same cooldown
  // mechanism as 'quota' but expected to resolve much faster in practice.
  | 'connection'
  // A permanent, recipient-specific rejection (bad/nonexistent address,
  // full mailbox, content/policy rejection) — not the credential's fault
  // at all, and retrying on a different credential would fail identically,
  // so this is never requeued.
  | 'recipient-rejected'
  // Anything else — network blips, timeouts, unrecognized codes. Requeued
  // for another attempt, but doesn't apply any cooldown to the credential
  // itself (we don't have enough signal to blame the credential).
  | 'transient'

export interface SendFailureClassification {
  category: SendFailureCategory
  reason: string
}

/**
 * Classifies a send failure into one of SendFailureCategory, so the engine
 * can decide: permanently ban the credential, apply a self-healing
 * cooldown to it, drop the recipient for good (their problem, not the
 * credential's), or just requeue for a different credential/attempt.
 *
 * Order matters — checked most-specific-and-severe first:
 *   1. Explicit ban/suspension wording, or auth failure (EAUTH) → 'ban'.
 *   2. Daily-quota-type wording (works even on a 550, which is technically
 *      a "permanent" SMTP code, but Gmail's daily cap is not actually
 *      permanent — it resets) → 'quota'.
 *   3. 421 (SMTP's transient/4xx family) → 'connection', UNLESS it also
 *      matched the ban wording above (e.g. some providers phrase a real
 *      suspension as a 421 — rare, but the wording check already caught it
 *      first).
 *   4. Any other 5xx → 'recipient-rejected' (permanent, per-recipient).
 *   5. Everything else → 'transient'.
 */
export function classifySendError(err: any): SendFailureClassification {
  if (!err) return { category: 'transient', reason: 'unknown error' }
  const message = String(err.message || '')
  const lower = message.toLowerCase()
  const responseCode = Number(err.responseCode)

  if (/banned|blacklist|suspended|blocked|account\s*(is\s*)?lock/i.test(lower)) {
    return { category: 'ban', reason: message }
  }
  if (err.code === 'EAUTH') {
    return { category: 'ban', reason: message || 'authentication failed' }
  }

  if (/daily\s+user\s+sending\s+limit|sending\s+limit\s+exceeded|quota\s+exceeded|5\.4\.5/i.test(lower)) {
    return { category: 'quota', reason: message }
  }

  if (responseCode === 421 || /connection\s+slots|too\s+many\s+connections|try\s+again\s+later/i.test(lower)) {
    return { category: 'connection', reason: message }
  }

  if (responseCode >= 500 && responseCode < 600) {
    return { category: 'recipient-rejected', reason: message }
  }

  return { category: 'transient', reason: message || 'send failed' }
}
