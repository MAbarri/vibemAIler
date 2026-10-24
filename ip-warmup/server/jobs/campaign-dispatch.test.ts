import { describe, expect, it } from 'vitest'
import { classifyIspGroup } from './campaign-dispatch'

describe('classifyIspGroup', () => {
  it('classifies gmail domains', () => {
    expect(classifyIspGroup('user@gmail.com')).toBe('gmail')
    expect(classifyIspGroup('user@googlemail.com')).toBe('gmail')
  })

  it('classifies outlook/microsoft domains', () => {
    expect(classifyIspGroup('user@outlook.com')).toBe('outlook')
    expect(classifyIspGroup('user@hotmail.com')).toBe('outlook')
    expect(classifyIspGroup('user@live.com')).toBe('outlook')
    expect(classifyIspGroup('user@msn.com')).toBe('outlook')
  })

  it('classifies everything else as other', () => {
    expect(classifyIspGroup('user@yahoo.com')).toBe('other')
    expect(classifyIspGroup('user@clientdomain.com')).toBe('other')
  })

  it('is case-insensitive on the domain', () => {
    expect(classifyIspGroup('USER@GMAIL.COM')).toBe('gmail')
  })
})
