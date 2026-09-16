import { SocksClient } from 'socks'
import { connect as netConnect } from 'node:net'

// A generic, protocol-appropriate reachability test — this doesn't send any
// real email, it just confirms the proxy can establish a connection to a
// real SMTP host (the actual kind of target these proxies are used for)
// within a timeout.
const TEST_TARGET = { host: 'smtp.gmail.com', port: 587 }
const TIMEOUT_MS = 8000

export interface ProxyTestResult {
  ok: boolean
  message: string
  ms?: number
}

function parseProxyUrl(url: string) {
  const parsed = new URL(url)
  return {
    protocol: parsed.protocol.replace(':', '').toLowerCase(),
    host: parsed.hostname,
    port: Number(parsed.port) || (parsed.protocol.startsWith('http') ? 80 : 1080),
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined
  }
}

async function testSocksProxy(proxy: ReturnType<typeof parseProxyUrl>): Promise<ProxyTestResult> {
  const type = proxy.protocol === 'socks4' ? 4 : 5
  const start = Date.now()
  try {
    const { socket } = await SocksClient.createConnection({
      proxy: {
        host: proxy.host,
        port: proxy.port,
        type,
        userId: proxy.username,
        password: proxy.password
      },
      command: 'connect',
      destination: TEST_TARGET,
      timeout: TIMEOUT_MS
    })
    socket.destroy()
    return { ok: true, message: `Connected via SOCKS${type} in ${Date.now() - start}ms`, ms: Date.now() - start }
  } catch (err: any) {
    return { ok: false, message: err.message || 'SOCKS connection failed' }
  }
}

/** For HTTP(S) forward proxies: opens a raw TCP connection to the proxy and
 * issues an HTTP CONNECT tunnel request to the test target, exactly what a
 * real SMTP-over-proxy send would do. Success = "200" response. */
async function testHttpProxy(proxy: ReturnType<typeof parseProxyUrl>): Promise<ProxyTestResult> {
  const start = Date.now()
  return new Promise((resolve) => {
    const socket = netConnect({ host: proxy.host, port: proxy.port })
    const timer = setTimeout(() => {
      socket.destroy()
      resolve({ ok: false, message: `Timed out after ${TIMEOUT_MS}ms` })
    }, TIMEOUT_MS)

    socket.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, message: err.message })
    })

    socket.on('connect', () => {
      const auth = proxy.username
        ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')}\r\n`
        : ''
      socket.write(
        `CONNECT ${TEST_TARGET.host}:${TEST_TARGET.port} HTTP/1.1\r\nHost: ${TEST_TARGET.host}:${TEST_TARGET.port}\r\n${auth}\r\n`
      )
    })

    socket.once('data', (data) => {
      clearTimeout(timer)
      socket.destroy()
      const response = data.toString('utf-8')
      const statusLine = response.split('\r\n')[0] || ''
      if (/\s200\s/.test(statusLine) || /200 connection established/i.test(statusLine)) {
        resolve({ ok: true, message: `Tunnel established in ${Date.now() - start}ms`, ms: Date.now() - start })
      } else {
        resolve({ ok: false, message: `Proxy responded: ${statusLine || 'no response'}` })
      }
    })
  })
}

export async function testProxyConnectivity(url: string): Promise<ProxyTestResult> {
  let proxy: ReturnType<typeof parseProxyUrl>
  try {
    proxy = parseProxyUrl(url)
  } catch {
    return { ok: false, message: 'Could not parse proxy URL' }
  }

  if (proxy.protocol === 'socks4' || proxy.protocol === 'socks5' || proxy.protocol === 'socks') {
    return testSocksProxy(proxy)
  }
  if (proxy.protocol === 'http' || proxy.protocol === 'https') {
    return testHttpProxy(proxy)
  }
  return { ok: false, message: `Unsupported proxy scheme "${proxy.protocol}"` }
}
