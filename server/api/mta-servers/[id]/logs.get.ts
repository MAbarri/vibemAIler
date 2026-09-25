import { NodeSSH } from 'node-ssh'

// PMTA's own /var/log/pmta/pmta.log is just a general activity/status log
// (queue-size heartbeats, file-rotation notices, startup) — it does NOT
// contain per-message bounce reasons. The actual bounce records (with the
// vmta that handled them and the real SMTP failure text) are written as
// accounting CSVs instead, per server/assets/pmta/configs/parameters/
// pmta_accounting.conf's <acct-file /etc/pmta/bounces/b.csv> block:
//   record-fields bounce bounceCat,vmta,jobId,envId,dsnDiag
// Each CSV rotates (moved to bounces/archived/) every 20s (move-interval),
// so "the bounce log" is really a directory of many small rotated files,
// not one growing file — this is why the command below has to
// find+concatenate recent files rather than just `tail` a single path.
const BOUNCES_DIR = '/etc/pmta/bounces'
const LOOKBACK = '-24 hours'
const LINE_LIMIT = 500

// Single-quotes the value for safe interpolation into a remote shell
// command — wraps it in '...' and escapes any literal single quote as
// '\'' (the standard POSIX trick), since this is going straight into a
// command string run over SSH, not a parameterized query.
function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const query = getQuery(event)
  const vmta = typeof query.vmta === 'string' ? query.vmta.trim() : ''

  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  if (server.status !== 'installed') {
    throw createError({ statusCode: 400, statusMessage: 'Server must be installed before its logs can be viewed' })
  }

  // Collects every bounce CSV (current + rotated/archived) modified within
  // the lookback window, oldest first (so the final `tail` below keeps the
  // most recent LINE_LIMIT records while still displaying them in
  // chronological order), strips each file's repeated CSV header line, then
  // — if a vmta was requested — keeps only lines mentioning it. Filtering
  // is a plain substring match rather than true CSV-column parsing (the
  // dsnDiag field can itself contain commas inside quotes, so naive
  // positional splitting isn't reliable) — vmta names are sanitized,
  // unique-per-server identifiers, so a false-positive match elsewhere on
  // a line is very unlikely in practice.
  const collect = `find ${BOUNCES_DIR} -maxdepth 2 -name '*.csv' -newermt '${LOOKBACK}' -printf '%T@ %p\\n' 2>/dev/null | sort -n | cut -d' ' -f2- | xargs -r cat 2>/dev/null | grep -v '^type,'`
  const command = vmta
    ? `${collect} | grep -F -- ${shellQuote(vmta)} | tail -n ${LINE_LIMIT}`
    : `${collect} | tail -n ${LINE_LIMIT}`

  const ssh = new NodeSSH()
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    const result = await ssh.execCommand(command)
    // The pipeline always ends in `tail`, which exits 0 regardless of
    // whether anything matched upstream — a non-zero exit here means the
    // command itself genuinely failed (e.g. find/xargs erroring out), not
    // just "no bounces found".
    if (result.code !== 0) {
      throw createError({ statusCode: 400, statusMessage: `Failed to read logs (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}` })
    }

    // PMTA's accounting CSVs use CRLF line endings — strip the trailing \r
    // left behind by a plain \n split so lines don't render with a stray
    // carriage return at the end.
    const lines = result.stdout.length
      ? result.stdout.split('\n').map(line => line.replace(/\r$/, ''))
      : []
    return { lines }
  } finally {
    ssh.dispose()
  }
})
