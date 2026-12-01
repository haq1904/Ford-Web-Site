'use strict';
const { ApiError } = require('../../shared/errors');
const { createApprovalHooks } = require('../order-workflow/approval-hooks');
const unmet = message => new ApiError(422,'BUSINESS_RULE_UNMET',message);
const conflict = message => new ApiError(409,'INVALID_TRANSITION',message);
const open = order => order && !order.cancelled_at && !order.deleted_at && !order.completed_at && !order.locked_at && !['cancelled','closed','completed','delivered'].includes(order.status);

// Called with the sales order already locked. Every monetary writer must take
// that same lock before changing payment, refund or order-item rows.
async function invoiceTransition(client, _actor, request, action, _data, order) {
  if (!open(order) || order.id !== request.order_id) throw conflict('Don da ket thuc hoac bi khoa.');
  if (request.status !== 'pending') throw conflict('Yeu cau hoa don da duoc xu ly.');
  if (action === 'request-more') return { status:'needs_information' };
  if (action === 'reject') return { status:'rejected' };
  if (action !== 'complete') throw conflict('Hanh dong khong hop le.');
  const result = await client.query(`WITH payment AS (
    SELECT p.id,p.status,p.payment_type,p.amount,
      COUNT(c.id) FILTER (WHERE c.decision='confirmed') AS confirmations,
      MIN(c.confirmed_amount) FILTER (WHERE c.decision='confirmed') AS received
    FROM public.payment_requests p LEFT JOIN public.payment_confirmations c ON c.payment_request_id=p.id
    WHERE p.order_id=$1 GROUP BY p.id
  ), totals AS (
    SELECT COALESCE(SUM(received) FILTER (WHERE status='confirmed' AND payment_type<>'bank_disbursement'),0) AS customer_paid,
      COALESCE(SUM(received) FILTER (WHERE status='confirmed' AND payment_type='bank_disbursement'),0) AS bank_paid,
      bool_or(status NOT IN ('confirmed','rejected') OR
        (status='confirmed' AND (payment_type NOT IN ('deposit','full','installment','customer_equity','bank_disbursement') OR confirmations<>1 OR received IS NULL OR received<=0 OR received<>amount)) OR
        (status<>'confirmed' AND confirmations<>0)) AS ambiguous FROM payment
  ) SELECT
    (SELECT count(*)=3 AND bool_and(status='approved') FROM public.order_approval_steps WHERE order_id=$1) AS approved,
    NOT EXISTS(SELECT 1 FROM public.invoices WHERE order_id=$1 AND status='issued') AS no_invoice,
    NOT COALESCE(t.ambiguous,false)
      AND NOT EXISTS(SELECT 1 FROM public.payment_adjustments a JOIN public.payment_requests p ON p.id=a.payment_request_id WHERE p.order_id=$1 AND a.status IS DISTINCT FROM 'rejected')
      AND NOT EXISTS(SELECT 1 FROM public.refund_requests WHERE order_id=$1 AND status<>'rejected')
      AND t.customer_paid+t.bank_paid>=o.sale_price+COALESCE((SELECT SUM(amount) FROM public.order_items WHERE order_id=$1),0)
      AND CASE WHEN o.purchase_type='cash' THEN t.bank_paid=0
        WHEN o.purchase_type='bank_loan' THEN EXISTS(SELECT 1 FROM public.bank_loans l WHERE l.order_id=$1 AND l.expected_financed_amount>0 AND t.bank_paid>=l.expected_financed_amount AND t.customer_paid>=GREATEST(o.sale_price+COALESCE((SELECT SUM(amount) FROM public.order_items WHERE order_id=$1),0)-l.expected_financed_amount,0))
        ELSE false END AS paid
    FROM public.sales_orders o CROSS JOIN totals t WHERE o.id=$1`, [order.id]);
  const row=result.rows[0];
  if (!row || row.approved!==true || row.no_invoice!==true || row.paid!==true) throw unmet('Can duyet du don va doi soat du tien truoc khi xuat hoa don.');
  return {status:'completed',invoiceStatus:'issued'};
}

async function loanTransition(_client, _actor, previous, input, order) {
  if (!open(order) || order.purchase_type!=='bank_loan') throw conflict('Don khong hop le cho ho so vay.');
  if (!['reviewing','approved','rejected'].includes(input.status)) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chuyen trang thai vay nay chua duoc cau hinh.');
  if (previous && !['reviewing','approved'].includes(previous.status)) throw conflict('Trang thai vay can doi soat.');
  if (input.status==='rejected') {
    if (!previous || previous.status!=='reviewing') throw conflict('Chi duoc tu choi ho so vay dang xem xet.');
    if (typeof input.note!=='string'||!input.note.trim()) throw unmet('Can ly do ngan hang tu choi.');
    if (Object.keys(input).some(k=>!['status','note'].includes(k))) throw unmet('Khong thay doi thong tin vay khi tu choi.');
    const director=await _client.query("SELECT 1 FROM public.order_approval_steps WHERE order_id=$1 AND step_no=3 AND status='approved' LIMIT 1",[order.id]);
    if(director.rowCount) throw conflict('Don da duoc giam doc duyet; can xu ly ngoai le.');
    return true;
  }
  if (previous?.status==='approved' && input.status!=='approved') throw conflict('Khong the lui trang thai vay da duyet.');
  if (previous?.status==='approved' && ['bankName','approvalNoticeFileId','approvalNoticeDate','expectedFinancedAmount'].some(k=>Object.hasOwn(input,k))) throw conflict('Thong tin vay da duyet can quy trinh doi soat.');
  if (input.status==='approved') {
    const value=(key,column)=>Object.hasOwn(input,key)?input[key]:previous?.[column];
    const name=value('bankName','bank_name'), file=value('approvalNoticeFileId','approval_notice_file_id');
    const date=value('approvalNoticeDate','approval_notice_date'), amount=value('expectedFinancedAmount','expected_financed_amount');
    if (!name || !file || !date || typeof amount!=='string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount) || /^0(?:\.0{1,2})?$/.test(amount)) throw unmet('Can thong bao ngan hang va so tien du kien hop le.');
  }
  return true;
}

async function applyDisbursement(client, _actor, payment) {
  const result=await client.query(`SELECT 1 FROM public.bank_loans l JOIN public.sales_orders o ON o.id=l.order_id
    WHERE o.id=$1 AND o.purchase_type='bank_loan' AND l.status='approved' AND l.approval_notice_file_id IS NOT NULL
      AND l.expected_financed_amount>0 AND o.cancelled_at IS NULL AND o.deleted_at IS NULL AND o.locked_at IS NULL AND o.completed_at IS NULL
      AND o.status NOT IN ('cancelled','closed','completed','delivered') FOR SHARE OF l`,[payment.order_id]);
  if (!result.rowCount) throw unmet('Can ho so vay da duyet truoc khi xac nhan giai ngan.');
  return true;
}
// Reuse the order approval module's transaction boundary for releasing holds,
// proposals and allocations; it deliberately blocks unresolved exceptions.
const beforeLoanRejected = (client, context) => createApprovalHooks().beforeReject(client, context);
module.exports={invoiceTransition,loanTransition,applyDisbursement,beforeLoanRejected};
