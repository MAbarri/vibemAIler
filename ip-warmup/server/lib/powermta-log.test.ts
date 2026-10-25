import { describe, expect, it } from 'vitest'
import {
  classifyBounceType,
  isComplaint,
  isDelivery,
  isSpamtrapSuspected,
  parseAccountingLine,
} from './powermta-log'

// Real field layout from the production box's
// /etc/pmta/parameters/pmta_accounting.conf (record-fields bounce/delivery/
// transient bounceCat,vmta,jobId,envId,dsnDiag) - confirmed against a live
// sample row, not PowerMTA's generic documented default.
const header = ['type', 'bounceCat', 'vmta', 'jobId', 'envId', 'dsnDiag']

describe('powermta-log parser', () => {
  it('parses a delivered record', () => {
    const line = 'd,other,server1,job-1,,"250 2.0.0 OK"'
    const record = parseAccountingLine(header, line)
    expect(isDelivery(record)).toBe(true)
    expect(classifyBounceType(record)).toBeNull()
  })

  it('classifies a bounce (type b) as hard', () => {
    const line = 'b,bad-mailbox,server1,job-2,,"550 5.1.1 invalid recipient address"'
    const record = parseAccountingLine(header, line)
    expect(classifyBounceType(record)).toBe('hard')
  })

  it('classifies a temp-fail (type t) as a deferral', () => {
    const line = 't,other,server1,job-3,,"421 4.3.0 Temporary System Problem. Try again later."'
    const record = parseAccountingLine(header, line)
    expect(classifyBounceType(record)).toBe('deferral')
  })

  it('flags spamtrap-suspected bounces separately from ordinary hard bounces', () => {
    const line = 'b,bad-mailbox,server1,job-5,,"550 5.1.1 unknown user"'
    const record = parseAccountingLine(header, line)
    expect(isSpamtrapSuspected(record)).toBe(true)
    expect(classifyBounceType(record)).toBe('spamtrap_suspected')
  })

  it('recognizes a feedback-loop complaint record (type f), even though this box does not configure one today', () => {
    const line = 'f,other,server1,job-6,,'
    const record = parseAccountingLine(header, line)
    expect(isComplaint(record)).toBe(true)
  })

  it('handles quoted fields containing commas in the diagnostic text', () => {
    const line = 'b,policy-related,server1,job-7,,"550 blocked, see https://support.google.com"'
    const record = parseAccountingLine(header, line)
    expect(record.dsnDiag).toBe('550 blocked, see https://support.google.com')
  })

  it('exposes the vmta and jobId fields for correlation/attribution', () => {
    const line = 'd,other,server1,job-8,env-abc,"250 2.0.0 OK"'
    const record = parseAccountingLine(header, line)
    expect(record.vmta).toBe('server1')
    expect(record.jobId).toBe('job-8')
    expect(record.envId).toBe('env-abc')
  })
})
