import { NodeSSH } from 'node-ssh'
import { recordCredentialFailure } from './credentialHealth'

// See server/api/mta-servers/[id]/logs.get.ts for the human-facing viewer
// this mirrors — same bounce CSV location/format, but this runs
// unattended on a timer and acts on `quota-issues` bounces instead of just
// displaying them. PMTA accepts a message for injection immediately (see
// campaignEngine.ts's `sendVia: 'mta'` path), so a real delivery failure
// like Gmail's daily-quota bounce is only ever visible here, asynchronously
// — it never throws synchronously the way a direct SMTP send failure does.
const BOUNCES_DIR = '/etc/pmta/bounces'
// Only used for a server's very first scan (lastBounceScanAt is null) —
// every scan after that uses the server's own bookmark instead, so this is
// just "how far back to look the first time", not a rolling window.
const INITIAL_LOOKBACK = '-24 hours'
// Safety valve against an unexpectedly huge backlog (e.g. a server that
// went unscanned for a long time) — processes oldest-first up to this many
// lines per scan; any remainder is picked up on the next scan instead of
// blocking this one indefinitely.
const LINE_LIMIT = 20000

const QUOTA_BOUNCE_CATEGORIES = new Set(['quota-issues'])

function toFindTimeArg(since: Date | null): string {
  if (!since) return INITIAL_LOOKBACK
  return `@${Math.floor(since.getTime() / 1000)}`
}

interface ParsedBounceLine {
  type: string
  bounceCat: string
  vmta: string
  dsnDiag: string
}

/** PMTA's accounting CSVs aren't quote-escaped, so a naive full-line
 * `split(',')` isn't safe — `dsnDiag` (the last declared field) can itself
 * contain commas (see pmta_accounting.conf's own comment on this). Only the
 * first 5 comma-separated values are real columns
 * (type,bounceCat,vmta,jobId,envId); everything after that is rejoined
 * back into dsnDiag. */
function parseBounceLine(line: string): ParsedBounceLine | null {
  const parts = line.split(',')
  if (parts.length < 5) return null
  const [type, bounceCat, vmta] = parts
  if (!type || !bounceCat) return null
  const dsnDiag = parts.slice(5).join(',').trim()
  return { type: type.trim(), bounceCat: bounceCat.trim(), vmta: (vmta || '').trim(), dsnDiag }
}

/** Scans one installed MtaServer's bounce logs since its last scan,
 * applying a credential cooldown (see credentialHealth.ts) for every
 * `quota-issues` bounce whose vmta maps to a known SenderCredential.
 * Best-effort per-server — a connection failure or bad command here logs
 * and returns rather than throwing, so one broken server doesn't stop the
 * scan of every other one. */
export async function scanMtaServerBounces(serverId: number): Promise<{ scanned: boolean, quotaHits: number }> {
  const server = await prisma.mtaServer.findUnique({ where: { id: serverId } })
  if (!server || server.status !== 'installed') return { scanned: false, quotaHits: 0 }

  const scanStartedAt = new Date()
  const timeArg = toFindTimeArg(server.lastBounceScanAt)
  const command = `find ${BOUNCES_DIR} -maxdepth 2 -name '*.csv' -newermt '${timeArg}' -printf '%T@ %p\\n' 2>/dev/null `
    + `| sort -n | cut -d' ' -f2- | xargs -r cat 2>/dev/null | grep -v '^type,' | head -n ${LINE_LIMIT}`

  const ssh = new NodeSSH()
  let quotaHits = 0
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    const result = await ssh.execCommand(command)
    if (result.code !== 0) {
      console.error(`[pmtaBounceScanner] server #${serverId} (${server.name}): command failed (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}`)
      return { scanned: false, quotaHits: 0 }
    }

    const lines = result.stdout.length ? result.stdout.split('\n').map(l => l.replace(/\r$/, '')).filter(Boolean) : []

    // Cache vmta name -> senderCredentialId lookups within this one scan —
    // the same vmta typically recurs across many bounce lines in a row.
    const credentialIdByVmta = new Map<string, number | null>()

    for (const line of lines) {
      const parsed = parseBounceLine(line)
      if (!parsed) continue
      if (parsed.type !== 'b') continue // only terminal bounces (b.csv records), not deferrals/deliveries
      if (!QUOTA_BOUNCE_CATEGORIES.has(parsed.bounceCat.toLowerCase())) continue
      if (!parsed.vmta) continue

      let credentialId = credentialIdByVmta.get(parsed.vmta)
      if (credentialId === undefined) {
        const vmta = await prisma.mtaVmta.findFirst({
          where: { mtaServerId: serverId, name: parsed.vmta },
          select: { senderCredentialId: true, senderCredential: { select: { banned: true } } }
        })
        credentialId = vmta?.senderCredentialId && !vmta.senderCredential?.banned ? vmta.senderCredentialId : null
        credentialIdByVmta.set(parsed.vmta, credentialId)
      }
      if (!credentialId) continue

      await recordCredentialFailure(credentialId, 'quota', parsed.dsnDiag || 'PMTA reported a quota-issues bounce')
      quotaHits++
    }

    // Bookmark the moment the scan STARTED (not finished) — conservative,
    // so a bounce written mid-scan is simply re-seen (and re-processed,
    // harmlessly — recordCredentialFailure is idempotent-ish, it just
    // escalates the backoff a bit further) on the next scan rather than
    // silently skipped.
    await prisma.mtaServer.update({ where: { id: serverId }, data: { lastBounceScanAt: scanStartedAt } })
    return { scanned: true, quotaHits }
  } catch (err) {
    console.error(`[pmtaBounceScanner] server #${serverId} (${server.name}): scan error:`, err)
    return { scanned: false, quotaHits: 0 }
  } finally {
    ssh.dispose()
  }
}

/** Scans every installed MtaServer, one at a time is NOT required — run
 * concurrently via allSettled so a slow/unreachable server doesn't delay
 * the others. */
export async function scanAllMtaServerBounces(): Promise<void> {
  const servers = await prisma.mtaServer.findMany({ where: { status: 'installed' }, select: { id: true } })
  if (servers.length === 0) return

  const results = await Promise.allSettled(servers.map(s => scanMtaServerBounces(s.id)))
  const totalQuotaHits = results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? r.value.quotaHits : 0), 0)
  if (totalQuotaHits > 0) {
    console.log(`[pmtaBounceScanner] applied cooldowns for ${totalQuotaHits} quota-issues bounce(s) across ${servers.length} server(s)`)
  }
}
