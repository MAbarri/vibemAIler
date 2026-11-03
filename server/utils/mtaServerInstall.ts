import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
import { NodeSSH } from 'node-ssh'
import { decryptSecret } from './crypto'
import { registerInstall, unregisterInstall, isInstalling, getInstallController, type InstallController } from './activeInstalls'
import { MTA_VMTA_RELAY_PRESETS, DEFAULT_AUTO_VMTA_PRESET_KEYS } from '#shared/utils/mtaVmtaPresets'

// Bundled PMTA rpms + config templates, extracted from the original
// iResponse tool's gm.zip (server/assets/pmta) — see that project's
// gm/assets/pmta/ for the source of truth these were copied from. The
// PMTA license file itself is NOT bundled (the original one was a
// pirated/cracked key) — a real license is pasted into AppSetting.pmtaLicense
// via the Settings page instead, and uploaded per-install if present.
const ASSETS_DIR = join(process.cwd(), 'server/assets/pmta')

/** systemd unit for pmta_rewrite_proxy.pl (bundled in ASSETS_DIR, uploaded
 * to /etc/pmta/ — see applyVmtaConfigs). Perl is already guaranteed
 * present on these boxes (required by PMTA's own installer). */
const PMTA_REWRITE_PROXY_UNIT = `[Unit]
Description=PMTA relay MAIL FROM AUTH= parameter rewrite proxy
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/perl /etc/pmta/pmta_rewrite_proxy.pl /etc/pmta/pmta_rewrite_targets.conf
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
`

/** systemd drop-in raising both ceilings PowerMTA validates at startup
 * against total-max-smtp-in (see DEFAULT_TOTAL_MAX_SMTP_IN below) — open
 * files AND processes. Only LimitNOFILE used to be set here, which is why
 * a fresh install on a small VPS (2GB RAM/2 CPUs) failed outright with
 * "Startup error: Insufficient process resources": PowerMTA also refuses
 * to start unless `ulimit -H -u` (LimitNPROC) clears its own computed
 * requirement, and that was silently left at the systemd default (7737)
 * every time. Both values are computed at apply-time (see
 * computeResourceLimits) — they must never exceed the kernel's fs.nr_open /
 * kernel.pid_max ceilings, or systemd refuses to start the unit at all
 * (this took down a live server once already: LimitNOFILE=2000000 exceeded
 * the default fs.nr_open of 1,048,576, so `systemctl restart pmta` stopped
 * the running process and then failed to start the new one). */
function buildSystemdLimitsOverride(noFile: number, nProc: number): string {
  return `[Service]\nLimitNOFILE=${noFile}\nLimitNPROC=${nProc}\n`
}

/** PowerMTA derives its own required OS resource ceilings directly from
 * total-max-smtp-in (pmta_smtp_listener.conf) at startup — confirmed via a
 * live PMTA 4.0r8 startup log: `total-max-smtp-in 1536000` required
 * "6,151,379 open files" and "1,537,414 processes" (ratios ~4.004x and
 * ~1.0009x respectively), and it refuses to start at all if the box's real
 * ulimits fall short — regardless of whether that many connections would
 * ever actually happen. The bundled historical default of 1,536,000 assumed
 * a large dedicated mail server; this app only ever opens one inbound
 * SMTP-AUTH connection per in-flight send, from one app server, so
 * DEFAULT_TOTAL_MAX_SMTP_IN is set far lower — comfortably above any
 * realistic campaign concurrency — so installs work out of the box on
 * small VPSes too, instead of requiring millions of processes/file
 * descriptors a 2GB/2-CPU VPS can't safely provide. */
const DEFAULT_TOTAL_MAX_SMTP_IN = 4000
/** Ratios PowerMTA uses internally (see comment above), used here in
 * reverse with headroom to size LimitNOFILE/LimitNPROC so they clear
 * whatever PowerMTA will actually compute and demand at startup. */
const NOFILE_PER_SMTP_IN = 4.1
const NPROC_PER_SMTP_IN = 1.05
/** Kept below the raised kernel ceilings as a safety margin. */
const NOFILE_SAFETY_MARGIN = 4096
const NPROC_SAFETY_MARGIN = 2048
/** If the kernel's fs.nr_open/kernel.pid_max are so low that even this
 * floor can't be cleared with the safety margin applied, something is
 * unusual enough about the host that we refuse to proceed rather than
 * silently apply a tiny/pointless limit. */
const NOFILE_MIN_FLOOR = 65536
const NPROC_MIN_FLOOR = 16384

/** sysctl drop-in backing the same change:
 *  - fs.nr_open: the kernel's actual per-process open-file-descriptor
 *    ceiling — this is what systemd's LimitNOFILE is checked against, and
 *    is NOT the same thing as fs.file-max (which only bounds the combined
 *    total across every process on the box and does nothing to raise the
 *    per-process ceiling). Raised first so a generous LimitNOFILE is
 *    actually accepted.
 *  - fs.file-max: the system-wide ceiling on open files across all
 *    processes combined.
 *  - kernel.pid_max: the kernel-wide ceiling on process/thread IDs — this
 *    is what systemd's LimitNPROC is ultimately checked against, same
 *    relationship as fs.nr_open/LimitNOFILE above.
 *  - net.core.somaxconn: the TCP listen backlog, so bursts of inbound
 *    connections don't get dropped/reset at the kernel level before PMTA
 *    even sees them. */
const PMTA_SYSCTL_OVERRIDE = `fs.nr_open = 4194304
fs.file-max = 4000000
kernel.pid_max = 4194304
net.core.somaxconn = 65535
`

export interface ResourceLimits {
  /** The actual total-max-smtp-in to render into pmta_smtp_listener.conf —
   * equal to DEFAULT_TOTAL_MAX_SMTP_IN unless the host's kernel ceilings
   * are unusually low, in which case it's clamped down to whatever the box
   * can actually support (see computeResourceLimits). */
  totalMaxSmtpIn: number
  noFile: number
  nProc: number
}

/** Uploads the sysctl drop-in, applies it, then reads back the *actual*
 * resulting fs.nr_open/kernel.pid_max (sysctl may be capped by the running
 * kernel/container below what was requested), and returns a
 * total-max-smtp-in + matching LimitNOFILE/LimitNPROC that are guaranteed
 * to be safely under them — never blindly returns
 * DEFAULT_TOTAL_MAX_SMTP_IN's nominal requirement. If even
 * DEFAULT_TOTAL_MAX_SMTP_IN's requirement can't be met, total-max-smtp-in
 * itself is scaled down to whatever the host's ceilings actually allow
 * (never below NOFILE_MIN_FLOOR/NPROC_MIN_FLOOR's implied floor), so a
 * fresh install can never again fail outright with "Insufficient process
 * resources" the way it did before this function existed. */
async function computeResourceLimits(ssh: NodeSSH, tmpDir: string, log: LogFn): Promise<ResourceLimits> {
  const sysctlLocalPath = join(tmpDir, '99-pmta.conf')
  await writeFile(sysctlLocalPath, PMTA_SYSCTL_OVERRIDE, 'utf8')
  await ssh.putFile(sysctlLocalPath, '/etc/sysctl.d/99-pmta.conf')
  await run(ssh, 'sysctl --system', log)

  const nrOpenResult = await ssh.execCommand('cat /proc/sys/fs/nr_open')
  const nrOpen = Number.parseInt(nrOpenResult.stdout.trim(), 10)
  if (!Number.isFinite(nrOpen) || nrOpen <= 0) {
    throw new Error(`Could not read fs.nr_open after applying sysctl (got "${nrOpenResult.stdout.trim() || nrOpenResult.stderr.trim()}")`)
  }
  const pidMaxResult = await ssh.execCommand('cat /proc/sys/kernel/pid_max')
  const pidMax = Number.parseInt(pidMaxResult.stdout.trim(), 10)
  if (!Number.isFinite(pidMax) || pidMax <= 0) {
    throw new Error(`Could not read kernel.pid_max after applying sysctl (got "${pidMaxResult.stdout.trim() || pidMaxResult.stderr.trim()}")`)
  }

  const maxNoFile = nrOpen - NOFILE_SAFETY_MARGIN
  const maxNProc = pidMax - NPROC_SAFETY_MARGIN
  if (maxNoFile < NOFILE_MIN_FLOOR) {
    throw new Error(`Kernel fs.nr_open is only ${nrOpen} after applying sysctl — too low to safely raise the connection limit (need at least ${NOFILE_MIN_FLOOR + NOFILE_SAFETY_MARGIN})`)
  }
  if (maxNProc < NPROC_MIN_FLOOR) {
    throw new Error(`Kernel pid_max is only ${pidMax} after applying sysctl — too low to safely raise the process limit (need at least ${NPROC_MIN_FLOOR + NPROC_SAFETY_MARGIN})`)
  }

  // The binding constraint is whichever of the two ceilings supports the
  // smaller total-max-smtp-in once translated back through PowerMTA's own
  // ratios — clamp the desired default down to that if needed, rather than
  // ever producing LimitNOFILE/LimitNPROC values PowerMTA would reject.
  const totalMaxSmtpIn = Math.max(
    1,
    Math.min(DEFAULT_TOTAL_MAX_SMTP_IN, Math.floor(maxNoFile / NOFILE_PER_SMTP_IN), Math.floor(maxNProc / NPROC_PER_SMTP_IN))
  )
  const noFile = Math.min(maxNoFile, Math.ceil(totalMaxSmtpIn * NOFILE_PER_SMTP_IN))
  const nProc = Math.min(maxNProc, Math.ceil(totalMaxSmtpIn * NPROC_PER_SMTP_IN))

  if (totalMaxSmtpIn < DEFAULT_TOTAL_MAX_SMTP_IN) {
    await log(`Warning: this host's kernel ceilings only support total-max-smtp-in=${totalMaxSmtpIn} (wanted ${DEFAULT_TOTAL_MAX_SMTP_IN}).`)
  }
  await log(`Using total-max-smtp-in=${totalMaxSmtpIn}, LimitNOFILE=${noFile}, LimitNPROC=${nProc} (fs.nr_open=${nrOpen}, kernel.pid_max=${pidMax}).`)
  return { totalMaxSmtpIn, noFile, nProc }
}

type LogFn = (line: string) => Promise<void>

/** Runs a remote command, logs its command line + output, and throws (with
 * everything already logged) if it exits non-zero. */
async function run(ssh: NodeSSH, command: string, log: LogFn) {
  await log(`$ ${command}`)
  const result = await ssh.execCommand(command)
  if (result.stdout.trim()) await log(result.stdout.trim())
  if (result.stderr.trim()) await log(result.stderr.trim())
  if (result.code !== 0) {
    throw new Error(`Command failed (exit ${result.code}): ${command}`)
  }
  return result
}

/** The bundled *.tpl/*.conf files use PMTA-style `$p_xxx` placeholders
 * (matching the original iResponse tool's convention) — swapped out here
 * for this server's actual values before upload. */
function renderTemplate(content: string, vars: Record<string, string>): string {
  let out = content
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`$p_${key}`).join(value)
  }
  return out
}

/** PMTA config directive string values must be double-quoted if they
 * contain any whitespace, with embedded `"` escaped as `\"` (confirmed in
 * PMTA's own admin guide + its own parser error message, "missing
 * quotes?"). Without this, a single credential containing a space (e.g. a
 * Gmail App Password, which Google always formats as "xxxx xxxx xxxx
 * xxxx") breaks the *entire* config parse and takes down all of pmta.service
 * — not just the one bad vmta — since every vmta file is <include>d from a
 * single top-level config. Always quoting (not just when whitespace is
 * detected) is simplest and always valid either way. */
function pmtaQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export function sanitizeVmtaName(name: string): string {
  const cleaned = name.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned || 'vmta'
}

/** Sanitizes `seed` into a valid PMTA vmta name, appending "-2", "-3", ...
 * if needed to avoid colliding with an existing vmta on the same server
 * (name is unique per mtaServerId — see MtaVmta.@@unique). */
export async function generateUniqueVmtaName(mtaServerId: number, seed: string, excludeId?: number): Promise<string> {
  const base = sanitizeVmtaName(seed)
  const existing = await prisma.mtaVmta.findMany({
    where: { mtaServerId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { name: true }
  })
  const taken = new Set(existing.map(v => v.name))
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/**
 * Idempotently ensures every MTA server has a baseline set of VMTAs, called
 * at the start of every install/reinstall:
 *   - one "direct" VMTA, if none exists yet (sourceIp from host only when
 *     it's already a literal IP — otherwise left blank + flagged for
 *     review, same shape as the historical migration backfill)
 *   - one empty "relay" placeholder per DEFAULT_AUTO_VMTA_PRESET_KEYS
 *     (Gmail, Seznam), pre-filled with the known host/port but no
 *     credentials yet — flagged needsReview until the admin fills those in
 *
 * Safe to call repeatedly (e.g. on every Reinstall) — only creates rows
 * that don't already exist (detected via type for direct, presetKey for
 * relay presets), never touches/duplicates anything the admin already
 * configured.
 */
async function ensureDefaultVmtas(serverId: number, host: string, appendLog: LogFn) {
  const existing = await prisma.mtaVmta.findMany({ where: { mtaServerId: serverId } })

  if (!existing.some(v => v.type === 'direct')) {
    const isLiteralIp = net.isIP(host) !== 0
    const name = await generateUniqueVmtaName(serverId, 'direct')
    await prisma.mtaVmta.create({
      data: {
        mtaServerId: serverId,
        name,
        label: 'Direct',
        type: 'direct',
        sourceIp: isLiteralIp ? host : null,
        heloDomain: host,
        needsReview: !isLiteralIp
      }
    })
    await appendLog(`Created default "Direct" VMTA${isLiteralIp ? '' : ' (needs review — host is not a literal IP; set a real source IP once you know it)'}.`)
  }

  for (const key of DEFAULT_AUTO_VMTA_PRESET_KEYS) {
    if (existing.some(v => v.presetKey === key)) continue
    const preset = MTA_VMTA_RELAY_PRESETS.find(p => p.key === key)
    if (!preset) continue
    const name = await generateUniqueVmtaName(serverId, preset.label)
    await prisma.mtaVmta.create({
      data: {
        mtaServerId: serverId,
        name,
        label: preset.label,
        type: 'relay',
        presetKey: key,
        relayHost: preset.host,
        relayPort: preset.port,
        needsReview: true
      }
    })
    await appendLog(`Created default "${preset.label}" relay VMTA (needs review — add your username/app-password on the server's page).`)
  }
}

interface VmtaRow {
  name: string
  type: string
  sourceIp: string | null
  heloDomain: string | null
  relayHost: string | null
  relayPort: number | null
  relayUsername: string | null
  relayPassword: string | null
  senderCredentialId: number | null
  senderCredential?: {
    email: string
    password: string
    banned: boolean
    senderList: { smtpHost: string, smtpPort: number, smtpSecure: boolean }
  } | null
}

/** Resolves the effective host/port/username/password for a relay VMTA,
 * whichever of the two ways it's configured (see MtaVmta.senderCredentialId
 * in schema.prisma): either a linked SenderCredential (read fresh — never
 * duplicated onto MtaVmta), or the standalone relayHost/.../relayPassword
 * fields from the manual "Add VMTA" flow. Returns null (with a reason) when
 * the row isn't ready to be rendered yet. */
function resolveRelayCreds(vmta: VmtaRow): { host: string, port: number, username: string, password: string } | { error: string } {
  if (vmta.senderCredentialId) {
    const cred = vmta.senderCredential
    if (!cred) return { error: 'linked sender credential no longer exists' }
    if (cred.banned) return { error: 'linked sender credential is banned' }
    if (cred.senderList.smtpSecure) {
      // Implicit-TLS (e.g. port 465) smart-hosting isn't supported yet —
      // rather than guess at an unverified PMTA directive for this, skip
      // it with a clear reason. STARTTLS (587) Sender Lists work fine.
      return { error: 'linked sender list uses implicit TLS (smtpSecure) — not supported for MTA relay yet, only STARTTLS' }
    }
    // Gmail App Passwords are always displayed/copy-pasted with spaces
    // ("xxxx xxxx xxxx xxxx") for readability, but the actual credential
    // value has no spaces in it — sending it verbatim gets rejected by
    // Google with "535 5.7.8 Username and Password not accepted" (verified
    // live). Stripping all whitespace here is safe for every other
    // provider too, since real SMTP passwords never legitimately contain
    // spaces.
    return { host: cred.senderList.smtpHost, port: cred.senderList.smtpPort, username: cred.email, password: cred.password.replace(/\s+/g, '') }
  }
  if (!vmta.relayHost || !vmta.relayPort || !vmta.relayUsername || !vmta.relayPassword) {
    return { error: 'missing relay host/port/username/password' }
  }
  return { host: vmta.relayHost, port: vmta.relayPort, username: vmta.relayUsername, password: decryptSecret(vmta.relayPassword).replace(/\s+/g, '') }
}

/** Builds a single named <virtual-mta> block for one MtaVmta row.
 *
 * type = 'direct': PMTA connects straight to the recipient's mail server
 * from sourceIp, presenting heloDomain — same shape as the bundled
 * vmta.tpl, just rendered per-row instead of once per server.
 *
 * type = 'relay': PMTA instead forwards through an upstream authenticated
 * SMTP host — except it never talks TLS to that host directly. This PMTA
 * build (v4.0r8, 2012) is statically linked against OpenSSL 1.0.0i, which
 * physically has no TLSv1.1/1.2 support at all (confirmed: the binary only
 * exports SSLv23_method/TLSv1_method, nothing newer) — modern mail servers
 * (Seznam, Gmail, ...) reject its handshake outright ("tlsv1 alert
 * protocol version"), and no PMTA config directive can fix that since the
 * capability simply isn't compiled in.
 *
 * The fix: route through a local stunnel instance instead (see
 * renderStunnelConfig/applyStunnelConfig below) — stunnel uses the OS's own
 * modern OpenSSL to do the real STARTTLS+TLS1.2+ handshake to the upstream.
 * It doesn't present that plain local socket straight to PMTA though — a
 * small rewrite proxy (pmta_rewrite_proxy.pl, see renderRewriteTargetsConfig)
 * sits in between to strip a MAIL-FROM parameter PMTA unconditionally
 * appends that some providers hard-reject (see that function's comment).
 * So here we route to the *rewrite proxy's* local port (which itself talks
 * to stunnel, not the real host/port directly), and skip use-starttls
 * entirely (PMTA doesn't need to attempt it — the local connection is
 * never encrypted, stunnel handles that transparently further down the
 * chain). smtp-source-ip is only included when a sourceIp was actually
 * provided (most single-IP VPSes don't need one).
 *
 * `dkim` is only ever passed (and only ever applied) for direct-type rows —
 * relay rows forward through an upstream account that signs (or doesn't)
 * with its own domain, so this app signing on top would be both
 * unnecessary and wrong (it would sign as AppSetting.dkimDomain even though
 * the relayed From address is some other domain entirely). See
 * AppSetting.dkimSelector/dkimDomain/dkimPrivateKey and
 * applyVmtaConfigs's upload of the key file this `keyPath` points at. */
function renderVmtaBlock(
  vmta: VmtaRow,
  creds?: { host: string, port: number, username: string, password: string, localPort: number },
  dkim?: { selector: string, domain: string, keyPath: string }
): string {
  if (vmta.type === 'relay' && creds) {
    const lines = [`<virtual-mta ${vmta.name}>`]
    if (vmta.sourceIp) lines.push(`    smtp-source-ip ${vmta.sourceIp}`)
    lines.push(
      '    <domain *>',
      '        use-unencrypted-plain-auth yes',
      `        auth-username ${pmtaQuote(creds.username)}`,
      `        auth-password ${pmtaQuote(creds.password)}`,
      `        route 127.0.0.1:${creds.localPort}`,
      '    </domain>',
      '</virtual-mta>'
    )
    return lines.join('\n')
  }

  const lines = [
    `<virtual-mta ${vmta.name}>`,
    `    smtp-source-host ${vmta.sourceIp} ${pmtaQuote(vmta.heloDomain ?? '')}`
  ]
  if (dkim) {
    lines.push(
      `    domain-key ${dkim.selector},${dkim.domain},${dkim.keyPath}`,
      '    <domain *>',
      '        dkim-sign yes',
      '    </domain>'
    )
  }
  lines.push('</virtual-mta>')
  return lines.join('\n')
}

/** Base local port that relay vmta files route to — this is the rewrite
 * proxy (see renderRewriteTargetsConfig below), NOT stunnel directly. One
 * per distinct (host, port) target used across this server's relay vmtas,
 * assigned deterministically (sorted, sequential) each time
 * applyVmtaConfigs runs so the vmta files and proxy/stunnel configs
 * generated in the same pass always agree, without needing to persist a
 * mapping. */
const REWRITE_PROXY_BASE_PORT = 20025

/** Base local port stunnel itself listens on — one per distinct target,
 * same indexing as REWRITE_PROXY_BASE_PORT. Only the rewrite proxy talks
 * to these ports; PMTA never does directly (see renderVmtaBlock). */
const STUNNEL_BASE_PORT = 21025

function renderStunnelConfig(targets: { host: string, port: number, stunnelPort: number }[]): string {
  const lines = ['pid = /var/run/stunnel.pid', 'client = yes', 'protocol = smtp', '']
  for (const t of targets) {
    lines.push(`[relay-${sanitizeVmtaName(`${t.host}-${t.port}`)}]`)
    lines.push(`accept = 127.0.0.1:${t.stunnelPort}`)
    lines.push(`connect = ${t.host}:${t.port}`)
    lines.push('')
  }
  return lines.join('\n')
}

/** Config file for pmta_rewrite_proxy.pl (bundled in server/assets/pmta) —
 * one "<listen_port> <connect_port>" pair per line. This proxy sits
 * between PMTA and stunnel: PMTA connects to <listen_port> (what
 * renderVmtaBlock's `route` points relay vmtas at) thinking it's talking
 * to the real server, the proxy strips the ESMTP "AUTH=" MAIL FROM
 * parameter PMTA unconditionally appends to authenticated relay
 * connections (some providers — confirmed: Seznam — hard-reject the whole
 * MAIL FROM command over this with "555 ...; missing quotes?"-style
 * errors, desyncing PMTA's pipelined RCPT/DATA and silently killing the
 * delivery; others, confirmed Gmail, tolerate it fine either way, so
 * stripping it is safe universally), then forwards everything else
 * byte-for-byte to <connect_port> — the matching local stunnel instance,
 * which does the real TLS to the actual upstream host. */
function renderRewriteTargetsConfig(targets: { rewritePort: number, stunnelPort: number }[]): string {
  return targets.map(t => `${t.rewritePort} ${t.stunnelPort}`).join('\n') + '\n'
}

/** Parses MtaServer.trustedRelayIps ("one IP/CIDR per line", commas also
 * tolerated) into a deduplicated list, excluding 127.0.0.1 since that's
 * always separately/implicitly trusted in pmta_sources.conf regardless of
 * this list. */
export function parseTrustedRelayIps(raw: string): string[] {
  const items = raw
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(s => s.length > 0 && s !== '127.0.0.1')
  return Array.from(new Set(items))
}

/** Renders the extra <source IP> ... </source> blocks appended into
 * pmta_sources.conf for each additionally-trusted IP/CIDR — same shape as
 * the bundled 127.0.0.1 block (always-allow-relaying, since these are
 * meant for trusted app servers relaying campaign mail, not just anyone
 * connecting). */
function renderExtraSourceBlocks(ips: string[]): string {
  return ips.map(ip => `<source ${ip}>
    always-allow-relaying yes
    process-x-virtual-mta yes
    max-message-size unlimited
    smtp-service yes
    allow-mailmerge yes
    log-connections yes
    log-commands yes
    log-data yes
</source>`).join('\n\n')
}

/** Renders a single <smtp-user>/<source {auth}> pair — one real inbound
 * SMTP-AUTH account for this app to connect with (see
 * MtaServer.appAuthUsername's doc comment in schema.prisma for why this
 * exists at all). `{auth}` is PMTA's reserved source name specifically for
 * this purpose (per its own docs: "if no source for <smtp-user> is
 * specified, <source {auth}> will be used") — its settings apply to any
 * connection that successfully authenticates as this user, regardless of
 * which IP it connects from. process-x-virtual-mta yes here is what lets
 * the X-virtual-MTA header (see ip-warmup's mailer.ts) actually pick a
 * VirtualMTA once authenticated — same as the IP-trusted <source> blocks
 * in pmta_sources.conf already have. */
function renderSmtpUsersConfig(username: string, password: string): string {
  return `<smtp-user ${username}>
    password ${pmtaQuote(password)}
    source {auth}
</smtp-user>

<source {auth}>
    always-allow-relaying yes
    process-x-virtual-mta yes
    max-message-size unlimited
    smtp-service yes
    allow-mailmerge yes
    log-connections yes
    log-commands yes
    log-data yes
</source>
`
}

/**
 * Self-heals CentOS/CentOS Stream repo files that still point at
 * mirrorlist.centos.org (shut down once each release went EOL — CentOS
 * Linux 7/8 in 2024/2021, CentOS Stream 8 in May 2024). No-ops on
 * non-CentOS RHEL-family systems (Rocky/Alma ship their own repo files,
 * not CentOS-*.repo, and have working mirrors already).
 *
 * Deliberately unconditional rather than "detect then fix": `dnf/yum
 * repolist` can exit 0 and only warn even when a repo's metadata fails to
 * sync (it just skips that repo), so probing for "is it broken" first is
 * unreliable — the real failure only surfaces later, deep inside
 * `install`. The sed fix is idempotent (no-ops harmlessly if repos are
 * already pointed at vault.centos.org or a real mirror), so it's simpler
 * and more robust to just always apply it, then verify with `makecache`
 * (which, unlike repolist, does fail hard if any enabled repo is broken).
 *
 * This is a best-effort community archive, not an official CentOS
 * service — if vault.centos.org is ever taken down too, or never mirrored
 * a given release, this will still fail, just with a clearer error.
 */
async function repairDeadCentosRepos(ssh: NodeSSH, pkgManager: 'yum' | 'dnf', log: LogFn) {
  const hasCentosRepos = await ssh.execCommand('ls /etc/yum.repos.d/CentOS-*.repo 2>/dev/null')
  if (!hasCentosRepos.stdout.trim()) {
    return // not CentOS (e.g. Rocky/Alma) — nothing for this fix to do
  }

  await log(
    'Pointing /etc/yum.repos.d/CentOS-*.repo at vault.centos.org instead of the decommissioned '
    + 'mirrorlist.centos.org (CentOS Linux/Stream repos go dark once a release hits EOL). '
    + 'Note: this is a best-effort community archive, not an official CentOS service.'
  )

  await run(ssh, "sed -i 's/^mirrorlist=/#mirrorlist=/' /etc/yum.repos.d/CentOS-*.repo", log)
  await run(ssh, "sed -i 's|^#baseurl=http://mirror.centos.org|baseurl=http://vault.centos.org|' /etc/yum.repos.d/CentOS-*.repo", log)
  await run(ssh, `${pkgManager} clean all`, log)

  const check = await ssh.execCommand(`${pkgManager} makecache`)
  if (check.code !== 0) {
    await log(check.stdout.trim())
    await log(check.stderr.trim())
    throw new Error(
      'Repos are still unreachable after repointing to vault.centos.org — this release may not be '
      + 'archived there (or the archive is down). Reinstall the VPS with an actively maintained OS '
      + '(Rocky Linux, AlmaLinux, or CentOS Stream 9) instead.'
    )
  }
  await log('Repo metadata refreshed successfully via vault.centos.org.')
}

/**
 * Kicks off (without awaiting the whole thing) a PMTA install on the given
 * MtaServer over SSH. Mirrors campaignEngine.startCampaign's fire-and-forget
 * shape: this function validates + flips status synchronously (so the API
 * route can await just that much and return quickly), then lets the actual
 * SSH work continue in the background, checkpointing progress into
 * MtaServer.installLog/status as it goes.
 */
export async function startMtaServerInstall(serverId: number) {
  const server = await prisma.mtaServer.findUnique({ where: { id: serverId } })
  if (!server) throw new Error('Server not found')
  if (isInstalling(serverId)) throw new Error('An install is already in progress for this server')

  await prisma.mtaServer.update({
    where: { id: serverId },
    data: { status: 'installing', installLog: '', installedAt: null }
  })

  const controller = registerInstall(serverId)
  void runInstall(serverId, controller)
}

export function cancelMtaServerInstall(serverId: number) {
  const controller = getInstallController(serverId)
  if (controller) controller.cancelRequested = true
}

async function runInstall(serverId: number, controller: InstallController) {
  let logBuffer = ''
  const appendLog: LogFn = async (line) => {
    logBuffer += (logBuffer ? '\n' : '') + line
    await prisma.mtaServer.update({ where: { id: serverId }, data: { installLog: logBuffer } }).catch(() => {})
  }

  const checkCancelled = () => {
    if (controller.cancelRequested) throw new Error('Install cancelled')
  }

  const ssh = new NodeSSH()
  let tmpDir: string | undefined

  try {
    const server = await prisma.mtaServer.findUniqueOrThrow({ where: { id: serverId } })
    const password = decryptSecret(server.sshPassword)

    // Make sure the baseline VMTAs (Direct + default relay presets) exist
    // before we even connect — pure DB work, and applyVmtaConfigs() further
    // down will pick up whatever's here once it renders/uploads everything.
    await ensureDefaultVmtas(serverId, server.host, appendLog)

    await appendLog(`Connecting to ${server.host}:${server.sshPort} as ${server.sshUser}...`)
    await ssh.connect({
      host: server.host,
      port: server.sshPort,
      username: server.sshUser,
      password,
      readyTimeout: 20000
    })
    await appendLog('Connected.')

    // 1. Detect architecture, pick the matching rpm bundled in this repo.
    checkCancelled()
    const archResult = await run(ssh, 'uname -m', appendLog)
    const arch = archResult.stdout.trim()
    const rpmFile = arch === 'x86_64' ? 'pmta64.rpm' : 'pmta32.rpm'
    await appendLog(`Detected architecture "${arch}" -> using ${rpmFile}`)

    // 1b. The bundled installer only ships .rpm packages, so this only
    // works on RHEL/CentOS/Rocky/Alma-family VPSes (yum or, on newer
    // releases, dnf) — same restriction the original iResponse tool had
    // (it only ever targeted CentOS 7). Detect this up front with a clear
    // error instead of blindly running `yum` and failing on "command not
    // found" partway through.
    checkCancelled()
    const pkgManagerResult = await ssh.execCommand('command -v dnf || command -v yum || true')
    const pkgManagerPath = pkgManagerResult.stdout.trim()
    const pkgManager = pkgManagerPath.includes('dnf') ? 'dnf' : (pkgManagerPath ? 'yum' : null)
    if (!pkgManager) {
      const aptCheck = await ssh.execCommand('command -v apt-get || true')
      if (aptCheck.stdout.trim()) {
        throw new Error(
          'This VPS is Debian/Ubuntu-based (apt), but the bundled PMTA installer only supports '
          + 'RHEL/CentOS/Rocky/Alma-family systems (yum/dnf + .rpm packages). Provision a CentOS-family '
          + 'VPS instead — support for Debian/Ubuntu would need separate .deb packages, which aren\'t bundled.'
        )
      }
      throw new Error('Could not detect a supported package manager (yum/dnf) on this VPS.')
    }
    await appendLog(`Detected package manager: ${pkgManager}`)

    // 1c. EOL RHEL-family releases (CentOS Linux 7/8, CentOS Stream 8, ...)
    // have their repos pointed at mirrorlist.centos.org, which was
    // decommissioned once those releases went EOL — `yum`/`dnf install`
    // then fails with a DNS resolution error before it even gets to
    // downloading anything. Probe for that up front and self-heal by
    // repointing the repo files at the community vault.centos.org archive
    // (the standard fix for this), instead of failing deep inside the
    // first real install command with a confusing curl error.
    checkCancelled()
    await repairDeadCentosRepos(ssh, pkgManager, appendLog)

    // 2. Minimal dependencies PMTA/the install itself needs. `perl` (with
    // its core modules — Cwd, File::Temp, POSIX, strict, vars — all bundled
    // with perl-libs) is required by the PMTA rpm's own post-install
    // scripts. On EL8-family systems specifically, Perl was modularized and
    // Getopt::Long/Storable/Time::Local got split into separate sub-packages
    // that plain `perl` no longer pulls in automatically (unlike EL7/EL9),
    // so they're listed explicitly here too. `stunnel` is for relay VMTAs —
    // see applyVmtaConfigs/renderVmtaBlock — installed upfront here so it's
    // already present by the time any relay is configured (applyVmtaConfigs
    // also installs it lazily on its own if it's somehow still missing).
    checkCancelled()
    await run(ssh, `${pkgManager} install -y wget cronie perl perl-Getopt-Long perl-Storable perl-Time-Local stunnel`, appendLog)

    // 3. Upload + install the PMTA rpm. --replacepkgs makes this safe to
    // re-run (e.g. retrying a failed install after PMTA already got
    // installed successfully on a previous attempt) — plain `rpm -Uvh`
    // refuses with "package ... is already installed" otherwise, since
    // it's not actually a version upgrade.
    checkCancelled()
    await appendLog(`Uploading ${rpmFile}...`)
    await ssh.putFile(join(ASSETS_DIR, 'rpms', rpmFile), '/tmp/pmta.rpm')
    await run(ssh, 'rpm -Uvh --replacepkgs /tmp/pmta.rpm', appendLog)

    // 4. Lay out PMTA's config + spool directories, then render + upload
    // the bundled config templates into them. PMTA drops root privileges
    // at startup (runs as the unprivileged `pmta` system user its own rpm
    // creates, per "run-as-root no" in pmta_http.conf) — so every
    // directory it needs to *write* into (accounting output, and the
    // mail-pickup spool referenced by pmta_mail_access.conf) has to be
    // owned by that user, not just exist. The rpm already sets this up
    // correctly for its own /var/spool/pmta, but everything we create
    // ourselves defaults to root:root and needs fixing up explicitly.
    checkCancelled()
    await run(
      ssh,
      'mkdir -p /etc/pmta/parameters /etc/pmta/vmtas /etc/pmta/bounces/archived '
      + '/etc/pmta/delivered/archived /etc/pmta/deffered /var/spool/pmta/pickup /var/spool/pmta/bad',
      appendLog
    )
    await run(
      ssh,
      'id -u pmta >/dev/null 2>&1 && chown -R pmta:pmta /etc/pmta/bounces /etc/pmta/delivered '
      + '/etc/pmta/deffered /var/spool/pmta/pickup /var/spool/pmta/bad '
      + '|| echo "pmta system user not found — leaving ownership as-is"',
      appendLog
    )

    tmpDir = await mkdtemp(join(tmpdir(), 'pmta-install-'))

    await appendLog('Uploading base config (/etc/pmta/config)...')
    await ssh.putFile(join(ASSETS_DIR, 'configs', 'config'), '/etc/pmta/config')

    // Computed up front (before rendering pmta_smtp_listener.conf below) so
    // its total-max-smtp-in and the matching systemd LimitNOFILE/LimitNPROC
    // override (applied right after this loop) always agree with what this
    // specific host's kernel ceilings can actually support — see
    // computeResourceLimits's comment for why this matters (PowerMTA
    // refuses to start at all otherwise, on small VPSes).
    checkCancelled()
    const resourceLimits = await computeResourceLimits(ssh, tmpDir, appendLog)

    const paramsDir = join(ASSETS_DIR, 'configs', 'parameters')
    const paramFiles = await readdir(paramsDir)
    for (const file of paramFiles) {
      checkCancelled()
      let content = await readFile(join(paramsDir, file), 'utf8')
      if (file === 'pmta_http.conf') {
        content = renderTemplate(content, {
          http_port: String(server.pmtaHttpPort),
          // The bundled default only opens the monitor to 127.0.0.1/::1 plus
          // an "$p_host" line for one extra allowed source — point that at
          // "0/0" so the monitor is reachable from wherever the app runs,
          // since we're accessing it directly (no reverse proxy) per an
          // iframe pointed straight at http://host:pmtaHttpPort.
          host: 'http-access 0/0 monitor'
        })
      }
      if (file === 'pmta_sources.conf') {
        // Additional trusted app-server IPs (beyond the bundled 127.0.0.1
        // block) allowed to relay mail through this PMTA without auth — see
        // MtaServer.trustedRelayIps / applyTrustedRelayIps() below. Persisted
        // in the DB so a later reinstall picks up whatever's been trusted
        // since, without needing to redo this by hand.
        content = renderTemplate(content, {
          extra_sources: renderExtraSourceBlocks(parseTrustedRelayIps(server.trustedRelayIps))
        })
      }
      if (file === 'pmta_smtp_listener.conf') {
        content = renderTemplate(content, { total_max_smtp_in: String(resourceLimits.totalMaxSmtpIn) })
      }
      const localPath = join(tmpDir, file)
      await writeFile(localPath, content, 'utf8')
      await ssh.putFile(localPath, `/etc/pmta/parameters/${file}`)
      await appendLog(`Uploaded /etc/pmta/parameters/${file}`)
    }

    // 5. Render + upload every configured <virtual-mta> block for this
    // server (direct and/or relay identities — see MtaVmta) and clean up
    // any stale ones. Restart is deferred to step 7 below (which restarts
    // both pmta + pmtahttp together), so skip it here.
    checkCancelled()
    await applyVmtaConfigs(serverId, { ssh, appendLog, skipRestart: true })

    // 6. Upload the account's real PMTA license, if one has been entered in
    // Settings. Without it PMTA runs in its own unlicensed/trial mode.
    checkCancelled()
    const appSetting = await prisma.appSetting.findUnique({ where: { id: 1 } })
    if (appSetting?.pmtaLicense?.trim()) {
      const licenseLocalPath = join(tmpDir, 'license')
      await writeFile(licenseLocalPath, appSetting.pmtaLicense, 'utf8')
      await ssh.putFile(licenseLocalPath, '/etc/pmta/license')
      await appendLog('Uploaded PMTA license.')
    } else {
      await appendLog('No PMTA license configured in Settings — skipping (PMTA will run unlicensed).')
    }

    // 6.5. Write the systemd override for the LimitNOFILE/LimitNPROC values
    // computed above (resourceLimits) — without these, the total-max-smtp-in
    // rendered into pmta_smtp_listener.conf earlier just shifts the
    // bottleneck to "too many open files"/"too many processes" (or, if left
    // at this app's old hardcoded 1,536,000 default, fails outright with
    // "Insufficient process resources" on anything smaller than a huge
    // dedicated mail server). See applySmtpListenerConfig for the standalone
    // equivalent used to retrofit already-installed servers.
    checkCancelled()
    await run(ssh, 'mkdir -p /etc/systemd/system/pmta.service.d', appendLog)
    const overrideLocalPath = join(tmpDir, 'override.conf')
    await writeFile(overrideLocalPath, buildSystemdLimitsOverride(resourceLimits.noFile, resourceLimits.nProc), 'utf8')
    await ssh.putFile(overrideLocalPath, '/etc/systemd/system/pmta.service.d/override.conf')
    await run(ssh, 'systemctl daemon-reload', appendLog)

    // 7. Start the services.
    checkCancelled()
    await run(ssh, 'systemctl enable pmta pmtahttp', appendLog)
    try {
      await run(ssh, 'systemctl restart pmta pmtahttp', appendLog)
    } catch (err) {
      // Capture the actual failure reason up front (journalctl/status, plus
      // PMTA's own startup error) instead of just "exit code 1" — PMTA logs
      // config parse errors (missing directory, bad directive, unquoted
      // value with spaces, ...) only to stdout on startup, not to its log
      // file or journalctl, so we run it directly (briefly, in foreground —
      // safe here since the failed systemctl start means nothing is bound
      // to its ports right now) to get the actual message.
      const diagnostics = await ssh.execCommand(
        'journalctl -u pmta -u pmtahttp -n 40 --no-pager; echo ---; systemctl status pmta.service pmtahttp.service --no-pager -l; echo ---; timeout 3 /usr/sbin/pmtad --debug 2>&1'
      )
      await appendLog(diagnostics.stdout.trim() || diagnostics.stderr.trim())
      throw err
    }

    // 8. Verify.
    checkCancelled()
    const status = await ssh.execCommand('systemctl is-active pmta')
    if (status.stdout.trim() !== 'active') {
      throw new Error(`pmta service did not become active (status: ${status.stdout.trim() || status.stderr.trim()})`)
    }
    await appendLog('pmta service is active.')

    await appendLog('Install complete.')
    await prisma.mtaServer.update({
      where: { id: serverId },
      data: { status: 'installed', installedAt: new Date() }
    })
  } catch (err: any) {
    await appendLog(`ERROR: ${err?.message || String(err)}`)
    await prisma.mtaServer.update({ where: { id: serverId }, data: { status: 'failed' } }).catch(() => {})
  } finally {
    ssh.dispose()
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    unregisterInstall(serverId)
  }
}

/**
 * Lightweight counterpart to the full install above: adds an IP/CIDR to
 * this server's trusted-relay list, then re-renders + re-uploads just
 * pmta_sources.conf and restarts the pmta service (no rpm/dependency work,
 * a few seconds) — used by the Campaign editor's "Add trusted IP" fix-flow
 * when this app's outbound IP isn't yet allowed to relay through a given
 * MTA server. The updated list is persisted first, so a later full
 * reinstall (runInstall above) also picks it up automatically.
 */
export async function addTrustedRelayIp(serverId: number, ip: string) {
  if (isInstalling(serverId)) throw new Error('An install is already in progress for this server')

  const server = await prisma.mtaServer.findUnique({ where: { id: serverId } })
  if (!server) throw new Error('Server not found')
  if (server.status !== 'installed') throw new Error('Server must be installed before trusted IPs can be applied')

  const current = parseTrustedRelayIps(server.trustedRelayIps)
  if (!current.includes(ip)) current.push(ip)
  const trustedRelayIps = current.join('\n')

  const ssh = new NodeSSH()
  let tmpDir: string | undefined
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    tmpDir = await mkdtemp(join(tmpdir(), 'pmta-trusted-ips-'))
    const raw = await readFile(join(ASSETS_DIR, 'configs', 'parameters', 'pmta_sources.conf'), 'utf8')
    const content = renderTemplate(raw, { extra_sources: renderExtraSourceBlocks(current) })
    const localPath = join(tmpDir, 'pmta_sources.conf')
    await writeFile(localPath, content, 'utf8')
    await ssh.putFile(localPath, '/etc/pmta/parameters/pmta_sources.conf')

    const restart = await ssh.execCommand('systemctl restart pmta')
    if (restart.code !== 0) {
      const debug = await ssh.execCommand('timeout 3 /usr/sbin/pmtad --debug 2>&1')
      const reason = debug.stdout.trim() || debug.stderr.trim()
      throw new Error(`pmta restart failed (exit ${restart.code}): ${restart.stderr.trim() || restart.stdout.trim()}${reason ? `\n${reason}` : ''}`)
    }

    await prisma.mtaServer.update({
      where: { id: serverId },
      data: {
        trustedRelayIps,
        installLog: `${server.installLog}\nAdded trusted relay IP ${ip} and restarted pmta.`
      }
    })
  } finally {
    ssh.dispose()
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Lightweight counterpart to the full install, same shape as
 * addTrustedRelayIp above: re-renders + re-uploads just
 * pmta_smtp_listener.conf (total-max-smtp-in / smtp-await-slot) plus a
 * safely-computed systemd LimitNOFILE/LimitNPROC override and sysctl
 * fs.nr_open/fs.file-max/kernel.pid_max/net.core.somaxconn bump, then
 * restarts pmta so the new inbound-connection-slot ceiling actually takes
 * effect — no rpm/dependency work, a few seconds of listener downtime. Used
 * by the "Raise inbound connection limit" fix-flow when a campaign is
 * hitting PMTA's "421 ... out of connection slots" error. Also folded into
 * runInstall() so fresh installs get this from day one.
 *
 * Backs up the previous override.conf (or notes that none existed) before
 * writing the new one, and if the subsequent restart fails or doesn't come
 * up active, automatically restores the previous override + restarts again
 * so a bad push can never leave a previously-working server down — this
 * function used to just throw and leave pmta stopped (LimitNOFILE=2000000
 * exceeded the default fs.nr_open of 1,048,576, so the restart's start half
 * failed and nothing came back up; separately, total-max-smtp-in's old
 * hardcoded 1,536,000 default required ~1.5M processes/~6.15M open files
 * that small VPSes could never clear no matter how high LimitNOFILE/
 * LimitNPROC were pushed — see computeResourceLimits).
 */
export async function applySmtpListenerConfig(serverId: number) {
  if (isInstalling(serverId)) throw new Error('An install is already in progress for this server')

  const server = await prisma.mtaServer.findUnique({ where: { id: serverId } })
  if (!server) throw new Error('Server not found')
  if (server.status !== 'installed') throw new Error('Server must be installed before the SMTP listener config can be applied')

  const ssh = new NodeSSH()
  let tmpDir: string | undefined
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    tmpDir = await mkdtemp(join(tmpdir(), 'pmta-smtp-listener-'))
    const noop: LogFn = async () => {}

    // Back up whatever's currently in place (listener conf + systemd
    // override) so we can restore it exactly if the restart below fails.
    const prevListener = await ssh.execCommand('cat /etc/pmta/parameters/pmta_smtp_listener.conf 2>/dev/null')
    const prevOverrideResult = await ssh.execCommand('cat /etc/systemd/system/pmta.service.d/override.conf 2>/dev/null')
    const prevOverrideExisted = prevOverrideResult.code === 0
    const prevOverride = prevOverrideResult.stdout

    const rollback = async (reason: string): Promise<never> => {
      await ssh.execCommand(
        `cat <<'PMTA_LISTENER_EOF' > /etc/pmta/parameters/pmta_smtp_listener.conf\n${prevListener.stdout}\nPMTA_LISTENER_EOF`
      )
      if (prevOverrideExisted) {
        await ssh.execCommand(`cat <<'PMTA_OVERRIDE_EOF' > /etc/systemd/system/pmta.service.d/override.conf\n${prevOverride}\nPMTA_OVERRIDE_EOF`)
      } else {
        await ssh.execCommand('rm -f /etc/systemd/system/pmta.service.d/override.conf')
      }
      await ssh.execCommand('systemctl daemon-reload')
      const recovered = await ssh.execCommand('systemctl restart pmta')
      const recoveredOk = recovered.code === 0 && (await ssh.execCommand('systemctl is-active pmta')).stdout.trim() === 'active'
      await prisma.mtaServer.update({
        where: { id: serverId },
        data: {
          installLog: `${server.installLog}\nFailed to apply raised SMTP inbound connection limits: ${reason}. ${recoveredOk ? 'Automatically rolled back and pmta is active again.' : 'Attempted automatic rollback but pmta may still be down — check it manually.'}`
        }
      })
      throw new Error(`${reason}${recoveredOk ? ' (automatically rolled back — pmta is running again with the previous config)' : ' (rollback attempted but pmta may still be down — check it manually via SSH)'}`)
    }

    // sysctl (raising fs.nr_open/kernel.pid_max) is applied BEFORE
    // computing/writing the systemd override, so whatever
    // LimitNOFILE/LimitNPROC we pick (and the total-max-smtp-in rendered
    // into the listener conf below) are guaranteed to be ones the kernel
    // will actually accept.
    let resourceLimits: ResourceLimits
    try {
      resourceLimits = await computeResourceLimits(ssh, tmpDir, noop)
    } catch (err: any) {
      return await rollback(`could not safely compute resource limits: ${err?.message || String(err)}`)
    }

    const listenerLocalPath = join(tmpDir, 'pmta_smtp_listener.conf')
    const listenerTemplate = await readFile(join(ASSETS_DIR, 'configs', 'parameters', 'pmta_smtp_listener.conf'), 'utf8')
    await writeFile(listenerLocalPath, renderTemplate(listenerTemplate, { total_max_smtp_in: String(resourceLimits.totalMaxSmtpIn) }), 'utf8')
    await ssh.putFile(listenerLocalPath, '/etc/pmta/parameters/pmta_smtp_listener.conf')

    await run(ssh, 'mkdir -p /etc/systemd/system/pmta.service.d', noop)
    const overrideLocalPath = join(tmpDir, 'override.conf')
    await writeFile(overrideLocalPath, buildSystemdLimitsOverride(resourceLimits.noFile, resourceLimits.nProc), 'utf8')
    await ssh.putFile(overrideLocalPath, '/etc/systemd/system/pmta.service.d/override.conf')

    await run(ssh, 'systemctl daemon-reload', noop)

    const restart = await ssh.execCommand('systemctl restart pmta')
    if (restart.code !== 0) {
      const debug = await ssh.execCommand('timeout 3 /usr/sbin/pmtad --debug 2>&1')
      const reason = debug.stdout.trim() || debug.stderr.trim()
      return await rollback(`pmta restart failed (exit ${restart.code}): ${restart.stderr.trim() || restart.stdout.trim()}${reason ? ` — ${reason}` : ''}`)
    }
    const status = await ssh.execCommand('systemctl is-active pmta')
    if (status.stdout.trim() !== 'active') {
      return await rollback(`pmta did not become active after restart (status: ${status.stdout.trim() || status.stderr.trim()})`)
    }

    await prisma.mtaServer.update({
      where: { id: serverId },
      data: {
        installLog: `${server.installLog}\nApplied SMTP inbound connection limits (total-max-smtp-in ${resourceLimits.totalMaxSmtpIn}, LimitNOFILE ${resourceLimits.noFile}, LimitNPROC ${resourceLimits.nProc}) and restarted pmta.`
      }
    })
  } finally {
    ssh.dispose()
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Renders + uploads every MtaVmta row configured for this server into its
 * own /etc/pmta/vmtas/<name>.conf, removes any stale files no longer backed
 * by a row (so deleted VMTAs actually disappear from the box too), and
 * restarts pmta so the change takes effect — all without a full RPM
 * reinstall. Used by:
 *   - the vmta CRUD endpoints (create/update/delete), applied immediately
 *   - a manual "Reapply VMTA configs" button, for drift-repair
 *   - runInstall() itself (via an already-open ssh connection + skipRestart,
 *     since that flow does its own combined pmta+pmtahttp restart afterwards)
 *
 * A single bad row (e.g. a 'direct' one still missing sourceIp) is skipped
 * with a logged warning rather than aborting the whole apply, so one
 * incomplete/needs-review VMTA doesn't block the others from going live.
 */
export interface ApplyVmtaConfigsResult {
  uploaded: number
  skipped: number
  failed: { name: string, error: string }[]
}

/** Splits `items` into chunks of at most `size` — used to keep remote shell
 * commands (e.g. bulk `rm -f`) from growing unboundedly long when there are
 * thousands of vmtas. */
function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

export async function applyVmtaConfigs(serverId: number, opts?: { ssh?: NodeSSH, appendLog?: LogFn, skipRestart?: boolean }): Promise<ApplyVmtaConfigsResult> {
  const server = await prisma.mtaServer.findUniqueOrThrow({ where: { id: serverId } })
  const vmtas = await prisma.mtaVmta.findMany({
    where: { mtaServerId: serverId },
    orderBy: { id: 'asc' },
    include: {
      senderCredential: {
        select: { email: true, password: true, banned: true, senderList: { select: { smtpHost: true, smtpPort: true, smtpSecure: true } } }
      }
    }
  })

  const log: LogFn = opts?.appendLog || (async () => {})
  const ssh = opts?.ssh || new NodeSSH()
  const ownsSsh = !opts?.ssh
  let tmpDir: string | undefined
  const result: ApplyVmtaConfigsResult = { uploaded: 0, skipped: 0, failed: [] }

  try {
    if (ownsSsh) {
      const password = decryptSecret(server.sshPassword)
      await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })
    }

    tmpDir = await mkdtemp(join(tmpdir(), 'pmta-vmtas-'))
    // Vmta conf files render into their own subdirectory — stunnel.conf
    // (written directly into tmpDir below) must NOT end up in here, since
    // the whole directory gets bulk-uploaded via putDirectory() straight
    // into /etc/pmta/vmtas further down.
    const vmtaFilesDir = join(tmpDir, 'vmtas')
    await mkdir(vmtaFilesDir)

    // DKIM (see AppSetting.dkimSelector/dkimDomain/dkimPrivateKey) — one
    // account-wide keypair, uploaded here (idempotent, cheap) and referenced
    // from every direct VMTA rendered below. Only actually uploaded/used
    // when all three fields are populated; otherwise direct VMTAs render
    // with no DKIM directives at all, same as before this existed.
    const appSetting = await prisma.appSetting.findUnique({ where: { id: 1 } })
    let dkim: { selector: string, domain: string, keyPath: string } | undefined
    if (appSetting?.dkimSelector?.trim() && appSetting?.dkimDomain?.trim() && appSetting?.dkimPrivateKey?.trim()) {
      const selector = appSetting.dkimSelector.trim()
      const keyPath = `/etc/pmta/dkim/${selector}.private.pem`
      await run(ssh, 'mkdir -p /etc/pmta/dkim', log)
      const keyLocalPath = join(tmpDir, `${selector}.private.pem`)
      await writeFile(keyLocalPath, appSetting.dkimPrivateKey, 'utf8')
      await ssh.putFile(keyLocalPath, keyPath)
      // Matches the permissions PMTA's own rpm sets on a hand-configured
      // key (pmta:pmta, 0600) — readable only by the user PMTA actually
      // runs as after it drops root at startup.
      await ssh.execCommand(`id -u pmta >/dev/null 2>&1 && chown pmta:pmta ${keyPath} && chmod 600 ${keyPath} || chmod 600 ${keyPath}`)
      dkim = { selector, domain: appSetting.dkimDomain.trim(), keyPath }
      await log(`Uploaded DKIM private key for selector "${selector}" (domain ${dkim.domain}).`)
    }

    // Real inbound SMTP-AUTH account for this app to connect with (see
    // MtaServer.appAuthUsername/appAuthPasswordEncrypted's doc comment for
    // why this is required, not optional, despite trustedRelayIps already
    // allowing this IP to relay). Only rendered/uploaded when both fields
    // are set; otherwise no account exists and PMTA will reject any AUTH
    // attempt as before (clients relying purely on IP-trust, with no
    // smtpUsername/smtpPassword configured at all, are unaffected either
    // way since they'd never attempt AUTH in the first place).
    if (server.appAuthUsername?.trim() && server.appAuthPasswordEncrypted) {
      const username = server.appAuthUsername.trim()
      const password = decryptSecret(server.appAuthPasswordEncrypted)
      const usersConfPath = join(tmpDir, 'pmta_smtp_users.conf')
      await writeFile(usersConfPath, renderSmtpUsersConfig(username, password), 'utf8')
      await ssh.putFile(usersConfPath, '/etc/pmta/parameters/pmta_smtp_users.conf')
      await log(`Uploaded SMTP-AUTH account "${username}".`)
    }

    // First pass: resolve every relay vmta's creds so we know the full set
    // of distinct upstream (host, port) targets that need a local stunnel
    // tunnel + rewrite proxy listener — assigned deterministically (sorted,
    // sequential) so this pass and the vmta-rendering pass below always
    // agree, without having to persist a port mapping anywhere.
    const relayResolved = new Map<string, { host: string, port: number, username: string, password: string }>()
    for (const vmta of vmtas) {
      if (vmta.type !== 'relay') continue
      const creds = resolveRelayCreds(vmta)
      if ('error' in creds) continue
      relayResolved.set(vmta.name, creds)
    }
    const targetKey = (host: string, port: number) => `${host}:${port}`
    const distinctTargets = [...new Set([...relayResolved.values()].map(c => targetKey(c.host, c.port)))].sort()
    const rewritePortByTarget = new Map(distinctTargets.map((key, i) => [key, REWRITE_PROXY_BASE_PORT + i]))
    const stunnelPortByTarget = new Map(distinctTargets.map((key, i) => [key, STUNNEL_BASE_PORT + i]))

    if (distinctTargets.length > 0) {
      // Route relay VMTAs through a local stunnel + rewrite proxy chain
      // instead of talking TLS directly (see renderVmtaBlock's comment for
      // why) — stunnel uses the OS's own modern OpenSSL, PMTA's bundled
      // one physically can't do TLS 1.1/1.2 at all; the rewrite proxy
      // strips a MAIL-FROM parameter PMTA unconditionally sends that some
      // providers reject outright (see renderRewriteTargetsConfig).
      // Install is idempotent/cheap, safe to run on every apply (covers
      // already-installed servers picking this up for the first time, not
      // just fresh installs).
      await ssh.execCommand('rpm -q stunnel >/dev/null 2>&1 || (yum install -y stunnel || dnf install -y stunnel)')

      const stunnelTargets = distinctTargets.map((key) => {
        const [host, portStr] = key.split(':')
        return { host: host!, port: Number(portStr), stunnelPort: stunnelPortByTarget.get(key)! }
      })
      const stunnelConfPath = join(tmpDir, 'stunnel.conf')
      await writeFile(stunnelConfPath, renderStunnelConfig(stunnelTargets), 'utf8')
      await ssh.putFile(stunnelConfPath, '/etc/stunnel/stunnel.conf')

      const stunnelRestart = await ssh.execCommand('systemctl enable --now stunnel && systemctl restart stunnel')
      if (stunnelRestart.code !== 0) {
        await log(`Warning: stunnel restart failed (exit ${stunnelRestart.code}): ${stunnelRestart.stderr.trim() || stunnelRestart.stdout.trim()}`)
      } else {
        await log(`stunnel configured with ${distinctTargets.length} relay target(s), restarted.`)
      }

      // Rewrite proxy: bundled perl script + a systemd unit to keep it
      // running, both (re)installed idempotently on every apply so an
      // already-installed server picks this up too. The targets config
      // (which port pairs with which) is regenerated and the service
      // restarted every time, same as stunnel above.
      const proxyScript = await readFile(join(ASSETS_DIR, 'pmta_rewrite_proxy.pl'), 'utf8')
      const proxyScriptPath = join(tmpDir, 'pmta_rewrite_proxy.pl')
      await writeFile(proxyScriptPath, proxyScript, 'utf8')
      await ssh.putFile(proxyScriptPath, '/etc/pmta/pmta_rewrite_proxy.pl')

      const rewriteTargets = distinctTargets.map(key => ({
        rewritePort: rewritePortByTarget.get(key)!,
        stunnelPort: stunnelPortByTarget.get(key)!
      }))
      const rewriteConfPath = join(tmpDir, 'pmta_rewrite_targets.conf')
      await writeFile(rewriteConfPath, renderRewriteTargetsConfig(rewriteTargets), 'utf8')
      await ssh.putFile(rewriteConfPath, '/etc/pmta/pmta_rewrite_targets.conf')

      const unitPath = join(tmpDir, 'pmta-rewrite-proxy.service')
      await writeFile(unitPath, PMTA_REWRITE_PROXY_UNIT, 'utf8')
      await ssh.putFile(unitPath, '/etc/systemd/system/pmta-rewrite-proxy.service')

      const proxyRestart = await ssh.execCommand(
        'systemctl daemon-reload && systemctl enable --now pmta-rewrite-proxy && systemctl restart pmta-rewrite-proxy'
      )
      if (proxyRestart.code !== 0) {
        await log(`Warning: pmta-rewrite-proxy restart failed (exit ${proxyRestart.code}): ${proxyRestart.stderr.trim() || proxyRestart.stdout.trim()}`)
      } else {
        await log(`pmta-rewrite-proxy configured with ${distinctTargets.length} relay target(s), restarted.`)
      }
    }

    // Second pass: render every ready vmta's config into the local scratch
    // dir — pure local/DB work, fast even at thousands of rows. Rows that
    // aren't ready yet (missing IP/HELO/relay creds, or whose linked
    // credential got banned/deleted since this was generated) are skipped
    // with a logged reason rather than uploaded broken.
    const currentNames = new Set<string>()
    for (const vmta of vmtas) {
      if (vmta.type === 'direct') {
        if (!vmta.sourceIp || !vmta.heloDomain) {
          await log(`Skipping "${vmta.name}" — direct VMTA is missing a source IP and/or HELO domain (needs review).`)
          result.skipped++
          continue
        }
        await writeFile(join(vmtaFilesDir, `${vmta.name}.conf`), renderVmtaBlock(vmta, undefined, dkim), 'utf8')
        currentNames.add(vmta.name)
        continue
      }

      const creds = relayResolved.get(vmta.name)
      if (!creds) {
        const reason = resolveRelayCreds(vmta)
        await log(`Skipping "${vmta.name}" — relay VMTA ${'error' in reason ? reason.error : 'is not ready'}.`)
        result.skipped++
        continue
      }
      const localPort = rewritePortByTarget.get(targetKey(creds.host, creds.port))!
      await writeFile(join(vmtaFilesDir, `${vmta.name}.conf`), renderVmtaBlock(vmta, { ...creds, localPort }), 'utf8')
      currentNames.add(vmta.name)
    }

    // Remove stale vmta files (no longer backed by a ready DB row) before
    // uploading the current set — batched into a handful of `rm -f` calls
    // rather than one exec per file, since this server can have thousands.
    const existing = await ssh.execCommand('ls /etc/pmta/vmtas/*.conf 2>/dev/null')
    const existingNames = existing.stdout
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .map(p => p.split('/').pop()!.replace(/\.conf$/, ''))
    const staleNames = existingNames.filter(name => !currentNames.has(name))
    for (const batch of chunk(staleNames, 300)) {
      await ssh.execCommand(`rm -f ${batch.map(n => `/etc/pmta/vmtas/${n}.conf`).join(' ')}`)
    }
    if (staleNames.length > 0) await log(`Removed ${staleNames.length} stale vmta file(s).`)

    // Bulk-upload everything in parallel (with per-file error tracking) —
    // sequential ssh.putFile in a loop doesn't scale to servers with
    // thousands of relay VMTAs (one round-trip each is far too slow, and a
    // single failure used to abort the whole batch silently).
    await ssh.putDirectory(vmtaFilesDir, '/etc/pmta/vmtas', {
      recursive: false,
      concurrency: 10,
      tick: (localFile, remoteFile, error) => {
        if (error) {
          result.failed.push({ name: localFile.split('/').pop()!.replace(/\.conf$/, ''), error: error.message })
        } else {
          result.uploaded++
        }
      }
    })
    if (result.failed.length > 0) {
      await log(`Failed to upload ${result.failed.length} vmta file(s): ${result.failed.slice(0, 10).map(f => f.name).join(', ')}${result.failed.length > 10 ? ', ...' : ''}`)
    }
    await log(`Uploaded ${result.uploaded} vmta file(s)${result.skipped ? ` (${result.skipped} skipped)` : ''}.`)

    if (!opts?.skipRestart) {
      const restart = await ssh.execCommand('systemctl restart pmta')
      if (restart.code !== 0) {
        // PMTA logs config parse errors (e.g. a bad vmta file — missing
        // quotes around a value with spaces, an invalid directive, ...)
        // only to stdout on startup, not to its log file or journalctl.
        // Since the failed restart means nothing is bound to its ports
        // right now, running it directly (briefly, in foreground) is safe
        // and surfaces the actual reason instead of a generic systemd
        // "exit code 1, see journalctl" message.
        const debug = await ssh.execCommand('timeout 3 /usr/sbin/pmtad --debug 2>&1')
        const reason = debug.stdout.trim() || debug.stderr.trim()
        throw new Error(`pmta restart failed (exit ${restart.code}): ${restart.stderr.trim() || restart.stdout.trim()}${reason ? `\n${reason}` : ''}`)
      }
      await log('pmta restarted.')

      // Sanity-check that the restart actually picked up the new config —
      // PMTA's own file count should now match what we just uploaded.
      const count = await ssh.execCommand('ls /etc/pmta/vmtas/*.conf 2>/dev/null | wc -l')
      await log(`/etc/pmta/vmtas now has ${count.stdout.trim()} file(s) on disk.`)
    }
  } finally {
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    if (ownsSsh) ssh.dispose()
  }

  return result
}
