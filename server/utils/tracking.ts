// The actual tracking-rewrite logic is pure/isomorphic and lives in
// shared/utils/tracking.ts so it can also run client-side in the campaign
// preview modal. Re-exported here so existing server-side imports
// (campaignEngine.ts, server/routes/t/*) don't need to change.
export { applyTracking, isSafeRedirectUrl, type ApplyTrackingOptions } from '../../shared/utils/tracking'

// A real 1x1 transparent PNG, served as-is for the open-tracking pixel.
// Kept server-only (not needed client-side, and Buffer isn't available in
// the browser bundle).
export const TRANSPARENT_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)
