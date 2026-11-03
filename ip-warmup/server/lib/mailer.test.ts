import { describe, expect, it, beforeAll } from 'vitest'
import { buildUnsubscribeToken, verifyUnsubscribeToken, buildUnsubscribeUrl, pickVariant, isIpSendable, personalize } from './mailer'

beforeAll(() => {
  process.env.ENCRYPTION_KEY = 'dGVzdC1rZXktZm9yLXVuaXQtdGVzdHMtMzJieXRlcyE='
})

describe('unsubscribe token', () => {
  it('verifies a token built for the same jobId/email', () => {
    const token = buildUnsubscribeToken('job-1', 'user@example.com')
    expect(verifyUnsubscribeToken(token, 'job-1', 'user@example.com')).toBe(true)
  })

  it('is case-insensitive on the email', () => {
    const token = buildUnsubscribeToken('job-1', 'User@Example.com')
    expect(verifyUnsubscribeToken(token, 'job-1', 'user@example.com')).toBe(true)
  })

  it('rejects a token for a different jobId', () => {
    const token = buildUnsubscribeToken('job-1', 'user@example.com')
    expect(verifyUnsubscribeToken(token, 'job-2', 'user@example.com')).toBe(false)
  })

  it('rejects a token for a different email', () => {
    const token = buildUnsubscribeToken('job-1', 'user@example.com')
    expect(verifyUnsubscribeToken(token, 'job-1', 'someone-else@example.com')).toBe(false)
  })

  it('rejects a garbage token without throwing', () => {
    expect(verifyUnsubscribeToken('not-a-real-token', 'job-1', 'user@example.com')).toBe(false)
  })

  it('builds a URL containing the job id, email, and a valid token', () => {
    const url = buildUnsubscribeUrl('https://warmup.example.com/', 'job-1', 'user@example.com')
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://warmup.example.com/api/public/unsubscribe')
    expect(parsed.searchParams.get('job')).toBe('job-1')
    expect(parsed.searchParams.get('email')).toBe('user@example.com')
    expect(verifyUnsubscribeToken(parsed.searchParams.get('token')!, 'job-1', 'user@example.com')).toBe(true)
  })
})

describe('isIpSendable', () => {
  it('is false when any SMTP field is missing', () => {
    expect(isIpSendable({ id: 1, smtpHost: null, smtpPort: null, smtpUsername: null, smtpPasswordEncrypted: null })).toBe(false)
    expect(isIpSendable({ id: 1, smtpHost: 'h', smtpPort: 2525, smtpUsername: 'u', smtpPasswordEncrypted: null })).toBe(false)
  })

  it('is true when every SMTP field is set', () => {
    expect(
      isIpSendable({ id: 1, smtpHost: 'h', smtpPort: 2525, smtpUsername: 'u', smtpPasswordEncrypted: 'enc' }),
    ).toBe(true)
  })
})

describe('personalize', () => {
  it('substitutes first_name, falling back to "there" when absent', () => {
    expect(personalize('Hi {{first_name}}!', 'a@b.com', 'Alice')).toBe('Hi Alice!')
    expect(personalize('Hi {{ first_name }}!', 'a@b.com', null)).toBe('Hi there!')
    expect(personalize('Hi {{first_name}}!', 'a@b.com', '   ')).toBe('Hi there!')
  })

  it('substitutes email', () => {
    expect(personalize('You are {{email}}', 'a@b.com')).toBe('You are a@b.com')
  })

  it('substitutes unsubscribe_url when provided, blank when not', () => {
    expect(personalize('Bye {{unsubscribe_url}}', 'a@b.com', null, 'https://x.test/u')).toBe('Bye https://x.test/u')
    expect(personalize('Bye {{unsubscribe_url}}', 'a@b.com')).toBe('Bye ')
  })

  it('is case-insensitive and tolerates internal whitespace in placeholders', () => {
    expect(personalize('{{ FIRST_NAME }} {{Email}} {{unsubscribe_url}}', 'a@b.com', 'Bo', 'u')).toBe('Bo a@b.com u')
  })
})

describe('pickVariant', () => {
  const campaign = {
    subject: 'Subject A',
    subjectVariants: ['Subject B', 'Subject C'],
    bodyHtml: '<p>A</p>',
    bodyHtmlVariants: ['<p>B</p>', '<p>C</p>'],
    bodyText: 'Text A',
    bodyTextVariants: ['Text B', 'Text C'],
  }

  it('round-robins through variants in lockstep', () => {
    expect(pickVariant(campaign, 0)).toEqual({ subject: 'Subject A', bodyHtml: '<p>A</p>', bodyText: 'Text A' })
    expect(pickVariant(campaign, 1)).toEqual({ subject: 'Subject B', bodyHtml: '<p>B</p>', bodyText: 'Text B' })
    expect(pickVariant(campaign, 2)).toEqual({ subject: 'Subject C', bodyHtml: '<p>C</p>', bodyText: 'Text C' })
    expect(pickVariant(campaign, 3)).toEqual({ subject: 'Subject A', bodyHtml: '<p>A</p>', bodyText: 'Text A' })
  })

  it('handles a campaign with no extra variants', () => {
    const single = { subject: 'Only', subjectVariants: [], bodyHtml: '<p>only</p>', bodyHtmlVariants: [], bodyText: null, bodyTextVariants: [] }
    expect(pickVariant(single, 5)).toEqual({ subject: 'Only', bodyHtml: '<p>only</p>', bodyText: '' })
  })
})
