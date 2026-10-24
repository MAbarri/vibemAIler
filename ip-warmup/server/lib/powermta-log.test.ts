import { describe, expect, it } from 'vitest'
import {
  classifyBounceType,
  isComplaint,
  isDelivery,
  isSpamtrapSuspected,
  parseAccountingLine,
} from './powermta-log'

const header = [
  'type',
  'timeLogged',
  'orig',
  'rcpt',
  'dsnAction',
  'dsnStatus',
  'dsnDiag',
  'dsnMta',
  'vmta',
  'jobId',
]

describe('powermta-log parser', () => {
  it('parses a delivered record', () => {
    const line = 'd,2025-01-01T00:00:01,sender@client.com,user@gmail.com,delivered,2.0.0,"250 OK",mx.gmail.com,vmta1,job-1'
    const record = parseAccountingLine(header, line)
    expect(isDelivery(record)).toBe(true)
    expect(classifyBounceType(record)).toBeNull()
  })

  it('classifies a hard bounce from a 5.x.x dsnStatus', () => {
    const line = 'b,2025-01-01T00:00:01,sender@client.com,user@gmail.com,failed,5.1.1,"550 invalid recipient address",mx.gmail.com,vmta1,job-2'
    const record = parseAccountingLine(header, line)
    expect(classifyBounceType(record)).toBe('hard')
  })

  it('classifies a soft bounce from a 4.x.x dsnStatus', () => {
    const line = 'b,2025-01-01T00:00:01,sender@client.com,user@outlook.com,failed,4.2.2,"452 mailbox full",mx.outlook.com,vmta1,job-3'
    const record = parseAccountingLine(header, line)
    expect(classifyBounceType(record)).toBe('soft')
  })

  it('classifies a temp-fail type as a deferral', () => {
    const line = 't,2025-01-01T00:00:01,sender@client.com,user@outlook.com,delayed,4.4.1,"421 try again later",mx.outlook.com,vmta1,job-4'
    const record = parseAccountingLine(header, line)
    expect(classifyBounceType(record)).toBe('deferral')
  })

  it('flags spamtrap-suspected bounces separately from ordinary hard bounces', () => {
    const line = 'b,2025-01-01T00:00:01,sender@client.com,trap@gmail.com,failed,5.1.1,"550 unknown user",mx.gmail.com,vmta1,job-5'
    const record = parseAccountingLine(header, line)
    expect(isSpamtrapSuspected(record)).toBe(true)
    expect(classifyBounceType(record)).toBe('spamtrap_suspected')
  })

  it('recognizes a feedback-loop complaint record', () => {
    const line = 'f,2025-01-01T00:00:01,sender@client.com,user@yahoo.com,,,,,vmta1,job-6'
    const record = parseAccountingLine(header, line)
    expect(isComplaint(record)).toBe(true)
  })

  it('handles quoted fields containing commas in the diagnostic text', () => {
    const line = 'b,2025-01-01T00:00:01,sender@client.com,user@gmail.com,failed,5.7.1,"550 blocked, see https://support.google.com",mx.gmail.com,vmta1,job-7'
    const record = parseAccountingLine(header, line)
    expect(record.dsnDiag).toBe('550 blocked, see https://support.google.com')
  })
})
