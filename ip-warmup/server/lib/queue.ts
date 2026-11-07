import { Queue } from 'bullmq'
import IORedis from 'ioredis'

const globalForRedis = globalThis as unknown as { redisConnection?: IORedis }

export const redisConnection =
  globalForRedis.redisConnection ??
  new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
    maxRetriesPerRequest: null,
  })

if (process.env.NODE_ENV !== 'production') {
  globalForRedis.redisConnection = redisConnection
}

/** Daily job: compute next day's per-IP/per-ISP targets (ramp-schedule + decision-engine). */
export const rampSchedulerQueue = new Queue('ramp-scheduler', { connection: redisConnection })

/**
 * Historically reserved for ingesting the PowerMTA accounting log, but
 * ingestion ended up push-based instead (server/api/ingest/pmta-log.post.ts
 * is called directly by scripts/pmta-log-shipper.sh, synchronously) since
 * the PMTA box is a different machine with no local filesystem to tail.
 * Left declared, unused, in case a future queued-retry path wants it.
 */
export const logIngestQueue = new Queue('log-ingest', { connection: redisConnection })

/** Sends a probe message to a rotating sample of seed accounts, counting
 *  against the daily ramp quota same as a real campaign send (server/jobs/seed-probe.ts). */
export const seedProbeQueue = new Queue('seed-probe', { connection: redisConnection })

/** Concurrency-limited IMAP poll of seed mailboxes (Gmail/Outlook) for
 *  inbox vs spam placement of the probe sends above (server/jobs/seed-placement-poll.ts). */
export const seedPollQueue = new Queue('seed-poll', { connection: redisConnection })

/** Dispatches a campaign's recipients to PowerMTA respecting daily quotas. */
export const campaignDispatchQueue = new Queue('campaign-dispatch', { connection: redisConnection })

/** Polls Google Postmaster Tools / Microsoft SNDS / JMRP mailbox on a schedule. */
export const reputationPollQueue = new Queue('reputation-poll', { connection: redisConnection })

/** Re-runs SPF/DKIM/DMARC/PTR/blacklist checks for all domains/IPs on a
 *  schedule (server/jobs/dns-health.ts) - previously manual-button-only,
 *  which let a single stale/bad DnsCheckRun row sit indefinitely and keep
 *  being read as current by the ramp-scheduler's blacklistHit signal. */
export const dnsHealthQueue = new Queue('dns-health', { connection: redisConnection })
