// Shared "soft, self-healing exclusion" state for a SenderCredential —
// distinct from `banned` (permanent, requires a manual Unban click). Used
// by BOTH failure sources that can flag a credential as temporarily
// unusable:
//   - server/utils/campaignEngine.ts's catch block, for transient/quota-type
//     errors seen live on a direct SMTP send (421 connection-slot
//     exhaustion, Gmail "daily sending limit exceeded" 550, or any other
//     non-permanent-ban failure).
//   - server/utils/pmtaBounceScanner.ts, for `quota-issues` bounces PMTA
//     reports asynchronously (relay/`sendVia: 'mta'` sends never throw
//     synchronously — PMTA accepts the message for injection immediately
//     and only reports the real delivery outcome later, out of band).
//
// Backoff policy (escalating, per-credential, resets on any success):
//   - 1st qualifying failure since the last success/reset: no exclusion at
//     all yet — just arms the escalation counter (cooldownSeconds = 20).
//   - 2nd+ consecutive qualifying failure: actually excluded for
//     `cooldownSeconds` (starting at 20s), which then doubles for next time.
//   - Any successful send through the credential clears all of this back
//     to a clean slate.

const INITIAL_COOLDOWN_SECONDS = 20

export type CredentialFailureCategory = 'quota' | 'connection' | 'transient'

export interface CredentialFailureResult {
  // False on a credential's first qualifying failure since its last
  // success/reset — nothing was actually excluded yet (see policy above),
  // so the caller shouldn't zero any quota or otherwise treat it as
  // "dead for this run", just note it and move on. True from the 2nd
  // consecutive failure onward, when cooldownUntil is genuinely set.
  excluded: boolean
  cooldownUntil: Date | null
  cooldownSeconds: number
}

/**
 * Records a qualifying (non-permanent-ban, non-recipient-rejection) failure
 * against a credential, applying/escalating its cooldown per the policy
 * above. Never touches `banned`/`bannedReason`/etc — a credential can be
 * cooling down and not-banned at the same time; those are independent axes.
 * Returns the resulting state so the caller can sync it into its own
 * in-memory copy immediately, rather than re-reading from the DB.
 */
export async function recordCredentialFailure(
  credentialId: number,
  category: CredentialFailureCategory,
  reason: string
): Promise<CredentialFailureResult> {
  const labeledReason = `[${category}] ${reason}`
  const current = await prisma.senderCredential.findUnique({
    where: { id: credentialId },
    select: { cooldownSeconds: true, cooldownUntil: true }
  })
  if (!current) return { excluded: false, cooldownUntil: null, cooldownSeconds: INITIAL_COOLDOWN_SECONDS }

  // Only treat this as "consecutive" (i.e. actually escalate/exclude) if
  // it's already armed from a previous failure that hasn't been cleared by
  // a success since. A first-ever failure (or one after a clean success)
  // just arms the counter without excluding the credential yet.
  const alreadyArmed = current.cooldownSeconds !== null && current.cooldownSeconds !== undefined

  if (!alreadyArmed) {
    await prisma.senderCredential.update({
      where: { id: credentialId },
      data: {
        cooldownSeconds: INITIAL_COOLDOWN_SECONDS,
        cooldownReason: labeledReason
        // cooldownUntil deliberately left untouched (null/past) — not
        // excluded yet on this first strike.
      }
    })
    return { excluded: false, cooldownUntil: null, cooldownSeconds: INITIAL_COOLDOWN_SECONDS }
  }

  const seconds = current.cooldownSeconds!
  const cooldownUntil = new Date(Date.now() + seconds * 1000)
  await prisma.senderCredential.update({
    where: { id: credentialId },
    data: {
      cooldownUntil,
      cooldownReason: labeledReason,
      cooldownSeconds: seconds * 2
    }
  })
  return { excluded: true, cooldownUntil, cooldownSeconds: seconds * 2 }
}

/** Clears a credential's cooldown state entirely — called after any
 * successful send through it (a clean send means whatever was causing the
 * previous failures has resolved), and also from the manual unban
 * endpoints so "Unban" always leaves a credential in a fully clean state. */
export async function recordCredentialSuccess(credentialId: number): Promise<void> {
  await prisma.senderCredential.updateMany({
    where: {
      id: credentialId,
      // Skip the write entirely when there's nothing to clear — this runs
      // after every single successful send, so avoiding a no-op UPDATE on
      // the (overwhelmingly common) already-clean case matters at volume.
      OR: [
        { cooldownUntil: { not: null } },
        { cooldownReason: { not: null } },
        { cooldownSeconds: { not: null } }
      ]
    },
    data: { cooldownUntil: null, cooldownReason: null, cooldownSeconds: null }
  })
}

/** True if a credential is currently within an active cooldown window —
 * checked live (not just at campaign start/resume) so a credential
 * automatically becomes eligible again the instant its window passes, even
 * mid-run, with no manual action or restart needed. */
export function isCoolingDown(cooldownUntil: Date | null | undefined): boolean {
  return !!cooldownUntil && cooldownUntil.getTime() > Date.now()
}
