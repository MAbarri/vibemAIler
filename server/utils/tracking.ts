// The actual tracking-rewrite logic is pure/isomorphic and lives in
// shared/utils/tracking.ts so it can also run client-side in the campaign
// preview modal. Re-exported here so existing server-side imports
// (campaignEngine.ts) don't need to change.
export { applyTracking, type ApplyTrackingOptions, type TrackedLinkMaps } from '../../shared/utils/tracking'
