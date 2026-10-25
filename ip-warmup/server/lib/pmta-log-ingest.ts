/**
 * Ingests PowerMTA accounting-log lines pushed from the shipper script
 * running on the PMTA box (scripts/pmta-log-shipper.sh via cron) into
 * bounce_events / send_events.deliveredAt - see server/api/ingest/pmta-log.post.ts
 * for the HTTP endpoint this is called from.
 *
 * Push, not pull: ip-warmup's app server and the PowerMTA box are
 * different machines, so there's no local filesystem to tail. The
 * shipper does its own file-rotation-aware tailing and just POSTs new
 * raw lines here, batched.
 *
 * Every row on this box (not just our IP's) goes through the same
 * accounting files - vmta is how we tell our own sends apart from the
 * 22,611 pre-existing unrelated relay accounts (silently skipped, not an
 * error - see IpPool.vmtaName).
 */
import { createHash } from 'node:crypto'
import { prisma } from './prisma'
import { parseAccountingLine, classifyBounceType, isDelivery, type AccountingRecord } from './powermta-log'

export const PMTA_ACCT_HEADER = ['type', 'bounceCat', 'vmta', 'jobId', 'envId', 'dsnDiag']

export type PmtaLogSource = 'bounces' | 'delivered' | 'deffered'

export interface IngestResult {
  received: number
  delivered: number
  bounced: number
  skippedUnknownVmta: number
  skippedDuplicate: number
}

function rawHashFor(source: PmtaLogSource, line: string): string {
  return createHash('sha256').update(`${source}:${line}`).digest('hex')
}

export async function ingestPmtaLogLines(source: PmtaLogSource, lines: string[]): Promise<IngestResult> {
  const result: IngestResult = { received: lines.length, delivered: 0, bounced: 0, skippedUnknownVmta: 0, skippedDuplicate: 0 }
  if (lines.length === 0) return result

  const ips = await prisma.ipPool.findMany({ where: { vmtaName: { not: null } }, select: { id: true, vmtaName: true } })
  const ipByVmta = new Map(ips.map((ip) => [ip.vmtaName!, ip.id]))

  const bounceRows: {
    ipId: number
    bounceType: 'hard' | 'soft' | 'block' | 'deferral' | 'spamtrap_suspected'
    reason: string
    vmta: string
    rawHash: string
    sendEventId: bigint | null
  }[] = []
  const deliveries: { jobId: string }[] = []

  for (const line of lines) {
    if (!line.trim()) continue
    const record: AccountingRecord = parseAccountingLine(PMTA_ACCT_HEADER, line)
    const ipId = ipByVmta.get(record.vmta)
    if (!ipId) {
      result.skippedUnknownVmta += 1
      continue
    }

    if (isDelivery(record)) {
      if (record.jobId) deliveries.push({ jobId: record.jobId })
      continue
    }

    const bounceType = classifyBounceType(record)
    if (!bounceType) continue

    let sendEventId: bigint | null = null
    if (record.jobId) {
      const sendEvent = await prisma.sendEvent.findUnique({ where: { jobId: record.jobId }, select: { id: true } })
      sendEventId = sendEvent?.id ?? null
    }

    bounceRows.push({
      ipId,
      bounceType,
      reason: record.dsnDiag,
      vmta: record.vmta,
      rawHash: rawHashFor(source, line),
      sendEventId,
    })
  }

  if (bounceRows.length > 0) {
    const inserted = await prisma.bounceEvent.createMany({ data: bounceRows, skipDuplicates: true })
    result.bounced = inserted.count
    result.skippedDuplicate += bounceRows.length - inserted.count
  }

  for (const d of deliveries) {
    const updated = await prisma.sendEvent.updateMany({
      where: { jobId: d.jobId, deliveredAt: null },
      data: { deliveredAt: new Date() },
    })
    result.delivered += updated.count
  }

  return result
}
