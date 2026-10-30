import type { IspGroup, SeedProvider } from '@prisma/client'

/**
 * Seed accounts are custom-domain Google Workspace / Exchange mailboxes,
 * not literal @gmail.com/@outlook.com addresses - classifyIspGroup in
 * server/jobs/campaign-dispatch.ts (which sniffs the email's domain) would
 * misclassify all of them as "other". Use the provider the account was
 * registered/imported under instead.
 */
export function classifySeedIspGroup(provider: SeedProvider): IspGroup {
  return provider === 'gmail_workspace' ? 'gmail' : 'outlook'
}
