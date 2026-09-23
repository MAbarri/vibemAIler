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
