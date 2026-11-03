import { describe, expect, it, vi, beforeEach } from 'vitest'

const { resolveTxt, reverse, resolve4 } = vi.hoisted(() => ({
  resolveTxt: vi.fn(),
  reverse: vi.fn(),
  resolve4: vi.fn(),
}))

vi.mock('node:dns/promises', () => ({ resolveTxt, reverse, resolve4 }))

const { checkSpf, checkDmarc, checkDkim, checkPtr, checkDnsbl } = await import('./dns-checks')

beforeEach(() => {
  resolveTxt.mockReset()
  reverse.mockReset()
  resolve4.mockReset()
})

describe('checkSpf', () => {
  it('passes for a well-formed SPF record', async () => {
    resolveTxt.mockResolvedValue([['v=spf1 ip4:203.0.113.10 -all']])
    const result = await checkSpf('clientdomain.com')
    expect(result.status).toBe('pass')
  })

  it('fails when no SPF record exists', async () => {
    resolveTxt.mockResolvedValue([['some other txt record']])
    const result = await checkSpf('clientdomain.com')
    expect(result.status).toBe('fail')
    expect(result.detail).toMatch(/No SPF/)
  })

  it('fails when multiple SPF records exist (itself an SPF violation)', async () => {
    resolveTxt.mockResolvedValue([['v=spf1 -all'], ['v=spf1 include:_spf.google.com -all']])
    const result = await checkSpf('clientdomain.com')
    expect(result.status).toBe('fail')
    expect(result.detail).toMatch(/Multiple SPF/)
  })

  it('warns on a permissive +all', async () => {
    resolveTxt.mockResolvedValue([['v=spf1 +all']])
    const result = await checkSpf('clientdomain.com')
    expect(result.status).toBe('warn')
  })

  it('fails on a DNS lookup error (e.g. NXDOMAIN)', async () => {
    resolveTxt.mockRejectedValue(new Error('ENOTFOUND'))
    const result = await checkSpf('clientdomain.com')
    expect(result.status).toBe('fail')
    expect(result.detail).toMatch(/DNS lookup failed/)
  })
})

describe('checkDmarc', () => {
  it('passes with an enforcing policy', async () => {
    resolveTxt.mockResolvedValue([['v=DMARC1; p=quarantine; rua=mailto:dmarc@clientdomain.com']])
    const result = await checkDmarc('clientdomain.com')
    expect(result.status).toBe('pass')
  })

  it('warns on p=none (monitoring only)', async () => {
    resolveTxt.mockResolvedValue([['v=DMARC1; p=none']])
    const result = await checkDmarc('clientdomain.com')
    expect(result.status).toBe('warn')
  })

  it('fails when no DMARC record exists', async () => {
    resolveTxt.mockRejectedValue(new Error('ENOTFOUND'))
    const result = await checkDmarc('clientdomain.com')
    expect(result.status).toBe('fail')
  })
})

describe('checkDkim', () => {
  it('passes for a valid DKIM record', async () => {
    resolveTxt.mockResolvedValue([['v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC...']])
    const result = await checkDkim('clientdomain.com', 'pmta1')
    expect(result.status).toBe('pass')
  })

  it('fails when the public key is empty (revoked selector)', async () => {
    resolveTxt.mockResolvedValue([['v=DKIM1; k=rsa; p=']])
    const result = await checkDkim('clientdomain.com', 'pmta1')
    expect(result.status).toBe('fail')
    expect(result.detail).toMatch(/revoked/)
  })

  it('fails when the selector has no record at all', async () => {
    resolveTxt.mockRejectedValue(new Error('ENOTFOUND'))
    const result = await checkDkim('clientdomain.com', 'pmta1')
    expect(result.status).toBe('fail')
  })
})

describe('checkPtr', () => {
  it('passes when PTR matches the expected hostname', async () => {
    reverse.mockResolvedValue(['mta1.bulk.clientdomain.com'])
    const result = await checkPtr('203.0.113.10', 'mta1.bulk.clientdomain.com')
    expect(result.status).toBe('pass')
  })

  it('fails when PTR resolves to something else', async () => {
    reverse.mockResolvedValue(['some-other-host.example.com'])
    const result = await checkPtr('203.0.113.10', 'mta1.bulk.clientdomain.com')
    expect(result.status).toBe('fail')
  })

  it('fails when there is no PTR record', async () => {
    reverse.mockRejectedValue(new Error('ENOTFOUND'))
    const result = await checkPtr('203.0.113.10', 'mta1.bulk.clientdomain.com')
    expect(result.status).toBe('fail')
  })
})

describe('checkDnsbl', () => {
  it('passes when the IP is not listed on any zone', async () => {
    resolve4.mockRejectedValue(new Error('ENOTFOUND'))
    const result = await checkDnsbl('203.0.113.10')
    expect(result.status).toBe('pass')
  })

  it('fails and names the zone(s) when the IP is listed', async () => {
    resolve4.mockImplementation(async (query: string) => {
      if (query.includes('zen.spamhaus.org')) return ['127.0.0.2']
      throw new Error('ENOTFOUND')
    })
    const result = await checkDnsbl('203.0.113.10')
    expect(result.status).toBe('fail')
    expect(result.detail).toMatch(/zen\.spamhaus\.org/)
  })

  it('queries the reversed IP octets against each zone', async () => {
    resolve4.mockRejectedValue(new Error('ENOTFOUND'))
    await checkDnsbl('203.0.113.10')
    expect(resolve4).toHaveBeenCalledWith('10.113.0.203.zen.spamhaus.org')
  })

  it('treats a Spamhaus 127.255.255.x error sentinel as inconclusive, not a hit', async () => {
    resolve4.mockImplementation(async (query: string) => {
      if (query.includes('zen.spamhaus.org')) return ['127.255.255.254']
      throw new Error('ENOTFOUND')
    })
    const result = await checkDnsbl('203.0.113.10')
    expect(result.status).toBe('warn')
    expect(result.detail).toMatch(/zen\.spamhaus\.org/)
    expect(result.detail).not.toMatch(/Listed on/)
  })

  it('still fails on a real Spamhaus hit even when other zones return the error sentinel', async () => {
    resolve4.mockImplementation(async (query: string) => {
      if (query.includes('zen.spamhaus.org')) return ['127.0.0.4']
      if (query.includes('bl.spamcop.net')) return ['127.255.255.254']
      throw new Error('ENOTFOUND')
    })
    const result = await checkDnsbl('203.0.113.10')
    expect(result.status).toBe('fail')
    expect(result.detail).toMatch(/zen\.spamhaus\.org/)
  })
})
