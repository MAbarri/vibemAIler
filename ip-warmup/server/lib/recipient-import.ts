/**
 * Parses recipient list CSV uploads: `email,first_name` (first_name
 * optional), one per line, optional header row, blank lines ignored.
 */
export interface ParsedRecipient {
  email: string
  firstName: string | null
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function parseRecipientCsv(csv: string): ParsedRecipient[] {
  const rows: ParsedRecipient[] = []
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const seen = new Set<string>()

  for (const line of lines) {
    const [emailRaw, firstNameRaw] = line.split(',').map((s) => s?.trim())
    const email = (emailRaw || '').toLowerCase()
    if (!EMAIL_RE.test(email)) continue // skips a header row like "email,first_name"
    if (seen.has(email)) continue
    seen.add(email)

    rows.push({ email, firstName: firstNameRaw || null })
  }

  return rows
}
