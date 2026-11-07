/**
 * BullMQ workers + repeatable job registration, started once per server
 * process via server/plugins/start-workers.ts. Runs in the same process
 * as the HTTP server (one systemd service, matching how this app is
 * deployed) rather than a separate worker process - simplest thing that
 * works at this scale.
 */
import { Worker } from 'bullmq'
import {
  redisConnection,
  rampSchedulerQueue,
  campaignDispatchQueue,
  reputationPollQueue,
  seedProbeQueue,
  seedPollQueue,
  dnsHealthQueue,
} from './queue'
import { prisma } from './prisma'
import { planNextDay } from '../jobs/ramp-scheduler'
import { dispatchCampaignBatch } from '../jobs/campaign-dispatch'
import { pollReputationSignals } from './reputation-poll'
import { runSeedProbe } from '../jobs/seed-probe'
import { pollSeedPlacements } from '../jobs/seed-placement-poll'
import { runDnsHealthChecks } from '../jobs/dns-health'

const globalForWorkers = globalThis as unknown as { ipWarmupWorkersStarted?: boolean }

/** Every warming/steady-state IP gets its day re-planned once daily. */
async function runRampSchedulerForAllIps() {
  const ips = await prisma.ipPool.findMany({
    where: { status: { in: ['warming', 'steady_state'] } },
    select: { id: true, ipAddress: true },
  })
  for (const ip of ips) {
    try {
      await planNextDay(ip.id)
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[worker:ramp-scheduler] planNextDay failed for IP ${ip.ipAddress} (${ip.id}):`, err)
    }
  }
}

/** Every draft/active campaign gets a dispatch pass - a no-op once today's quota is exhausted. */
async function runDispatchForAllCampaigns() {
  const campaigns = await prisma.campaign.findMany({
    where: { status: { in: ['draft', 'active'] } },
    select: { id: true, name: true },
  })
  for (const campaign of campaigns) {
    try {
      await dispatchCampaignBatch(campaign.id)
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[worker:campaign-dispatch] dispatch failed for campaign ${campaign.name} (${campaign.id}):`, err)
    }
  }
}

export async function startWorkers() {
  if (globalForWorkers.ipWarmupWorkersStarted) return
  globalForWorkers.ipWarmupWorkersStarted = true

  new Worker('ramp-scheduler', runRampSchedulerForAllIps, { connection: redisConnection })
  new Worker('campaign-dispatch', runDispatchForAllCampaigns, { connection: redisConnection })
  new Worker('reputation-poll', pollReputationSignals, { connection: redisConnection })
  new Worker('seed-probe', runSeedProbe, { connection: redisConnection })
  new Worker('seed-poll', pollSeedPlacements, { connection: redisConnection })
  new Worker('dns-health', runDnsHealthChecks, { connection: redisConnection })

  // Repeat registration is idempotent (BullMQ keys repeatable jobs by name +
  // pattern/every, so re-adding the same one on every process start is a no-op).
  await rampSchedulerQueue.add('daily', {}, { repeat: { pattern: '5 0 * * *', tz: 'UTC' } })
  await campaignDispatchQueue.add('periodic', {}, { repeat: { every: 10 * 60 * 1000 } })
  await reputationPollQueue.add('periodic', {}, { repeat: { every: 60 * 60 * 1000 } })
  // Independent scheduled probe (locked decision - not piggybacked on
  // campaign dispatch): every 4h by default.
  await seedProbeQueue.add('periodic', {}, { repeat: { every: 4 * 60 * 60 * 1000 } })
  // Offset after probe sends to give mail time to land before checking.
  await seedPollQueue.add('periodic', {}, { repeat: { every: 20 * 60 * 1000 } })
  // Keeps the ramp-scheduler's blacklistHit signal from reading a stale
  // reading indefinitely (previously manual-button-only - see dns-health.ts).
  await dnsHealthQueue.add('periodic', {}, { repeat: { every: 4 * 60 * 60 * 1000 } })
}
