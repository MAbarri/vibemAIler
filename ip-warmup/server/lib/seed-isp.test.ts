import { describe, expect, it } from 'vitest'
import { classifySeedIspGroup } from './seed-isp'

describe('classifySeedIspGroup', () => {
  it('classifies gmail_workspace as gmail', () => {
    expect(classifySeedIspGroup('gmail_workspace')).toBe('gmail')
  })

  it('classifies outlook as outlook', () => {
    expect(classifySeedIspGroup('outlook')).toBe('outlook')
  })
})
