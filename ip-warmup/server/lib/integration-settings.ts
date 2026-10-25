import { prisma } from './prisma'
import { decryptSecret } from './secrets'

/** Reads one IntegrationSetting value, decrypting it if it was stored encrypted. */
export async function getIntegrationSetting(key: string): Promise<string | null> {
  const row = await prisma.integrationSetting.findUnique({ where: { key } })
  if (!row) return null
  return row.isSecret ? decryptSecret(row.value) : row.value
}
