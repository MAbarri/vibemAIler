import type { H3Event } from 'h3'

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length'
])

const FORWARD_REQUEST_HEADERS = new Set(['content-type', 'accept', 'accept-language'])

/**
 * Rewrites a root-relative path ("/foo/bar", or a bare "/") coming back from
 * PMTA (in HTML attributes or a redirect Location header) so it stays
 * routed through our proxy instead of resolving against the app's own root.
 * Leaves absolute http(s):// URLs, protocol-relative "//host/..." URLs,
 * mailto:, and fragment/relative paths alone.
 */
function rewriteRootRelativePath(path: string, proxyBase: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path
  return `${proxyBase}${path}`
}

/**
 * Best-effort rewrite of a PMTA monitor redirect Location header so it
 * keeps pointing through our proxy rather than escaping it. Handles both
 * root-relative ("/monitor") and full ("http://host:port/monitor") forms —
 * PMTA's own simple embedded HTTP server tends to emit the former, but
 * this covers both.
 */
export function rewriteLocationHeader(location: string, proxyBase: string, upstreamOrigin: string): string {
  if (location.startsWith(upstreamOrigin)) {
    const rest = location.slice(upstreamOrigin.length) || '/'
    return rewriteRootRelativePath(rest, proxyBase)
  }
  return rewriteRootRelativePath(location, proxyBase)
}

/**
 * Rewrites root-relative href/src/action attributes in an HTML page so
 * links/assets/forms keep resolving through our proxy, and injects a
 * <base> tag so genuinely relative (non-"/"-prefixed) links/assets resolve
 * correctly too, regardless of whether the browser's actual URL bar has a
 * trailing slash. PMTA's built-in web monitor is a fairly simple, old-school
 * server-rendered HTML UI (no SPA routing/client-side asset bundling), so
 * this covers it without needing a full HTML parser.
 *
 * Handles both quoted (href="/foo") and unquoted (href=/foo) attribute
 * values — PMTA's own monitor emits its "Home" nav link completely
 * unquoted as a bare `href=/`, which a quote-requiring regex would miss
 * entirely (an absolute "/" href also isn't fixed by the injected <base>
 * tag below, since <base> only affects *relative* URL resolution — a
 * leading "/" always resolves against the document origin's actual root
 * regardless of <base>). Missing this one rewrite meant clicking "Home"
 * inside the iframe navigated it to this app's own root instead of back to
 * the proxied PMTA monitor.
 */
export function rewriteHtml(html: string, proxyBase: string): string {
  let out = html.replace(
    /(href|src|action)=("([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match: string, attr: string, _whole: string, dq?: string, sq?: string, unquoted?: string) => {
      const value = dq ?? sq ?? unquoted
      if (value === undefined || !value.startsWith('/') || value.startsWith('//')) return match
      const rewritten = `${proxyBase}${value}`
      if (dq !== undefined) return `${attr}="${rewritten}"`
      if (sq !== undefined) return `${attr}='${rewritten}'`
      return `${attr}=${rewritten}`
    }
  )

  const baseTag = `<base href="${proxyBase}/">`
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, (match) => `${match}${baseTag}`)
  } else {
    out = baseTag + out
  }
  return out
}

/**
 * Reverse-proxies a request through to an MtaServer's PMTA web monitor
 * (pmtahttp), so the browser only ever talks to our own (HTTPS) origin —
 * PMTA's monitor has no TLS support of its own, so embedding it directly
 * via iframe fails with a mixed-content block on any HTTPS-served app.
 * Also keeps the VPS's IP/port out of the browser entirely.
 */
export async function proxyToMtaServer(event: H3Event, host: string, port: number, proxyBase: string, path: string) {
  const upstreamOrigin = `http://${host}:${port}`
  const query = getRequestURL(event).search
  const upstreamUrl = `${upstreamOrigin}/${path}${query}`

  const method = event.node.req.method || 'GET'
  const hasBody = method !== 'GET' && method !== 'HEAD'
  const rawBody = hasBody ? await readRawBody(event, false) : undefined
  const body = rawBody ? new Uint8Array(rawBody) : undefined

  const incomingHeaders = getHeaders(event)
  const forwardHeaders: Record<string, string> = {}
  for (const key of FORWARD_REQUEST_HEADERS) {
    const value = incomingHeaders[key]
    if (value) forwardHeaders[key] = value
  }

  let upstreamRes: Response
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: forwardHeaders,
      body,
      redirect: 'manual'
    })
  } catch {
    throw createError({
      statusCode: 502,
      statusMessage: 'Could not reach the PMTA monitor on this server (is pmtahttp running?)'
    })
  }

  // Redirects: rewrite Location so the browser stays under our proxy path.
  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    const location = upstreamRes.headers.get('location')
    setResponseStatus(event, upstreamRes.status)
    if (location) {
      setResponseHeader(event, 'location', rewriteLocationHeader(location, proxyBase, upstreamOrigin))
    }
    return ''
  }

  setResponseStatus(event, upstreamRes.status)
  upstreamRes.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      setResponseHeader(event, key, value)
    }
  })

  const contentType = upstreamRes.headers.get('content-type') || ''
  if (contentType.includes('text/html')) {
    const html = await upstreamRes.text()
    return rewriteHtml(html, proxyBase)
  }

  return Buffer.from(await upstreamRes.arrayBuffer())
}
