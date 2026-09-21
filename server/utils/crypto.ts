import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

// AES-256-GCM encryption for secrets that need to be stored at rest and
// later read back by the server (unlike e.g. session cookies), namely
// MtaServer.sshPassword. Unlike most other credentials in this app (SMTP
// passwords, Namecheap/Cloudflare API keys on AppSetting, which are stored
// plaintext), SSH passwords grant root access to a whole VPS, so these get
// encrypted rather than following the existing plaintext convention.
//
// Key is derived from NUXT_SESSION_PASSWORD (already required to be a
// 32+ char secret for nuxt-auth-utils) so no extra env var is needed.
function getKey(): Buffer {
  const secret = process.env.NUXT_SESSION_PASSWORD
  if (!secret) {
    throw new Error('NUXT_SESSION_PASSWORD must be set to encrypt/decrypt server credentials')
  }
  return createHash('sha256').update(secret).digest()
}

const IV_LENGTH = 12 // recommended IV length for GCM

export function encryptSecret(plainText: string): string {
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  // iv:authTag:ciphertext, all base64
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`
}

export function decryptSecret(payload: string): string {
  const [ivB64, authTagB64, dataB64] = payload.split(':')
  if (!ivB64 || !authTagB64 || !dataB64) {
    throw new Error('Malformed encrypted payload')
  }
  const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(authTagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
}
