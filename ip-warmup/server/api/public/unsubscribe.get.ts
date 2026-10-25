import { processUnsubscribe } from '../../lib/unsubscribe'

/** Human clicks the same link in a browser (e.g. a visible unsubscribe link in the body copy). */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const result = await processUnsubscribe({
    job: query.job as string | undefined,
    email: query.email as string | undefined,
    token: query.token as string | undefined,
  })

  setHeader(event, 'Content-Type', 'text/html; charset=utf-8')

  if (!result.ok) {
    setResponseStatus(event, 400)
    return `<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:4rem auto;text-align:center">
      <h2>Link not valid</h2>
      <p>This unsubscribe link is invalid or expired.</p>
    </body></html>`
  }

  return `<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:4rem auto;text-align:center">
    <h2>You're unsubscribed</h2>
    <p><strong>${result.email}</strong> will not receive any further emails from us.</p>
  </body></html>`
})
