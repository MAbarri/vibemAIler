/**
 * BigInt columns (send_events, bounce_events, complaint_events,
 * engine_decisions, etc. - IDs sized for 1M+/day volume) aren't
 * JSON-serializable by default. Patch it once, globally, rather than
 * mapping every API response by hand.
 */
export default defineNitroPlugin(() => {
  // @ts-expect-error - intentional global patch
  BigInt.prototype.toJSON = function () {
    return this.toString()
  }
})
