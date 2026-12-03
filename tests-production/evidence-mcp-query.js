'use strict';

// Prints scoped read-only SQL for an agent to execute through Supabase MCP.
// It does not connect to PostgreSQL or call MCP. Arguments are strictly typed
// before interpolation; the output includes no credentials or customer fields.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG=/^TEST-[A-Za-z0-9_-]{4,40}$/;
const [mode,tag,vehicleId,orderId,holdId] = process.argv.slice(2);
function fail(message){console.error(message);process.exitCode=1;}
if(!['worker','claims','refund','handover','queue'].includes(mode) || !TAG.test(tag || '')) {
  fail('Usage: node evidence-mcp-query.js worker TEST-run vehicle-uuid order-uuid hold-uuid | claims TEST-run vehicle-uuid | refund TEST-run order-uuid | handover TEST-run order-uuid handover-uuid | queue TEST-run variant-uuid color-uuid');
} else if (mode==='worker' && (!UUID.test(vehicleId||'')||!UUID.test(orderId||'')||!UUID.test(holdId||''))) {
  fail('worker requires vehicle, order, and hold UUIDs');
} else if (mode==='claims' && !UUID.test(vehicleId||'')) {
  fail('claims requires a vehicle UUID');
} else if (mode==='refund' && !UUID.test(vehicleId||'')) {
  fail('refund requires an order UUID');
} else if (mode==='handover' && (!UUID.test(vehicleId||'')||!UUID.test(orderId||''))) {
  fail('handover requires order and handover UUIDs');
} else if (mode==='queue' && (!UUID.test(vehicleId||'')||!UUID.test(orderId||''))) {
  fail('queue requires variant and color UUIDs');
} else if (mode==='queue') {
  console.log(`WITH candidates AS (
    SELECT o.id,o.note,MIN(c.decided_at) AS priority_at
    FROM public.sales_orders o
    JOIN public.order_approval_steps a ON a.order_id=o.id AND a.step_no=1 AND a.status='approved'
    JOIN public.order_approval_steps b ON b.order_id=o.id AND b.step_no=2 AND b.status='pending'
    JOIN public.payment_requests p ON p.order_id=o.id AND p.payment_type IN ('deposit','full') AND p.status='confirmed'
    JOIN public.payment_confirmations c ON c.payment_request_id=p.id AND c.decision='confirmed' AND c.confirmed_amount=p.amount AND c.confirmed_amount>0
    WHERE o.variant_id='${vehicleId}'::uuid AND o.color_id='${orderId}'::uuid
      AND o.cancelled_at IS NULL AND o.deleted_at IS NULL AND o.completed_at IS NULL AND o.locked_at IS NULL
      AND o.status NOT IN ('cancelled','closed','completed','delivered')
      AND (SELECT count(*) FROM public.payment_confirmations x WHERE x.payment_request_id=p.id AND x.decision='confirmed')=1
      AND NOT EXISTS(SELECT 1 FROM public.vehicle_allocations x WHERE x.order_id=o.id AND x.released_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM public.vehicle_holds x WHERE x.order_id=o.id AND x.ended_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM public.vehicle_proposals x WHERE x.order_id=o.id AND x.status IN ('pending','exception_pending'))
    GROUP BY o.id,o.note
  ) SELECT json_build_object('matches',1,'runId','${tag}','observedAt',clock_timestamp(),
    'variantId','${vehicleId}','colorId','${orderId}',
    'total',(SELECT count(*) FROM candidates),
    'taggedOrderIds',COALESCE((SELECT json_agg(id ORDER BY priority_at,id) FROM candidates WHERE strpos(coalesce(note,''),'${tag}')>0),'[]'::json)
  ) AS evidence;`);
} else if (mode==='worker') {
  console.log(`WITH scope AS (
    SELECT h.id AS hold_id, h.sale_id, h.order_id, h.vehicle_id, h.started_at, h.expires_at, h.ended_at, h.end_reason,
      o.status AS order_status, o.submitted_at, o.cancelled_at, v.availability_status
    FROM public.vehicle_holds h
    JOIN public.sales_orders o ON o.id=h.order_id AND o.sale_id=h.sale_id
    JOIN public.vehicles v ON v.id=h.vehicle_id
    WHERE h.id='${holdId}'::uuid AND h.order_id='${orderId}'::uuid AND h.vehicle_id='${vehicleId}'::uuid
      AND strpos(coalesce(o.note,''),'${tag}')>0 AND strpos(coalesce(v.note,''),'${tag}')>0
  ) SELECT json_build_object(
    'runId','${tag}', 'observedAt',clock_timestamp(), 'matches',(SELECT count(*) FROM scope),
    'holdId',(SELECT hold_id FROM scope), 'orderId',(SELECT order_id FROM scope), 'vehicleId',(SELECT vehicle_id FROM scope),
    'startedAt',(SELECT started_at FROM scope), 'expiresAt',(SELECT expires_at FROM scope),
    'endedAt',(SELECT ended_at FROM scope), 'endReason',(SELECT end_reason FROM scope),
    'orderStatus',(SELECT order_status FROM scope), 'submittedAt',(SELECT submitted_at FROM scope),
    'cancelledAt',(SELECT cancelled_at FROM scope), 'vehicleStatus',(SELECT availability_status FROM scope),
    'approvedSteps',(SELECT count(*) FROM public.order_approval_steps a JOIN scope s ON s.order_id=a.order_id WHERE a.status='approved'),
    'activeHolds',(SELECT count(*) FROM public.vehicle_holds h JOIN scope s ON s.vehicle_id=h.vehicle_id WHERE h.ended_at IS NULL),
    'activeAllocations',(SELECT count(*) FROM public.vehicle_allocations a JOIN scope s ON s.vehicle_id=a.vehicle_id WHERE a.released_at IS NULL),
    'activeAllocationOrderIds',(SELECT coalesce(json_agg(a.order_id),'[]'::json) FROM public.vehicle_allocations a JOIN scope s ON s.vehicle_id=a.vehicle_id WHERE a.released_at IS NULL),
    'activeProposals',(SELECT count(*) FROM public.vehicle_proposals p JOIN scope s ON s.vehicle_id=p.vehicle_id WHERE p.status IN ('pending','exception_pending')),
    'saleExpiryNotifications',(SELECT count(*) FROM public.notifications n JOIN scope s ON n.recipient_id=s.sale_id AND n.target_id=s.order_id WHERE n.event_type='vehicle_hold.expired' AND n.event_key='vehicle_hold.expired:'||s.hold_id::text AND n.target_type='order'),
    'saleExpiryRefundReminders',(SELECT count(*) FROM public.notifications n JOIN scope s ON n.recipient_id=s.sale_id AND n.target_id=s.order_id WHERE n.event_type='vehicle_hold.expired' AND n.event_key='vehicle_hold.expired:'||s.hold_id::text AND n.target_type='order' AND (lower(coalesce(n.body,'')) LIKE '%hoan%' OR lower(coalesce(n.body,'')) LIKE '%hoàn%')),
    'saleExpiryRefundReminders',(SELECT count(*) FROM public.notifications n JOIN scope s ON n.recipient_id=s.sale_id AND n.target_id=s.order_id WHERE n.event_type='vehicle_hold.expired' AND n.event_key='vehicle_hold.expired:'||s.hold_id::text AND n.target_type='order' AND lower(coalesce(n.body,'')) ~ '(hoan|hoàn)' AND lower(coalesce(n.body,'')) ~ '(tien|tiền)'),
    'pendingPayments',(SELECT count(*) FROM public.payment_requests p JOIN scope s ON p.order_id=s.order_id WHERE p.status='pending'),
    'confirmedPayments',(SELECT count(*) FROM public.payment_requests p JOIN scope s ON p.order_id=s.order_id WHERE p.status='confirmed'),
    'completedRefunds',(SELECT count(*) FROM public.refund_requests r JOIN scope s ON r.order_id=s.order_id WHERE r.status='completed')
  ) AS evidence;`);
} else if(mode==='claims') {
  console.log(`WITH scope AS (SELECT id FROM public.vehicles WHERE id='${vehicleId}'::uuid AND strpos(coalesce(note,''),'${tag}')>0)
  SELECT json_build_object('runId','${tag}','observedAt',clock_timestamp(),'matches',(SELECT count(*) FROM scope),
    'vehicleId',(SELECT id FROM scope),
    'activeHolds',(SELECT count(*) FROM public.vehicle_holds h JOIN scope s ON h.vehicle_id=s.id WHERE h.ended_at IS NULL),
    'activeProposals',(SELECT count(*) FROM public.vehicle_proposals p JOIN scope s ON p.vehicle_id=s.id WHERE p.status IN ('pending','exception_pending')),
    'activeAllocations',(SELECT count(*) FROM public.vehicle_allocations a JOIN scope s ON a.vehicle_id=s.id WHERE a.released_at IS NULL),
    'activeHoldIds',(SELECT coalesce(json_agg(h.id),'[]'::json) FROM public.vehicle_holds h JOIN scope s ON h.vehicle_id=s.id WHERE h.ended_at IS NULL),
    'activeProposalOrderIds',(SELECT coalesce(json_agg(p.order_id),'[]'::json) FROM public.vehicle_proposals p JOIN scope s ON p.vehicle_id=s.id WHERE p.status IN ('pending','exception_pending')),
    'activeAllocationOrderIds',(SELECT coalesce(json_agg(a.order_id),'[]'::json) FROM public.vehicle_allocations a JOIN scope s ON a.vehicle_id=s.id WHERE a.released_at IS NULL)
  ) AS evidence;`);
} else if(mode==='refund') {
  console.log(`WITH scope AS (SELECT id FROM public.sales_orders WHERE id='${vehicleId}'::uuid AND strpos(coalesce(note,''),'${tag}')>0)
  SELECT json_build_object('runId','${tag}','observedAt',clock_timestamp(),'matches',(SELECT count(*) FROM scope),
    'orderId',(SELECT id FROM scope),
    'pendingRefunds',(SELECT count(*) FROM public.refund_requests r JOIN scope s ON r.order_id=s.id WHERE r.status='pending'),
    'approvedRefunds',(SELECT count(*) FROM public.refund_requests r JOIN scope s ON r.order_id=s.id WHERE r.status='approved'),
    'completedRefunds',(SELECT count(*) FROM public.refund_requests r JOIN scope s ON r.order_id=s.id WHERE r.status='completed'),
    'refundItems',(SELECT count(*) FROM public.refund_items i JOIN public.refund_requests r ON r.id=i.refund_request_id JOIN scope s ON s.id=r.order_id)
  ) AS evidence;`);
} else {
  console.log(`WITH scope AS (
    SELECT o.id AS order_id,o.status AS order_status,o.locked_at,o.completed_at,h.id AS handover_id,h.status AS handover_status,h.handover_at
    FROM public.sales_orders o JOIN public.handovers h ON h.order_id=o.id
    WHERE o.id='${vehicleId}'::uuid AND h.id='${orderId}'::uuid AND strpos(coalesce(o.note,''),'${tag}')>0
  ) SELECT json_build_object('runId','${tag}','observedAt',clock_timestamp(),'matches',(SELECT count(*) FROM scope),
    'orderId',(SELECT order_id FROM scope),'handoverId',(SELECT handover_id FROM scope),
    'orderStatus',(SELECT order_status FROM scope),'handoverStatus',(SELECT handover_status FROM scope),
    'lockedAt',(SELECT locked_at FROM scope),'completedAt',(SELECT completed_at FROM scope),'handoverAt',(SELECT handover_at FROM scope)
  ) AS evidence;`);
}
