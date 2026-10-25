import { processUnsubscribe } from '../../lib/unsubscribe'

/**
 * RFC 8058 one-click unsubscribe: mail clients (Gmail/Outlook/Yahoo) POST
 * here automatically when the user clicks "Unsubscribe" in their own UI
 * chrome, with no further confirmation step allowed - must succeed
 * immediately from the URL alone (job/email/token in the query string,
 * matching List-Unsubscribe-Post: List-Unsubscribe=One-Click).
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const result = await processUnsubscribe({
    job: query.job as string | undefined,
    email: query.email as string | undefined,
    token: query.token as string | undefined,
  })

  if (!result.ok) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid or expired unsubscribe link' })
  }

  setResponseStatus(event, 200)
  return { ok: true }
})
