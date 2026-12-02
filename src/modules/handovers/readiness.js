'use strict';

// All participating writers must first lock the parent order. These row locks
// protect existing related rows, but cannot prevent an uncoordinated insert.
async function lockRelated(client, orderId, signedDocumentId) {
  await client.query('SELECT id FROM public.payment_requests WHERE order_id=$1 ORDER BY id FOR UPDATE', [orderId]);
  await client.query('SELECT id FROM public.order_items WHERE order_id=$1 ORDER BY id FOR SHARE', [orderId]);
  await client.query('SELECT id FROM public.order_approval_steps WHERE order_id=$1 ORDER BY step_no FOR SHARE', [orderId]);
  await client.query('SELECT id FROM public.vehicle_allocations WHERE order_id=$1 ORDER BY id FOR SHARE', [orderId]);
  await client.query('SELECT id FROM public.invoices WHERE order_id=$1 ORDER BY id FOR SHARE', [orderId]);
  await client.query('SELECT id FROM public.registration_cases WHERE order_id=$1 ORDER BY id FOR SHARE', [orderId]);
  await client.query('SELECT id FROM public.documents WHERE id=$1 AND order_id=$2 FOR SHARE', [signedDocumentId,orderId]);
  await client.query('SELECT id FROM public.document_versions WHERE document_id=$1 ORDER BY id FOR SHARE', [signedDocumentId]);
}

/** Adapter for handover.checkConditions. Input order and handover must be read
 * under an order -> handover lock for a completion. Monetary comparisons run
 * in PostgreSQL NUMERIC; a loan notice is never counted as a receipt. */
async function checkHandoverConditions(client, { order, handover, checklist, signedDocumentId, lock }) {
  if (!client || !order?.id || !handover?.id) throw new TypeError('Order and handover required');
  if (lock) await lockRelated(client, order.id, signedDocumentId);
  const signedDocFilter = lock ? 'd.id=$2' : '($2::uuid IS NULL OR d.id=$2)';
  const { rows } = await client.query(`
    WITH payment AS (
      SELECT p.id,p.status,p.payment_type,p.amount,
        COUNT(c.id) FILTER (WHERE c.decision='confirmed') AS confirms,
        MIN(c.confirmed_amount) FILTER (WHERE c.decision='confirmed') AS actual
      FROM public.payment_requests p LEFT JOIN public.payment_confirmations c ON c.payment_request_id=p.id
      WHERE p.order_id=$1 GROUP BY p.id
    )
    SELECT
      (SELECT count(*)=3 AND bool_and(status='approved') FROM public.order_approval_steps WHERE order_id=$1) AS approved,
      NOT EXISTS (SELECT 1 FROM payment WHERE status NOT IN ('confirmed','rejected') OR
        (status='confirmed' AND (payment_type NOT IN ('deposit','full','installment','customer_equity','bank_disbursement') OR confirms<>1 OR actual IS NULL OR actual<=0 OR actual<>amount)) OR
        (status<>'confirmed' AND confirms<>0))
        AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments a JOIN public.payment_requests p ON p.id=a.payment_request_id WHERE p.order_id=$1 AND a.status IS DISTINCT FROM 'rejected')
        AND NOT EXISTS (SELECT 1 FROM public.refund_requests WHERE order_id=$1 AND status<>'rejected')
        AND COALESCE((SELECT SUM(actual) FROM payment WHERE status='confirmed' AND confirms=1),0)
          >= (SELECT sale_price FROM public.sales_orders WHERE id=$1) + COALESCE((SELECT SUM(amount) FROM public.order_items WHERE order_id=$1),0)
        AND (SELECT CASE WHEN purchase_type='cash' THEN NOT EXISTS(SELECT 1 FROM payment WHERE status='confirmed' AND payment_type='bank_disbursement') WHEN purchase_type='bank_loan' THEN
          EXISTS(SELECT 1 FROM public.bank_loans l WHERE l.order_id=$1 AND l.expected_financed_amount>0
            AND (SELECT COALESCE(SUM(actual),0) FROM payment WHERE status='confirmed' AND confirms=1 AND payment_type='bank_disbursement')>=l.expected_financed_amount)
          ELSE false END FROM public.sales_orders WHERE id=$1) AS payment,
      EXISTS (SELECT 1 FROM public.invoices WHERE order_id=$1 AND status='issued' AND confirmed_by IS NOT NULL AND issued_date IS NOT NULL AND btrim(COALESCE(invoice_number,''))<>'')
        AND EXISTS (SELECT 1 FROM public.registration_cases r JOIN public.stored_files f ON f.id=r.result_file_id WHERE r.order_id=$1 AND r.status='completed' AND btrim(COALESCE(r.license_plate,''))<>'') AS documents,
      EXISTS (SELECT 1 FROM public.vehicle_allocations a JOIN public.vehicles v ON v.id=a.vehicle_id
        WHERE a.order_id=$1 AND a.released_at IS NULL AND a.vehicle_id=$3
          AND v.variant_id=(SELECT variant_id FROM public.sales_orders WHERE id=$1)
          AND v.color_id=(SELECT color_id FROM public.sales_orders WHERE id=$1)) AS vehicle,
      EXISTS (SELECT 1 FROM public.documents d JOIN public.document_versions dv ON dv.document_id=d.id
        JOIN public.stored_files f ON f.id=dv.file_id WHERE ${signedDocFilter} AND d.order_id=$1
          AND d.document_type='handover' AND dv.is_signed=true) AS signed_document`,
  [order.id,signedDocumentId??null,handover.vehicle_id??null]);
  const row=rows[0];
  if (!row) throw new Error('Missing handover readiness result');
  const yes = passed => ({configured:true,passed:passed===true});
  return {approved:true,conditions:{
    payment:yes(row.payment), documents:yes(row.documents), vehicle:yes(row.vehicle),
    signedDocument:yes(row.signed_document),
    checklist:yes(row.approved===true && handover.inspection_confirmed_by===handover.sale_id &&
      Boolean(handover.inspection_confirmed_at && handover.inspection_photo_file_id) &&
      Array.isArray(checklist) && checklist.every(item=>item.result==='pass')),
  }};
}
module.exports={checkHandoverConditions};
