export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const original = await prisma.campaign.findUnique({ where: { id } })
  if (!original) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })

  const originalSettings = original.settings as Record<string, unknown>
  // Carry over everything except the Sink short link — the copy needs its
  // own offer link (its tracking sub1 is tied to the campaign id), so leave
  // it unset until the user generates one for the new campaign. The chosen
  // offer/domain/cloaking preference is kept so "Generate offer link" is a
  // single click away.
  const clonedSettings = {
    ...originalSettings,
    offerLinkSlug: '',
    offerLinkUrl: ''
  }

  const copy = await prisma.campaign.create({
    data: {
      name: `${original.name}-copy`,
      status: 'draft',
      listId: original.listId,
      senderListId: original.senderListId,
      settings: clonedSettings
      // Engine state (queueIndex, rrPointer, credentialQuota, retryQueue,
      // sentCount, failedCount, skippedCount, total, errorMessage,
      // openedCount, clickedCount) intentionally left at their schema
      // defaults — this is a fresh, never-run campaign. No CampaignRun,
      // CampaignLog, or EmailSend rows are copied either.
    }
  })

  return { id: copy.id }
})
