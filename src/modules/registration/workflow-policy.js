'use strict';

// Callers must hold the order row lock before locking the registration case.
// The returned hooks implement only workflow rules; callers still enforce
// authentication, assignment, file ownership and per-record permissions.
function createRegistrationWorkflowPolicy() {
  return {
    async allowInitial(_actor, order, client) {
      if (!order?.id || !client || typeof client.query !== 'function') return false;
      const result = await client.query(`SELECT EXISTS (
        SELECT 1 FROM public.sales_orders o
        JOIN public.handovers h ON h.order_id=o.id
        JOIN public.vehicle_allocations a ON a.order_id=o.id AND a.released_at IS NULL AND a.vehicle_id=h.vehicle_id
        JOIN public.stored_files f ON f.id=h.inspection_photo_file_id
        WHERE o.id=$1 AND o.cancelled_at IS NULL AND o.deleted_at IS NULL
          AND o.completed_at IS NULL AND o.locked_at IS NULL
          AND o.status NOT IN ('cancelled','closed','completed','delivered')
          AND h.sale_id=o.sale_id AND h.inspection_confirmed_by=o.sale_id
          AND h.inspection_confirmed_at IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.order_id=o.id
            AND i.status='issued' AND i.confirmed_by IS NOT NULL AND i.issued_date IS NOT NULL
            AND length(btrim(coalesce(i.invoice_number,'')))>0)
      ) AS ready`, [order.id]);
      return result.rows[0]?.ready === true;
    },

    async caseTransition(_actor, row, nextStatus) {
      if (!row || typeof row.status !== 'string') return { allowed: false };
      if (row.status === 'pending' && nextStatus === 'accepted') return { allowed: true, requiresReason: false };
      if (row.status === 'accepted' && nextStatus === 'completed') {
        const plate = typeof row.license_plate === 'string' && row.license_plate.trim().length > 0;
        return { allowed: Boolean(plate && row.result_file_id), requiresReason: false };
      }
      return { allowed: false };
    },

    async itemTransition(_actor, row, nextStatus) {
      if (!row) return { allowed: nextStatus === 'missing', requiresReason: false };
      const allowed = (row.status === 'missing' && nextStatus === 'submitted') ||
        (row.status === 'invalid' && nextStatus === 'submitted') ||
        (row.status === 'submitted' && ['valid','invalid'].includes(nextStatus));
      return { allowed, requiresReason: false };
    },

    // Integrator combines this with the existing role and record policy. A
    // completed registration cannot be edited or assigned through old APIs.
    canEditCase(row) { return Boolean(row && ['pending','accepted'].includes(row.status)); },
    canEditItem(caseRow, item) {
      return Boolean(caseRow && ['pending','accepted'].includes(caseRow.status) && item && item.status !== 'valid');
    },
  };
}

module.exports = { createRegistrationWorkflowPolicy };
