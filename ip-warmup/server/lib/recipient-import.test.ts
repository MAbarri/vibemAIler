import { describe, expect, it } from 'vitest'
import { parseRecipientCsv } from './recipient-import'

describe('parseRecipientCsv', () => {
  it('parses email + first name', () => {
    const rows = parseRecipientCsv('user@example.com,Alice\nother@example.com,Bob')
    expect(rows).toEqual([
      { email: 'user@example.com', firstName: 'Alice' },
      { email: 'other@example.com', firstName: 'Bob' },
    ])
  })

  it('allows email-only rows', () => {
    const rows = parseRecipientCsv('user@example.com')
    expect(rows).toEqual([{ email: 'user@example.com', firstName: null }])
  })

  it('skips a header row', () => {
    const rows = parseRecipientCsv('email,first_name\nuser@example.com,Alice')
    expect(rows).toEqual([{ email: 'user@example.com', firstName: 'Alice' }])
  })

  it('lowercases emails and dedupes', () => {
    const rows = parseRecipientCsv('User@Example.com,Alice\nuser@example.com,Alice Again')
    expect(rows).toEqual([{ email: 'user@example.com', firstName: 'Alice' }])
  })

  it('ignores blank lines', () => {
    const rows = parseRecipientCsv('user@example.com,Alice\n\n\n')
    expect(rows).toHaveLength(1)
  })

  it('skips malformed rows without an @ in the email', () => {
    const rows = parseRecipientCsv('not-an-email,Alice\nuser@example.com,Bob')
    expect(rows).toEqual([{ email: 'user@example.com', firstName: 'Bob' }])
  })
})
