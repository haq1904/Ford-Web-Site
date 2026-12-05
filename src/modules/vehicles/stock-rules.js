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

// Keep detailed sales access aligned with the available category of stock().
// alias and sourceParam are supplied only by server-side query builders.
function saleAvailableSql(alias, sourceParam) {
  return `(${alias}.source_status = ${sourceParam}
    AND ${alias}.availability_status = 'available'
    AND ${alias}.vin IS NOT NULL AND btrim(${alias}.vin) <> ''
    AND EXISTS (SELECT 1 FROM public.variant_colors vc
      JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
      JOIN public.vehicle_models vm ON vm.id = vv.model_id
      JOIN public.colors c ON c.id = vc.color_id
      WHERE vc.variant_id = ${alias}.variant_id AND vc.color_id = ${alias}.color_id
        AND vc.catalog_status IN ('active', 'discontinued')
        AND vv.catalog_status IN ('active', 'discontinued')
        AND vm.catalog_status IN ('active', 'discontinued')
        AND c.is_active)
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_allocations va WHERE va.vehicle_id = ${alias}.id AND va.released_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_holds vh WHERE vh.vehicle_id = ${alias}.id AND vh.ended_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_proposals vp WHERE vp.vehicle_id = ${alias}.id AND vp.status IN ('pending', 'exception_pending')))`;
}

module.exports = {
  STOCK_SOURCE,
  NON_SELLABLE_AVAILABILITY_STATUSES,
  NON_HELD_AVAILABILITY_STATUSES,
  sourceStatusForStock,
  saleAvailableSql,
};
