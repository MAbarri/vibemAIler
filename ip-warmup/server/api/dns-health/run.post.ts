import { prisma } from '../../lib/prisma'
import { checkSpf, checkDmarc, checkDkim, checkPtr, checkDnsbl, type CheckResult } from '../../lib/dns-checks'

/**
 * Runs SPF/DKIM/DMARC checks for every configured domain, and a PTR check
 * for every active IP, writing one DnsCheckRun row per check
 * (IP_WARMUP_PLAN.md section 3 & 9). Manual-trigger only for this pass.
 */
export default defineEventHandler(async () => {
  const [domains, ips] = await Promise.all([
    prisma.dnsConfigTarget.findMany(),
    prisma.ipPool.findMany({ where: { status: { not: 'retired' } } }),
  ])

  const results: Array<{ target: string; checkType: string } & CheckResult> = []

  for (const domain of domains) {
    const spf = await checkSpf(domain.domain)
    results.push({ target: domain.domain, checkType: 'spf', ...spf })

    const dmarc = await checkDmarc(domain.domain)
    results.push({ target: domain.domain, checkType: 'dmarc', ...dmarc })

    for (const selector of domain.dkimSelectors) {
      const dkim = await checkDkim(domain.domain, selector)
      results.push({ target: `${selector}._domainkey.${domain.domain}`, checkType: 'dkim', ...dkim })
    }
  }

  for (const ip of ips) {
    const ptr = await checkPtr(ip.ipAddress, ip.hostname)
    results.push({ target: ip.ipAddress, checkType: 'ptr', ...ptr })

    const blacklist = await checkDnsbl(ip.ipAddress)
    results.push({ target: ip.ipAddress, checkType: 'blacklist', ...blacklist })
  }

  if (results.length === 0) {
    return { results: [], message: 'No domains configured and no active IPs to check yet.' }
  }

  await prisma.dnsCheckRun.createMany({
    data: results.map((r) => ({
      target: r.target,
      checkType: r.checkType as 'spf' | 'dkim' | 'dmarc' | 'ptr' | 'blacklist',
      status: r.status,
      recordValue: r.recordValue,
      detail: r.detail,
    })),
  })

  return { results }
})
