'use strict';
const { ApiError } = require('../../shared/errors');
const missing = () => new ApiError(404, 'NOT_FOUND', 'Khong tim thay chung tu hoac tep.');

/** Called inside the document transaction after the order is locked. */
function createDocumentWorkflowHooks() {
  return {
    async assertDocumentEditable(client, { actor, order, document, action, input }) {
      if (!order || order.sale_id !== actor) throw missing();
      if (order.deleted_at || order.cancelled_at || order.completed_at || order.locked_at || ['cancelled','closed','completed','delivered'].includes(order.status)) {
        throw new ApiError(409,'ORDER_LOCKED','Don da ket thuc hoac bi khoa.');
      }
      const type = document?.document_type ?? input?.documentType;
      if (!['contract','handover'].includes(type)) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Loai chung tu chua duoc cau hinh.');
      if (type === 'contract') {
        const approved = await client.query("SELECT 1 FROM public.order_approval_steps WHERE order_id=$1 AND status='approved' LIMIT 1",[order.id]);
        if (approved.rowCount) throw new ApiError(409,'ORDER_LOCKED','Don da duoc duyet; khong duoc thay hop dong.');
      }
      // The reference PDFs and field mapping are not yet approved. Accept an
      // externally signed scan, but do not pretend to generate a contract.
      if (action === 'createVersion') throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Mau chung tu chua duoc phe duyet.');
      return true;
    },
    async assertFileAccess(client, { actor, fileId, document }) {
      const file = await client.query(`SELECT 1 FROM public.stored_files f
        WHERE f.id=$1 AND f.uploaded_by=$2 AND f.access_scope=$4
          AND lower(f.mime_type) IN ('application/pdf','image/png','image/jpeg') AND f.size_bytes>0
          AND NOT EXISTS (SELECT 1 FROM public.document_versions v JOIN public.documents d ON d.id=v.document_id
            WHERE v.file_id=f.id AND d.order_id<>$3)`,[fileId,actor,document.order_id,document.document_type]);
      if (!file.rowCount) throw missing();
      return true;
    },
    async buildSnapshot(client, { order, document }) {
      const result = await client.query(`SELECT o.id,o.order_code,o.customer_id,o.deal_id,o.sale_id,
        o.purchase_type,o.variant_id,o.color_id,o.sale_price::text AS sale_price,o.estimated_delivery_date,o.note,
        c.customer_type,c.legal_name,c.phone,c.email,c.address,c.identity_number,c.tax_code,c.representative_name,c.representative_title
        FROM public.sales_orders o JOIN public.customers c ON c.id=o.customer_id WHERE o.id=$1`,[order.id]);
      if (!result.rows[0]) throw missing();
      const items = await client.query('SELECT id,item_type,description,quantity::text,unit_price::text,amount::text,note FROM public.order_items WHERE order_id=$1 ORDER BY id',[order.id]);
      return { documentType: document.document_type, order: result.rows[0], items: items.rows };
    },
    async assertSignedAttachment(_client, { sourceVersion }) {
      if (sourceVersion) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh xac minh phien ban mau.');
      return true;
    },
  };
}

// Caller holds the order lock. Matching the server snapshot prevents reuse of
// an old scanned contract after an order/customer/item change. It does not
// verify the physical signatures or the contents of the uploaded image.
async function assertCurrentSignedContract(client, order) {
  const result = await client.query(`SELECT v.data_snapshot FROM public.documents d
    JOIN public.document_versions v ON v.document_id=d.id JOIN public.stored_files f ON f.id=v.file_id
    WHERE d.order_id=$1 AND d.document_type='contract' AND v.is_signed=true
    ORDER BY v.created_at DESC,v.id DESC LIMIT 1`,[order.id]);
  const saved=result.rows[0]?.data_snapshot;
  if (!saved || typeof saved!=='object') throw new ApiError(422,'BUSINESS_RULE_UNMET','Can ban hop dong da ky.');
  const current=await createDocumentWorkflowHooks().buildSnapshot(client,{order,document:{document_type:'contract'}});
  const normalize=x=>JSON.stringify(x,(_key,v)=>v instanceof Date?v.toISOString():v);
  // JSONB does not preserve key order; recursively order keys before comparison.
  const canonical=x=>Array.isArray(x)?x.map(canonical):x && typeof x==='object' && !(x instanceof Date)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
  if (normalize(canonical(saved))!==normalize(canonical(current))) throw new ApiError(409,'CONTRACT_OUTDATED','Don hang hoac thong tin khach da thay doi; can doi soat ban hop dong.');
  return true;
}
module.exports = { createDocumentWorkflowHooks, assertCurrentSignedContract };
