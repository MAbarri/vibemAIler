const DEFAULT_SETTINGS = {
  listId: null,
  senderListId: null,
  proxyIds: [] as number[],
  proxyRotateEvery: 0,
  fromName: '',
  fromOverride: '',
  subject: '',
  headersRaw: '',
  text: '',
  html: '',
  encoding: '',
  perCredential: 10,
  batchSize: 1,
  delayMs: 3000,
  maxEmails: 0,
  skipEmails: 0,
  monitorEmail: '',
  monitorEvery: 0,
  testCredentialId: null as number | null,
  testTo: '',
  trackOpens: false,
  trackClicks: false,
  recipientFilter: 'excludeUnsubscribed' as 'all' | 'excludeUnsubscribed' | 'openersOnly' | 'clickersOnly',
  offerId: null as number | null,
  linkDomainId: null as number | null,
  senderDomainId: null as number | null,
  rewriteSenderDomain: false,
  offerLinkSlug: '',
  offerLinkUrl: ''
}

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: string }>(event)
  const name = (body.name || '').trim()
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })

  const campaign = await prisma.campaign.create({
    data: { name, settings: DEFAULT_SETTINGS }
  })

  return { id: campaign.id }
})
