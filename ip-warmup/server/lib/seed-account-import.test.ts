import { describe, expect, it } from 'vitest'
import { parseSeedAccountCsv } from './seed-account-import'

describe('parseSeedAccountCsv', () => {
  it('parses the 4-column email,username,display_name,password format', () => {
    const rows = parseSeedAccountCsv('seed1@clientworkspace.example,seed1@clientworkspace.example,Seed One,hunter2')
    expect(rows).toEqual([
      { email: 'seed1@clientworkspace.example', username: 'seed1@clientworkspace.example', password: 'hunter2' },
    ])
  })

  it('skips a header row', () => {
    const rows = parseSeedAccountCsv(
      'email,username,display_name,password\nseed1@clientworkspace.example,seed1@clientworkspace.example,Seed One,hunter2',
    )
    expect(rows).toHaveLength(1)
  })

  it('lowercases the email and dedupes by it', () => {
    const rows = parseSeedAccountCsv(
      'Seed1@Clientworkspace.example,Seed1@Clientworkspace.example,Seed One,hunter2\nseed1@clientworkspace.example,seed1@clientworkspace.example,Seed One Again,hunter3',
    )
    expect(rows).toEqual([
      { email: 'seed1@clientworkspace.example', username: 'Seed1@Clientworkspace.example', password: 'hunter2' },
    ])
  })

  it('ignores blank lines', () => {
    const rows = parseSeedAccountCsv('seed1@clientworkspace.example,seed1@clientworkspace.example,Seed One,hunter2\n\n\n')
    expect(rows).toHaveLength(1)
  })

  it('skips rows with fewer than 4 columns', () => {
    const rows = parseSeedAccountCsv('seed1@clientworkspace.example,seed1@clientworkspace.example,Seed One')
    expect(rows).toHaveLength(0)
  })

  it('skips rows with a malformed email', () => {
    const rows = parseSeedAccountCsv(
      'not-an-email,not-an-email,Seed One,hunter2\nseed2@clientworkspace.example,seed2@clientworkspace.example,Seed Two,hunter3',
    )
    expect(rows).toEqual([
      { email: 'seed2@clientworkspace.example', username: 'seed2@clientworkspace.example', password: 'hunter3' },
    ])
  })

  it('skips rows with an empty password', () => {
    const rows = parseSeedAccountCsv('seed1@clientworkspace.example,seed1@clientworkspace.example,Seed One,')
    expect(rows).toHaveLength(0)
  })

  it('allows a non-email-shaped username', () => {
    const rows = parseSeedAccountCsv('seed1@clientworkspace.example,seed1,Seed One,hunter2')
    expect(rows).toEqual([{ email: 'seed1@clientworkspace.example', username: 'seed1', password: 'hunter2' }])
  })
})
