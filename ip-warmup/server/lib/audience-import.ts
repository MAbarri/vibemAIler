/**
 * Turns "in-app activity recency" (recent login/purchase from the client's
 * own app - IP_WARMUP_PLAN.md section 5) into the engagement_proxy tiers
 * used for audience selection, in the absence of real email engagement
 * history from SES.
 *
 * Tier 1: active in the last 30 days. Tier 2: last 90 days. Tier 3: older/unknown.
 */
export interface ParsedAudienceRow {
  recipient: string
  lastAppActivityAt: Date | null
  tier: number
}

export function computeTier(lastActivity: Date | null, now: Date = new Date()): number {
  if (!lastActivity) return 3
  const days = (now.getTime() - lastActivity.getTime()) / (1000 * 60 * 60 * 24)
  if (days <= 30) return 1
  if (days <= 90) return 2
  return 3
}

/**
 * Parses CSV text of the form `email,YYYY-MM-DD` (one per line, optional
 * header row, blank lines ignored). The date column is optional - a
 * missing/unparseable date falls back to tier 3.
 */
export function parseAudienceCsv(csv: string, now: Date = new Date()): ParsedAudienceRow[] {
  const rows: ParsedAudienceRow[] = []
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

  for (const line of lines) {
    const [emailRaw, dateRaw] = line.split(',').map((s) => s?.trim())
    if (!emailRaw || !emailRaw.includes('@')) continue // skips a header row like "email,last_activity"

    const date = dateRaw ? new Date(dateRaw) : null
    const lastAppActivityAt = date && !Number.isNaN(date.getTime()) ? date : null

    rows.push({
      recipient: emailRaw.toLowerCase(),
      lastAppActivityAt,
      tier: computeTier(lastAppActivityAt, now),
    })
  }

  return rows
}
