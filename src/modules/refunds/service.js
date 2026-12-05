const { ApiError, invalid } = require('../../shared/errors');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(value, field = 'id') { if (typeof value !== 'string' || !uuid.test(value)) throw invalid(field, 'UUID khong hop le.'); return value; }
function object(value, allowed) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) throw invalid(null, 'Du lieu khong hop le.'); }
function reason(value) { if (typeof value !== 'string' || !value.trim() || value.includes('\0') || Buffer.byteLength(value) > 10000) throw invalid('reason', 'Can ly do hop le.'); return value; }
function cents(value) { if (typeof value !== 'string' || !/^\d{1,16}(?:\.\d{1,2})?$/.test(value)) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Can doi soat so tien.'); const [w,f=''] = value.split('.'); return BigInt(w)*100n+BigInt(f.padEnd(2,'0')); }
function money(value) { return `${value/100n}.${String(value%100n).padStart(2,'0')}`; }
function tag(row) { return `"${row.id}:${row.status}"`; }
function expected(header,row) { if (!header) throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.'); if (header !== tag(row)) throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.'); }
function dto(r) { return { id:r.id, orderId:r.order_id, requestedBy:r.requested_by, reason:r.reason, amount:r.amount, status:r.status, decidedBy:r.decided_by, decidedAt:r.decided_at, decisionReason:r.decision_reason, completedBy:r.completed_by, completedAt:r.completed_at, evidenceFileId:r.evidence_file_id, createdAt:r.created_at, updatedAt:r.updated_at }; }
function queueDto(r) { return { ...dto(r), amount: String(r.amount), orderCode: r.order_code ?? null, saleName: r.sale_name ?? null }; }
function parsePage(value, fallback, max) {
  if (value === undefined) return fallback;
  const str = typeof value === 'number' && Number.isInteger(value) ? String(value) : value;
  if (typeof str !== 'string' || !/^[1-9]\d*$/.test(str) || Number(str) < 1 || !Number.isSafeInteger(Number(str)) || Number(str) > max) {
    throw invalid('page', 'Phan trang khong hop le.');
  }
  return Number(str);
}
function snapshot(rows) {
  const items=[]; let total=0n;
  for (const row of rows) {
    if (row.has_adjustments || row.status === 'pending') throw new ApiError(422,'PAYMENT_RECONCILIATION_REQUIRED','Can doi soat khoan thanh toan truoc khi hoan.');
    if (row.status !== 'confirmed') {
      if (row.confirmations || cents(row.refunded) !== 0n) throw new ApiError(422,'PAYMENT_RECONCILIATION_REQUIRED','Can doi soat khoan thanh toan.');
      continue;
    }
    const paid=cents(row.amount), confirmed=row.confirmed_amount === null ? 0n : cents(row.confirmed_amount), refunded=cents(row.refunded);
    if (row.confirmations !== 1 || paid <= 0n || paid !== confirmed || refunded > paid) throw new ApiError(422,'PAYMENT_RECONCILIATION_REQUIRED','Can doi soat khoan thanh toan.');
    const remaining=paid-refunded;
    if (remaining > 0n) { items.push({paymentRequestId:row.id, amount:money(remaining)}); total+=remaining; }
  }
  if (!items.length || total > 999999999999999999n) throw new ApiError(422,'BUSINESS_RULE_UNMET','Khong co khoan thu da xac nhan can hoan.');
  return { items, total:money(total) };
}

/** authorize(actor,action,order) checks role and ownership; run is atomic with its side effects. */
function createRefundService({store,authorize,verifyEvidence,assertEligible,executeIdempotent,recordEvents}) {
  if (!store || [authorize,verifyEvidence,assertEligible,executeIdempotent,recordEvents].some(x=>typeof x!=='function')) throw new TypeError('Refund security and transaction dependencies required');
  async function allowed(actor,action,order) { if (!order || await authorize(actor,action,order)!==true) throw new ApiError(404,'NOT_FOUND','Khong tim thay don.'); }
  async function resolveQueueScope(actor) {
    let verdict;
    try {
      verdict = await authorize(actor, 'listQueue', null);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      const canOwn = (await authorize(actor, 'read', { sale_id: actor })) === true;
      if (!canOwn) throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
      const canAll = (await authorize(actor, 'read', { sale_id: '00000000-0000-0000-0000-000000000000' })) === true;
      return canAll ? 'all' : 'own';
    }
    if (verdict === 'all' || verdict === 'own') return verdict;
    if (verdict !== true) throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
    const canAll = (await authorize(actor, 'read', { sale_id: '00000000-0000-0000-0000-000000000000' })) === true;
    return canAll ? 'all' : 'own';
  }
  async function lookup(actor, action, refundId) { const refund=await store.get(null,refundId); if(!refund) throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau hoan.'); const order=await store.order(null,refund.order_id); await allowed(actor,action,order); return {refund,order}; }
  async function event(tx, actor, row, type) { await recordEvents(tx,{actor,type,entityId:row.id,entityType:'refund_request',orderId:row.order_id,reason:type==='refund.rejected'?row.decision_reason:null}); }
  return {
    async listQueue(actor, query = {}) {
      id(actor, 'actor');
      object(query, ['status', 'page', 'pageSize', 'q']);
      if (query.status !== undefined && !['pending', 'approved', 'rejected', 'completed'].includes(query.status)) {
        throw invalid('status', 'Trang thai hoan tien khong hop le.');
      }
      let cleanQ = null;
      if (query.q !== undefined) {
        if (typeof query.q !== 'string' || query.q.includes('\0')) {
          throw invalid('q', 'Tu khoa khong hop le.');
        }
        cleanQ = query.q.trim();
        if (!cleanQ || [...cleanQ].length > 200) {
          throw invalid('q', 'Tu khoa khong hop le.');
        }
      }
      const page = parsePage(query.page, 1, 1000000);
      const pageSize = parsePage(query.pageSize, 20, 100);
      const scope = await resolveQueueScope(actor);
      const result = await store.listQueue({
        saleId: scope === 'own' ? actor : null,
        status: query.status ?? null,
        ...(cleanQ !== null ? { q: cleanQ } : {}),
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      return {
        data: result.rows.map(queueDto),
        meta: { page, pageSize, total: result.total, totalPages: Math.ceil(result.total / pageSize) },
      };
    },
    async get(actor,refundId) { id(actor,'actor'); id(refundId); const {refund}=await lookup(actor,'read',refundId); return {data:dto(refund),etag:tag(refund)}; },
    async list(actor,orderId,query) {
      id(actor,'actor'); id(orderId,'orderId'); object(query,['page','pageSize']);
      const parse=(value,fallback,max)=>{if(value===undefined)return fallback;if(typeof value!=='string'||!/^\d+$/.test(value)||Number(value)<1||!Number.isSafeInteger(Number(value))||Number(value)>max)throw invalid('page','Phan trang khong hop le.');return Number(value);};
      const page=parse(query.page,1,1000000),pageSize=parse(query.pageSize,20,100); await allowed(actor,'read',await store.order(null,orderId));
      const result=await store.list(orderId,pageSize,(page-1)*pageSize); return {data:result.rows.map(dto),meta:{page,pageSize,total:result.total,totalPages:Math.ceil(result.total/pageSize)}};
    },
    async create(actor,orderId,body,key) {
      id(actor,'actor'); id(orderId,'orderId'); id(key,'Idempotency-Key'); object(body,['reason']); reason(body.reason);
      await allowed(actor,'create',await store.order(null,orderId));
      try {
        const result=await executeIdempotent({actor,key,operation:`orders.${orderId}.refund.create`,payload:body,run:async tx=>{
          const order=await store.order(tx,orderId,true); await allowed(actor,'create',order); await assertEligible(tx,{actor,order});
          const data=snapshot(await store.payments(tx,orderId));
          const row=await store.create(tx,orderId,actor,body.reason,data.total,data.items); await event(tx,actor,row,'refund.requested'); return {data:dto(row),etag:tag(row)};
        }});
        await allowed(actor,'read',await store.order(null,orderId)); return result;
      } catch(e) { if(e.code==='23505'&&e.constraint==='refund_requests_one_open_order') throw new ApiError(409,'REFUND_ALREADY_OPEN','Don da co yeu cau hoan dang xu ly.'); throw e; }
    },
    async decide(actor,refundId,decision,body,header,key) {
      id(actor,'actor'); id(refundId); id(key,'Idempotency-Key'); if(!['approve','reject'].includes(decision)) throw invalid('decision','Quyet dinh khong hop le.'); object(body,decision==='reject'?['reason']:[]); const why=decision==='reject'?reason(body.reason):null;
      const initial=await lookup(actor,'decide',refundId);
      const result=await executeIdempotent({actor,key,operation:`refunds.${refundId}.${decision}`,payload:{body,ifMatch:header??null},run:async tx=>{
        const order=await store.order(tx,initial.order.id,true); await allowed(actor,'decide',order); const row=await store.get(tx,refundId,true); if(!row || row.order_id!==order.id) throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau hoan.');
        expected(header,row); if(row.status!=='pending') throw new ApiError(409,'INVALID_TRANSITION','Yeu cau khong dang cho duyet.');
        const changed=await store.decide(tx,refundId,actor,decision==='approve'?'approved':'rejected',why); if(!changed) throw new ApiError(409,'INVALID_TRANSITION','Yeu cau da thay doi.'); await event(tx,actor,changed,`refund.${decision==='approve'?'approved':'rejected'}`); return {data:dto(changed),etag:tag(changed)};
      }}); await allowed(actor,'read',await store.order(null,initial.order.id)); return result;
    },
    async complete(actor,refundId,body,header,key) {
      id(actor,'actor'); id(refundId); id(key,'Idempotency-Key'); object(body,['evidenceFileId']); id(body.evidenceFileId,'evidenceFileId'); const initial=await lookup(actor,'complete',refundId);
      const result=await executeIdempotent({actor,key,operation:`refunds.${refundId}.complete`,payload:{body,ifMatch:header??null},run:async tx=>{
        const order=await store.order(tx,initial.order.id,true); await allowed(actor,'complete',order);
        const data=snapshot(await store.payments(tx,order.id)); const row=await store.get(tx,refundId,true); if(!row || row.order_id!==order.id) throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau hoan.');
        expected(header,row); if(row.status!=='approved') throw new ApiError(409,'INVALID_TRANSITION','Yeu cau chua duoc duyet.');
        const items=await store.items(tx,refundId); const actual=items.map(x=>({paymentRequestId:x.payment_request_id,amount:money(cents(x.amount))}));
        if (cents(row.amount)!==cents(data.total) || JSON.stringify(actual)!==JSON.stringify(data.items)) throw new ApiError(409,'REFUND_RECONCILIATION_REQUIRED','Tien thu da thay doi, can doi soat.');
        if(await verifyEvidence(tx,actor,body.evidenceFileId,order,row)!==true) throw new ApiError(404,'NOT_FOUND','Khong tim thay chung tu hoan.');
        const changed=await store.complete(tx,refundId,actor,body.evidenceFileId); if(!changed) throw new ApiError(409,'INVALID_TRANSITION','Yeu cau da thay doi.'); await event(tx,actor,changed,'refund.completed'); return {data:dto(changed),etag:tag(changed)};
      }}); await allowed(actor,'read',await store.order(null,initial.order.id)); return result;
    },
  };
}
module.exports={createRefundService, snapshot};
