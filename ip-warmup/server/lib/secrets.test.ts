import { describe, expect, it, beforeAll } from 'vitest'
import { encryptSecret, decryptSecret } from './secrets'

beforeAll(() => {
  process.env.ENCRYPTION_KEY = 'dGVzdC1rZXktZm9yLXVuaXQtdGVzdHMtMzJieXRlcyE='
})

describe('secrets encryption', () => {
  it('round-trips a plaintext value', () => {
    const encrypted = encryptSecret('super-secret-app-password')
    expect(encrypted).not.toContain('super-secret-app-password')
    expect(decryptSecret(encrypted)).toBe('super-secret-app-password')
  })

  it('produces a different ciphertext each time (random IV)', () => {
    const a = encryptSecret('same input')
    const b = encryptSecret('same input')
    expect(a).not.toBe(b)
    expect(decryptSecret(a)).toBe('same input')
    expect(decryptSecret(b)).toBe('same input')
  })

  it('throws on a malformed encrypted value', () => {
    expect(() => decryptSecret('not-a-valid-encoded-value')).toThrow()
  })
})
