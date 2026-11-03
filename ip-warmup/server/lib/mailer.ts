/**
 * Real SMTP sending against a per-IP PowerMTA VirtualMTA (no simulation -
 * see server/jobs/campaign-dispatch.ts for the caller). Each IpPool row
 * that has smtpHost/smtpPort/smtpUsername/smtpPasswordEncrypted set owns
 * its own nodemailer transporter, cached by ip id.
 *
 * Three things every send carries, all required by IP_WARMUP_PLAN.md:
 * - A `jobId` (random, generated here - not the DB id, since the message
 *   has to be accepted by PowerMTA before we know it was really "sent")
 *   passed as the `X-Job` header. PowerMTA must be configured with
 *   `process-x-job` + `jobid-header X-Job` on the relevant <source> for
 *   this to round-trip into its accounting log's `jobId` field, which is
 *   what server/lib/pmta-log-ingest.ts correlates bounces/deliveries back
 *   to send_events with.
 * - An `X-virtual-MTA` header (when ip.vmtaName is set) so PowerMTA
 *   actually routes this message out through this IP's own VirtualMTA.
 *   This is the ONLY way PowerMTA picks a VirtualMTA for an inbound
 *   connection that isn't naturally pinned to one (see its docs, section
 *   8.4.1) - without it, every IP sharing a PMTA instance/listener would
 *   be indistinguishable to PowerMTA, defeating the entire point of
 *   separate per-IP warmup cohorts on one box.
 * - A real one-click `List-Unsubscribe`/`List-Unsubscribe-Post` header
 *   pair (RFC 8058), using a stateless signed token (no DB round-trip
 *   needed to verify) rather than a "type your email" flow.
 */
import nodemailer from 'nodemailer'
import type { Transporter } from 'nodemailer'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { decryptSecret } from './secrets'
import type { Campaign } from '@prisma/client'

export interface SendableIp {
  id: number
  smtpHost: string | null
  smtpPort: number | null
  smtpUsername: string | null
  smtpPasswordEncrypted: string | null
  /** PowerMTA VirtualMTA name (see IpPool.vmtaName) - sent as an
   * X-virtual-MTA header so PowerMTA actually routes this message through
   * this IP's own VirtualMTA, instead of its anonymous/any-local
   * "{default}" one. Required once more than one VirtualMTA shares a
   * single PMTA instance/listener (PowerMTA's own docs, section 8.4.1,
   * "Selecting a VirtualMTA with a X-virtual-MTA Header" - there is no
   * other way to pick a VirtualMTA for an already-authenticated/trusted
   * inbound connection). Optional only for backward compatibility with
   * any IpPool row that predates this field being wired up here.
   */
  vmtaName?: string | null
}

export function isIpSendable(ip: SendableIp): boolean {
  return !!(ip.smtpHost && ip.smtpPort && ip.smtpUsername && ip.smtpPasswordEncrypted)
}

const transporterCache = new Map<number, Transporter>()

function getTransporter(ip: SendableIp): Transporter {
  const cached = transporterCache.get(ip.id)
  if (cached) return cached

  if (!isIpSendable(ip)) {
    throw new Error(`IP ${ip.id} has no SMTP credentials configured (see IP Pool detail page)`)
  }

  const transporter = nodemailer.createTransport({
    host: ip.smtpHost!,
    port: ip.smtpPort!,
    // PowerMTA's smtp-listener here is a plain/STARTTLS-capable port
    // (2525), not implicit TLS - matches how server1 was set up.
    secure: false,
    auth: {
      user: ip.smtpUsername!,
      pass: decryptSecret(ip.smtpPasswordEncrypted!),
    },
  })
  transporterCache.set(ip.id, transporter)
  return transporter
}

/** Call after editing an IP's SMTP credentials so the next send picks them up. */
export function invalidateTransporter(ipId: number) {
  transporterCache.delete(ipId)
}

function getUnsubscribeSecret(): string {
  // Reuses the same key as server/lib/secrets.ts's encryption - it's
  // already a required, properly-generated 32-byte secret in every
  // deployment, no need for a second one.
  return process.env.ENCRYPTION_KEY ?? 'dev-only-insecure-unsubscribe-secret'
}

/** Stateless, HMAC-signed per-recipient unsubscribe token - verifiable with no DB lookup. */
export function buildUnsubscribeToken(jobId: string, email: string): string {
  return createHmac('sha256', getUnsubscribeSecret())
    .update(`${jobId}:${email.trim().toLowerCase()}`)
    .digest('base64url')
}

export function verifyUnsubscribeToken(token: string, jobId: string, email: string): boolean {
  const expected = buildUnsubscribeToken(jobId, email)
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

type VariantCampaign = Pick<
  Campaign,
  'subject' | 'subjectVariants' | 'bodyHtml' | 'bodyHtmlVariants' | 'bodyText' | 'bodyTextVariants'
>

export interface VariantContent {
  subject: string
  bodyHtml: string
  bodyText: string
}

/**
 * Rotates subject/HTML/text variants together, round-robin, by an
 * external monotonic index (the dispatch loop passes how many recipients
 * of this campaign have already been sent to). The primary subject/body
 * fields count as index 0, same as subjectVariants always has.
 */
export function pickVariant(campaign: VariantCampaign, index: number): VariantContent {
  const subjects = [campaign.subject, ...campaign.subjectVariants]
  const htmls = [campaign.bodyHtml, ...campaign.bodyHtmlVariants]
  const texts = [campaign.bodyText ?? '', ...campaign.bodyTextVariants]
  const n = subjects.length
  const i = ((index % n) + n) % n // safe for any integer, including negative
  return {
    subject: subjects[i] ?? campaign.subject,
    bodyHtml: htmls[i % htmls.length] ?? campaign.bodyHtml,
    bodyText: texts[i % texts.length] ?? campaign.bodyText ?? '',
  }
}

export function personalize(text: string, email: string, firstName?: string | null, unsubscribeUrl?: string): string {
  return text
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName?.trim() || 'there')
    .replace(/\{\{\s*email\s*\}\}/gi, email)
    .replace(/\{\{\s*unsubscribe_url\s*\}\}/gi, unsubscribeUrl ?? '')
}

export interface SendCampaignMailInput {
  ip: SendableIp
  campaign: VariantCampaign &
    Pick<Campaign, 'fromName' | 'fromEmail' | 'replyTo' | 'listUnsubscribeMailto' | 'listUnsubscribeUrl'>
  to: string
  firstName?: string | null
  variantIndex: number
  /** e.g. https://warmup.amazonhomepicks.com - used to build the one-click unsubscribe URL */
  publicBaseUrl: string
}

export interface SendCampaignMailResult {
  jobId: string
  messageId: string | undefined
}

export function buildUnsubscribeUrl(publicBaseUrl: string, jobId: string, email: string): string {
  const token = buildUnsubscribeToken(jobId, email)
  const base = publicBaseUrl.replace(/\/$/, '')
  const params = new URLSearchParams({ job: jobId, email, token })
  return `${base}/api/public/unsubscribe?${params.toString()}`
}

/**
 * Sends one real email through the IP's PowerMTA VirtualMTA. Throws if the
 * IP has no SMTP credentials, or if PowerMTA rejects the message at SMTP
 * time (auth failure, relay denial, etc.) - callers should NOT record a
 * send_events row / consume quota unless this resolves successfully,
 * since a thrown error means nothing was actually accepted for delivery.
 */
export async function sendCampaignMail(input: SendCampaignMailInput): Promise<SendCampaignMailResult> {
  const { ip, campaign, to, variantIndex, publicBaseUrl } = input
  const jobId = randomUUID()
  const variant = pickVariant(campaign, variantIndex)
  const unsubscribeUrl = buildUnsubscribeUrl(publicBaseUrl, jobId, to)

  const listUnsubscribeValue = [
    campaign.listUnsubscribeMailto ? `<mailto:${campaign.listUnsubscribeMailto}>` : null,
    `<${unsubscribeUrl}>`,
  ]
    .filter(Boolean)
    .join(', ')

  const transporter = getTransporter(ip)
  const info = await transporter.sendMail({
    from: `"${campaign.fromName}" <${campaign.fromEmail}>`,
    to,
    replyTo: campaign.replyTo || undefined,
    subject: personalize(variant.subject, to, input.firstName, unsubscribeUrl),
    html: personalize(variant.bodyHtml, to, input.firstName, unsubscribeUrl),
    text: variant.bodyText ? personalize(variant.bodyText, to, input.firstName, unsubscribeUrl) : undefined,
    headers: {
      'X-Job': jobId,
      ...(ip.vmtaName ? { 'X-virtual-MTA': ip.vmtaName } : {}),
      'List-Unsubscribe': listUnsubscribeValue,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })

  return { jobId, messageId: info.messageId }
}
