import { prisma } from '../../lib/prisma'

/** Known settings the Settings page renders, even before any have been saved. */
const KNOWN_KEYS = [
  { key: 'powermta_accounting_log_path', label: 'PowerMTA accounting log path', isSecret: false },
  // Google Postmaster Tools / Microsoft SNDS moved to a real OAuth connect
  // flow (server/api/oauth/*, Settings page's "Connect" buttons) - neither
  // API supports a simple pasted key/service-account JSON, confirmed
  // against their own docs. See server/lib/oauth-tokens.ts.
  { key: 'jmrp_imap_host', label: 'JMRP complaint mailbox - IMAP host', isSecret: false },
  { key: 'jmrp_imap_port', label: 'JMRP complaint mailbox - IMAP port', isSecret: false },
  { key: 'jmrp_imap_username', label: 'JMRP complaint mailbox - username', isSecret: false },
  { key: 'jmrp_imap_password', label: 'JMRP complaint mailbox - password', isSecret: true },
  // Phase E - seed probe (server/jobs/seed-probe.ts) and placement poll
  // (server/jobs/seed-placement-poll.ts) tuning.
  { key: 'seed_probe_from_name', label: 'Seed probe - From name', isSecret: false },
  { key: 'seed_probe_from_email', label: 'Seed probe - From email', isSecret: false },
  { key: 'seed_probe_sample_size', label: 'Seed probe - sample size per cycle (default 50)', isSecret: false },
  { key: 'seed_poll_concurrency', label: 'Seed placement poll - concurrent IMAP connections (default 15)', isSecret: false },
  {
    key: 'seed_spam_correction_grace_minutes',
    label: 'Seed spam placement - grace period before an uncorrected spam hit counts toward pausing (minutes, default 60)',
    isSecret: false,
  },
] as const

export default defineEventHandler(async () => {
  const settings = await prisma.integrationSetting.findMany()
  const byKey = new Map(settings.map((s) => [s.key, s]))

  return KNOWN_KEYS.map(({ key, label, isSecret }) => {
    const existing = byKey.get(key)
    return {
      key,
      label,
      isSecret,
      configured: Boolean(existing),
      // Only non-secret values are safe to echo back for editing convenience.
      value: !isSecret ? existing?.value ?? '' : '',
      updatedAt: existing?.updatedAt ?? null,
    }
  })
})
