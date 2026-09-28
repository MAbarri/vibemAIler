import { scanAllMtaServerBounces } from '../utils/pmtaBounceScanner'

// Long-lived-process background job (same architecture as the campaign
// engine — this app is deliberately not serverless, see the README). Polls
// every installed MtaServer's PMTA bounce logs on an interval and applies a
// self-healing cooldown (see credentialHealth.ts) to any SenderCredential
// whose vmta reports a `quota-issues` bounce (e.g. Gmail's daily sending
// limit) — these never surface as a synchronous send failure the way a
// direct-SMTP error does, since PMTA accepts messages for injection
// immediately and delivers/bounces asynchronously.
const POLL_INTERVAL_MS = 15 * 60 * 1000
// Small delay after boot rather than scanning immediately — avoids piling
// this onto whatever else happens during server startup, while still not
// waiting a full 15 minutes after a fresh deploy/restart.
const INITIAL_DELAY_MS = 30 * 1000

export default defineNitroPlugin(() => {
  const runScan = () => {
    scanAllMtaServerBounces().catch((err) => {
      console.error('[pmtaBounceScanner] scan failed:', err)
    })
  }

  setTimeout(runScan, INITIAL_DELAY_MS)
  setInterval(runScan, POLL_INTERVAL_MS)
})
