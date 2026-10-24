import { prisma } from '../../lib/prisma'

/** Known settings the Settings page renders, even before any have been saved. */
const KNOWN_KEYS = [
  { key: 'google_postmaster_service_account', label: 'Google Postmaster Tools service account (JSON)', isSecret: true },
  { key: 'microsoft_snds_api_key', label: 'Microsoft SNDS API key', isSecret: true },
  { key: 'powermta_accounting_log_path', label: 'PowerMTA accounting log path', isSecret: false },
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
