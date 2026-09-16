export default defineEventHandler(async () => {
  const [
    listsCount,
    recipientsCount,
    senderListsCount,
    credentialsCount,
    bannedCredentialsCount,
    campaignsCount,
    runningCampaignsCount,
    sentAgg
  ] = await Promise.all([
    prisma.list.count(),
    prisma.listRecipient.count(),
    prisma.senderList.count(),
    prisma.senderCredential.count(),
    prisma.senderCredential.count({ where: { banned: true } }),
    prisma.campaign.count(),
    prisma.campaign.count({ where: { status: 'running' } }),
    prisma.campaign.aggregate({ _sum: { sentCount: true } })
  ])

  return {
    listsCount,
    recipientsCount,
    senderListsCount,
    credentialsCount,
    bannedCredentialsCount,
    campaignsCount,
    runningCampaignsCount,
    totalSentCount: sentAgg._sum.sentCount || 0
  }
})
