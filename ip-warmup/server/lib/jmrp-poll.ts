/**
 * Microsoft JMRP (Junk Mail Reporting Program) complaint ingestion.
 *
 * JMRP sends ARF-format complaint reports to a mailbox you designate at
 * enrollment time (https://postmaster.live.com - part of the same
 * enrollment as SNDS). Rather than a second MX/subdomain pointed directly
 * at PowerMTA (which could parse ARF natively via its
 * <feedback-loop-processor> directive), this polls the SAME Workspace
 * mailbox already used for `marketing.amazonhomepicks.com`'s real MX
 * (set up for bounce/abuse visibility) via IMAP - one mailbox, one place
 * to check, instead of juggling two.
 *
 * Correlation limitation: an ARF report only reliably identifies which
 * send it's about if the complaining mail client preserved the original
 * message's headers (including our `X-Job` header) in the report's
 * embedded message/rfc822 part. If that's stripped (happens with some
 * providers), there's no way to attribute the complaint to a specific
 * IP/send - ComplaintEvent.ipId is required, so those reports are logged
 * and skipped rather than guessed at.
 */
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { createHash } from 'node:crypto'
import { prisma } from './prisma'
import { getIntegrationSetting } from './integration-settings'

export interface JmrpPollResult {
  checked: number
  recorded: number
  skippedUnattributable: number
  skippedDuplicate: number
}

function parseFeedbackReport(text: string): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([\w-]+):\s*(.*)$/)
    if (match) fields[match[1].toLowerCase()] = match[2].trim()
  }
  return fields
}

export async function pollJmrpComplaints(): Promise<JmrpPollResult> {
  const result: JmrpPollResult = { checked: 0, recorded: 0, skippedUnattributable: 0, skippedDuplicate: 0 }

  const [host, portStr, username, password] = await Promise.all([
    getIntegrationSetting('jmrp_imap_host'),
    getIntegrationSetting('jmrp_imap_port'),
    getIntegrationSetting('jmrp_imap_username'),
    getIntegrationSetting('jmrp_imap_password'),
  ])

  if (!host || !username || !password) {
    // Not configured yet - Settings page's JMRP fields are empty. Not an error.
    return result
  }

  const client = new ImapFlow({
    host,
    port: portStr ? Number(portStr) : 993,
    secure: true,
    auth: { user: username, pass: password },
    logger: false,
  })

  await client.connect()
  try {
    const lock = await client.getMailboxLock('INBOX')
    try {
      const uids = await client.search({ seen: false })
      for (const uid of uids) {
        result.checked += 1
        const message = await client.fetchOne(uid, { source: true })
        if (!message || !message.source) continue

        const parsed = await simpleParser(message.source)
        const isArf = parsed.attachments.some((a) => a.contentType === 'message/feedback-report')
        if (!isArf) {
          await client.messageFlagsAdd(uid, ['\\Seen'])
          continue
        }

        const reportPart = parsed.attachments.find((a) => a.contentType === 'message/feedback-report')
        const originalPart = parsed.attachments.find((a) => a.contentType === 'message/rfc822' || a.contentType === 'text/rfc822-headers')

        const reportFields = reportPart ? parseFeedbackReport(reportPart.content.toString('utf8')) : {}
        let jobId: string | null = null
        if (originalPart) {
          const original = await simpleParser(originalPart.content)
          const header = original.headers.get('x-job')
          jobId = typeof header === 'string' ? header : null
        }

        const rawHash = createHash('sha256').update(message.source).digest('hex')

        if (!jobId) {
          result.skippedUnattributable += 1
          await client.messageFlagsAdd(uid, ['\\Seen'])
          continue
        }

        const sendEvent = await prisma.sendEvent.findUnique({ where: { jobId }, select: { id: true, ipId: true } })
        if (!sendEvent) {
          result.skippedUnattributable += 1
          await client.messageFlagsAdd(uid, ['\\Seen'])
          continue
        }

        try {
          await prisma.complaintEvent.create({
            data: {
              sendEventId: sendEvent.id,
              ipId: sendEvent.ipId,
              source: 'microsoft_jmrp',
              raw: reportFields,
              rawHash,
            },
          })
          result.recorded += 1
        } catch {
          result.skippedDuplicate += 1 // unique rawHash violation - already ingested
        }

        await client.messageFlagsAdd(uid, ['\\Seen'])
      }
    } finally {
      lock.release()
    }
  } finally {
    await client.logout()
  }

  return result
}
