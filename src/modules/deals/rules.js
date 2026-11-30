/**
 * Confirmed default statuses which retain the duplicate-warning signal.
 * Transfers are deliberately absent because deals are not transferable.
 */
// These are the active values present in the existing data. `won` remains a
// warning candidate until its linked order is actually completed; the store
// exclusion, rather than its label, ends the claim. Do not infer any other
// legacy/proposed status without an explicit injected array.
const ACTIVE_DEAL_STATUSES = Object.freeze(['active', 'new', 'won']);

module.exports = { ACTIVE_DEAL_STATUSES };
