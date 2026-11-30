const { ApiError, invalid } = require('../../shared/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = ['refund', 'internal_allocation'];

function id(value, field = 'id') { if (typeof value !== 'string' || !UUID.test(value)) throw invalid(field, 'UUID khong hop le.'); return value; }
function object(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(null, 'Can doi tuong JSON.'); for (const key of Object.keys(value)) if (!keys.includes(key)) throw invalid(key, 'Truong khong duoc ho tro.'); }
function text(value, field, max) { if (typeof value !== 'string' || !value.trim() || value.length > max) throw invalid(field, 'Gia tri khong hop le.'); return value; }
function amount(value, field = 'amount') { if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(value)) throw invalid(field, 'Can chuoi decimal duong, toi da numeric(18,2).'); const [whole, fraction = ''] = value.split('.'); if (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) <= 0n) throw invalid(field, 'So tien phai lon hon 0.'); return `${whole}.${fraction.padEnd(2, '0')}`; }
function tag(row) { return `"${row.id}:${row.version}"`; }
function version(header, adjustmentId) { if (!header) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can If-Match.'); const match = /^"([0-9a-f-]+):([1-9]\d*)"$/i.exec(header); if (!match || match[1].toLowerCase() !== adjustmentId.toLowerCase()) throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban khong hop le.'); return match[2]; }
function dto(row) { return { id: row.id, createdAt: row.created_at, updatedAt: row.updated_at, paymentRequestId: row.payment_request_id, orderId: row.order_id, amount: row.amount, adjustmentType: row.adjustment_type, reason: row.reason, decisionReason: row.decision_reason ?? null, approvedBy: row.approved_by, accountantId: row.accountant_id, status: row.status, decidedAt: row.decided_at ?? null, settledAt: row.settled_at ?? null }; }

/** Writers lock sales_orders, then payment_requests, then payment_adjustments. */
function createPaymentAdjustmentWorkflow({ store, authorizeOrder, idempotency, recordAudit, recordEvent }) {
  if (!store || typeof authorizeOrder !== 'function' || typeof idempotency?.run !== 'function' || typeof recordAudit !== 'function' || typeof recordEvent !== 'function') throw new Error('Payment adjustment workflow requires store, authorization, audit, event, and atomic idempotency dependencies');
  async function check(tx, actor, action, orderId) { if (await authorizeOrder(tx, actor, action, orderId) !== true) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay yeu cau thanh toan.'); }
  async function event(tx, actor, action, row, reason = null) { await recordAudit(tx, { actorId: actor, action, entityId: row.id, reason }); await recordEvent(tx, { actorId: actor, event: action, entityId: row.id, paymentId: row.payment_request_id, orderId: row.order_id }); }
  const key = value => id(value, 'Idempotency-Key');
  return {
    async create({ actor, paymentRequestId, body, idemKey }) {
      id(paymentRequestId, 'paymentRequestId'); object(body, ['adjustmentType', 'amount', 'reason']); if (!TYPES.includes(body.adjustmentType)) throw invalid('adjustmentType', 'Loai dieu chinh khong hop le.');
      const data = { adjustmentType: body.adjustmentType, amount: amount(body.amount), reason: text(body.reason, 'reason', 10000) };
      const row = await idempotency.run({ actorId: actor, key: key(idemKey), operation: 'payment.adjustment.create', resourceId: paymentRequestId, body }, async tx => {
        const payment = await store.lockPaymentForFinancialWrite(tx, paymentRequestId); if (!payment) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay yeu cau thanh toan.'); await check(tx, actor, 'adjust.create', payment.order_id);
        if (payment.status !== 'confirmed') throw new ApiError(409, 'INVALID_TRANSITION', 'Chi duoc dieu chinh khoan thu da xac nhan.');
        if (await store.hasValidConfirmation(tx, paymentRequestId) !== true) throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Can doi soat xac nhan thanh toan truoc khi hoan tien.');
        if (data.adjustmentType === 'internal_allocation') throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Dieu chinh phan bo noi bo can so cai doi ung da duoc phe duyet.');
        if (await store.wouldExceedAdjustmentAmount(tx, paymentRequestId, data.amount)) throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Tong dieu chinh dang hieu luc vuot qua so tien da xac nhan.');
        const created = await store.createAdjustment(tx, paymentRequestId, data); await event(tx, actor, 'payment.adjustment.requested', created, data.reason); return created;
      });
      await check(null, actor, 'read', row.order_id); return { data: dto(row), etag: tag(row) };
    },
    async decide({ actor, adjustmentId, decision, body, header, idemKey }) {
      id(adjustmentId, 'adjustmentId'); if (!['approve', 'reject'].includes(decision)) throw invalid('decision', 'Quyet dinh khong hop le.'); object(body, decision === 'reject' ? ['reason'] : []);
      const decisionReason = decision === 'reject' ? text(body.reason, 'reason', 10000) : null; const expected = version(header, adjustmentId);
      const row = await idempotency.run({ actorId: actor, key: key(idemKey), operation: `payment.adjustment.${decision}`, resourceId: adjustmentId, body, expectedVersion: expected }, async tx => {
        const old = await store.lockAdjustmentForWrite(tx, adjustmentId); if (!old) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay dieu chinh thanh toan.'); await check(tx, actor, 'adjust.decide', old.order_id);
        if (String(old.version) !== expected) throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.'); if (old.status !== 'pending') throw new ApiError(409, 'INVALID_TRANSITION', 'Dieu chinh da duoc xu ly.');
        const changed = await store.decideAdjustment(tx, old, decision === 'approve' ? 'approved' : 'rejected', actor, decisionReason); if (!changed) throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.'); await event(tx, actor, `payment.adjustment.${decision === 'approve' ? 'approved' : 'rejected'}`, changed, decisionReason); return changed;
      });
      await check(null, actor, 'read', row.order_id); return { data: dto(row), etag: tag(row) };
    },
    async settle({ actor, adjustmentId, body, header, idemKey }) {
      id(adjustmentId, 'adjustmentId'); object(body, []); const expected = version(header, adjustmentId);
      const row = await idempotency.run({ actorId: actor, key: key(idemKey), operation: 'payment.adjustment.settle', resourceId: adjustmentId, body, expectedVersion: expected }, async tx => {
        const old = await store.lockAdjustmentForWrite(tx, adjustmentId); if (!old) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay dieu chinh thanh toan.'); await check(tx, actor, 'adjust.settle', old.order_id);
        if (String(old.version) !== expected) throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.'); if (old.status !== 'approved') throw new ApiError(409, 'INVALID_TRANSITION', 'Chi dieu chinh da duyet moi duoc tat toan.');
        const changed = await store.settleAdjustment(tx, old, actor); if (!changed) throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.'); await event(tx, actor, 'payment.adjustment.settled', changed); return changed;
      });
      await check(null, actor, 'read', row.order_id); return { data: dto(row), etag: tag(row) };
    },
  };
}
module.exports = { createPaymentAdjustmentWorkflow, adjustmentDto: dto, adjustmentTag: tag };
