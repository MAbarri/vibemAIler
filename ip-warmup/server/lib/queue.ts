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

/** Ingests the PowerMTA accounting log into bounce_events/send_events. */
export const logIngestQueue = new Queue('log-ingest', { connection: redisConnection })

/** Polls seed mailboxes (Gmail/Outlook) for inbox vs spam placement. */
export const seedPollQueue = new Queue('seed-poll', { connection: redisConnection })

/** Dispatches a campaign's recipients to PowerMTA respecting daily quotas. */
export const campaignDispatchQueue = new Queue('campaign-dispatch', { connection: redisConnection })
