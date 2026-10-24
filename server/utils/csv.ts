export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Looser check used for sender credential logins (see parseCredentials below) -
 *  just "non-empty, no whitespace" rather than requiring email shape. */
const CREDENTIAL_LOGIN_RE = /^\S+$/

/** Splits a CSV line respecting simple double-quoted fields. */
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

function rawLines(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0)
}

/** Parses a "one email per line" (optionally with extra columns) CSV. Skips an optional header row. */
export function parseEmailList(content: string): string[] {
  const emails: string[] = []
  for (const line of rawLines(content)) {
    const [first] = splitLine(line)
    const email = (first || '').replace(/^["']|["']$/g, '')
    if (!EMAIL_RE.test(email)) continue // skips header rows like "email"
    emails.push(email)
  }
  return emails
}

export interface ParsedRecipient {
  email: string
  name?: string
}

/** Parses an "email,name" (name column optional) recipients CSV. Skips an
 * optional header row. Column order matches parseCredentials' precedent of
 * reading fixed positional columns rather than requiring a header. */
export function parseRecipients(content: string): ParsedRecipient[] {
  const recipients: ParsedRecipient[] = []
  for (const line of rawLines(content)) {
    const cols = splitLine(line)
    const email = (cols[0] || '').replace(/^["']|["']$/g, '')
    if (!EMAIL_RE.test(email)) continue // skips header rows like "email,name"
    const name = (cols[1] || '').replace(/^["']|["']$/g, '').trim()
    recipients.push(name ? { email, name } : { email })
  }
  return recipients
}

export interface ParsedCredential {
  email: string
  username: string
  displayName: string
  password: string
}

/** Parses an "email,username,display_name,password" credentials CSV. Skips an optional header row.
 *  The first column is historically "email" since providers like Gmail require the full mailbox
 *  address as the SMTP AUTH login - but it isn't required to be email-shaped: some self-hosted
 *  MTAs (e.g. PowerMTA's <smtp-user> directive) use a plain token instead and reject '@' outright,
 *  so this only requires a non-empty, whitespace-free login rather than enforcing email shape. */
export function parseCredentials(content: string): ParsedCredential[] {
  const creds: ParsedCredential[] = []
  for (const line of rawLines(content)) {
    const cols = splitLine(line)
    if (cols.length < 4) continue
    const email = cols[0] || ''
    const username = cols[1] || ''
    const displayName = cols[2] || ''
    const password = cols[3] || ''
    if (!CREDENTIAL_LOGIN_RE.test(email) || !username || !password) continue
    // A literal "email,username,display_name,password" header row would otherwise now pass
    // the check above (it's non-empty and whitespace-free) - this used to be filtered out for
    // free back when "email" had to look like an actual email address. Guard for it explicitly.
    if (email.toLowerCase() === 'email' && username.toLowerCase() === 'username' && password.toLowerCase() === 'password') continue
    creds.push({ email, username, displayName, password })
  }
  return creds
}

/** Splits an array into fixed-size chunks, for batched DB inserts. */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }
  return out
}

/** Builds a CSV string from rows, quoting every field with JSON.stringify-style escaping. */
export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => JSON.stringify(v ?? '')
  const lines = [columns.join(','), ...rows.map(r => columns.map(c => esc(r[c])).join(','))]
  return lines.join('\n')
}
