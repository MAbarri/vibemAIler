import { scanDomainDns } from '../../../../utils/dnsScan'

export default defineEventHandler(async (event) => {
  const domainId = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })

  let scanned
  try {
    scanned = await scanDomainDns(domain.name)
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: `DNS scan failed: ${err.message}` })
  }

  const existing = await prisma.domainDnsRecord.findMany({ where: { domainId } })
  const existingKey = (r: { type: string, name: string, content: string }) => `${r.type}|${r.name.toLowerCase()}|${r.content}`
  const existingKeys = new Set(existing.map(existingKey))

  let added = 0
  let skipped = 0
  for (const record of scanned) {
    const key = existingKey(record)
    if (existingKeys.has(key)) {
      skipped++
      continue
    }
    // Guard against the scan itself finding the same (type, name, content)
    // combo more than once (e.g. a subdomain resolving to multiple A
    // records) — dedupe within this run too, not just against existing rows.
    existingKeys.add(key)
    await prisma.domainDnsRecord.create({
      data: {
        domainId,
        type: record.type,
        name: record.name,
        content: record.content,
        ttl: record.ttl && record.ttl > 0 ? Math.floor(record.ttl) : 3600,
        priority: record.priority ?? null
      }
    })
    added++
  }

  return { found: scanned.length, added, skipped }
})
