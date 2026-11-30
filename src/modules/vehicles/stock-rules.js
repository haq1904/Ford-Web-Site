/**
 * Confirmed Stock values from the business sign-off.  Matching is deliberately
 * exact: legacy values such as `OK` and `OK XE` are not aliases for either
 * state and must remain visible as unmapped data until it is corrected.
 */
const STOCK_SOURCE = Object.freeze({
  AVAILABLE: 'Sẵn',
  INCOMING: 'OK2S',
});

// These statuses are already concrete non-sellable states, independent of the
// Stock source label.  An active allocation is the authoritative held signal.
const NON_SELLABLE_AVAILABILITY_STATUSES = Object.freeze([
  'held',
  'allocated',
  'sold',
  'delivered',
  'locked',
  'unavailable',
]);

// An allocation is a reservation only while the vehicle has not reached an
// explicit terminal/unavailable state.
const NON_HELD_AVAILABILITY_STATUSES = Object.freeze([
  'sold',
  'delivered',
  'locked',
  'unavailable',
]);

function sourceStatusForStock(status) {
  if (status === STOCK_SOURCE.AVAILABLE) return 'available';
  if (status === STOCK_SOURCE.INCOMING) return 'incoming';
  return 'unknown';
}

module.exports = {
  STOCK_SOURCE,
  NON_SELLABLE_AVAILABILITY_STATUSES,
  NON_HELD_AVAILABILITY_STATUSES,
  sourceStatusForStock,
};
