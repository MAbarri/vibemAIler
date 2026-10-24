/**
 * AES-256-GCM encryption for credentials at rest (seed account passwords,
 * integration API keys - IP_WARMUP_PLAN.md section 9). Basic server-side
 * encryption chosen deliberately over a full secrets vault for this stage
 * (internal prototype tool, no auth yet) - revisit before handling
 * production PowerMTA/ESP credentials.
 *
 * Requires ENCRYPTION_KEY in .env: 32 raw bytes, base64-encoded.
 * Generate one with: `openssl rand -base64 32`
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12

function getKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY
  if (!raw) {
    throw new Error(
      'ENCRYPTION_KEY is not set. Generate one with `openssl rand -base64 32` and add it to .env',
    )
  }
  const key = Buffer.from(raw, 'base64')
  if (key.length === 32) return key
  // Fall back to deriving a 32-byte key from whatever string was provided,
  // so a non-base64 placeholder value still works rather than hard-failing.
  return scryptSync(raw, 'ip-warmup-salt', 32)
}

/** Returns `iv:authTag:ciphertext`, all base64, joined with ":". */
export function encryptSecret(plaintext: string): string {
  const key = getKey()
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return [iv.toString('base64'), authTag.toString('base64'), ciphertext.toString('base64')].join(':')
}

export function decryptSecret(encoded: string): string {
  const key = getKey()
  const [ivB64, authTagB64, ciphertextB64] = encoded.split(':')
  if (!ivB64 || !authTagB64 || !ciphertextB64) {
    throw new Error('Malformed encrypted value')
  }
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(authTagB64, 'base64'))
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ])
  return plaintext.toString('utf8')
}
