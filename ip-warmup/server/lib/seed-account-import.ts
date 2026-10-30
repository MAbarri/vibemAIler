/**
 * Parses bulk seed-account CSV uploads: `email,username,display_name,password`,
 * one per line, optional header row, blank lines ignored - exactly
 * vibemAIler's existing sender-credential CSV format (server/utils/csv.ts's
 * parseCredentials there), since the user's ~4,000-mailbox list already
 * exists in that shape. `display_name` is parsed but currently unused by
 * SeedAccount (no column for it yet) - kept so the same CSV file can be used
 * as-is without stripping a column.
 */
export interface ParsedSeedAccount {
  email: string
  username: string
  password: string
}

/** Same "non-whitespace login" check as vibemAIler's CREDENTIAL_LOGIN_RE -
 *  a plain, non-email-shaped username is valid here too. */
const LOGIN_RE = /^\S+$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function splitLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      inQuotes = !inQuotes
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  return out
}

export function parseSeedAccountCsv(csv: string): ParsedSeedAccount[] {
  const rows: ParsedSeedAccount[] = []
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const seen = new Set<string>()

  for (const line of lines) {
    const cols = splitLine(line)
    if (cols.length < 4) continue
    const emailRaw = cols[0] || ''
    const username = cols[1] || ''
    const password = cols[3] || ''
    const email = emailRaw.toLowerCase()

    // EMAIL_RE already rejects a literal "email,username,..." header row
    // (no "@"), unlike vibemAIler's looser CREDENTIAL_LOGIN_RE which needs
    // an explicit guard for it - address is a real mailbox here, always
    // email-shaped.
    if (!EMAIL_RE.test(email) || !LOGIN_RE.test(username) || !password) continue
    if (seen.has(email)) continue
    seen.add(email)

    rows.push({ email, username, password })
  }

  return rows
}
