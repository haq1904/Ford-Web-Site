'use strict';
const { ApiError } = require('../../shared/errors');
const { resolveApprovedTemplate } = require('../contracts/templates');
const { getSellerProfile } = require('../contracts/seller-profile');
const missing = () => new ApiError(404, 'NOT_FOUND', 'Khong tim thay chung tu hoac tep.');

function isApprovedEntry(entry) {
  return Boolean(
    entry &&
    entry.approved === true &&
    typeof entry.version === 'string' &&
    entry.version.trim() &&
    typeof entry.sha256 === 'string' &&
    /^[0-9a-f]{64}$/i.test(entry.sha256) &&
    typeof entry.templateId === 'string' &&
    entry.templateId.trim()
  );
}

/** Called inside the document transaction after the order is locked. */
function createDocumentWorkflowHooks({ templateRegistry = null } = {}) {
  const hooks = {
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
      // Without a configured template registry, soft generation stays blocked and
      // only externally signed scans can be attached.
      if (action === 'createVersion' && (!templateRegistry || type !== 'contract')) {
        throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Mau chung tu chua duoc phe duyet.');
      }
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
    async buildSnapshot(client, { order, document, template = null }) {
      const result = await client.query(`SELECT o.id,o.order_code,o.customer_id,o.deal_id,o.sale_id,
        o.purchase_type,o.variant_id,o.color_id,o.sale_price::text AS sale_price,o.estimated_delivery_date,o.note,
        c.customer_type,c.legal_name,c.phone,c.email,c.address,c.identity_number,c.tax_code,c.representative_name,c.representative_title
        FROM public.sales_orders o JOIN public.customers c ON c.id=o.customer_id WHERE o.id=$1`,[order.id]);
      if (!result.rows[0]) throw missing();
      const items = await client.query('SELECT id,item_type,description,quantity::text,unit_price::text,amount::text,note FROM public.order_items WHERE order_id=$1 ORDER BY id',[order.id]);
      const snapshot = { documentType: document.document_type, order: result.rows[0], items: items.rows };
      if (template && document?.document_type === 'contract') {
        const orderRow = result.rows[0];
        const variantRes = await client.query(
          `SELECT vv.id, vv.model_id, vv.model_code, vv.name, vv.description,
                  vm.code AS model_family_code, vm.name AS model_name
           FROM public.vehicle_variants vv
           LEFT JOIN public.vehicle_models vm ON vm.id = vv.model_id
           WHERE vv.id = $1`,
          [orderRow.variant_id ?? null]
        );
        const colorRes = await client.query(
          'SELECT id, code, name FROM public.colors WHERE id = $1',
          [orderRow.color_id ?? null]
        );
        const vehicleRes = await client.query(
          `SELECT v.id, v.vin, v.engine_number, v.model_year, v.internal_code, v.location
           FROM public.vehicles v
           WHERE v.id = COALESCE(
             (SELECT va.vehicle_id FROM public.vehicle_allocations va WHERE va.order_id = $1 AND va.released_at IS NULL ORDER BY va.allocated_at DESC LIMIT 1),
             (SELECT vh.vehicle_id FROM public.vehicle_holds vh WHERE vh.order_id = $1 AND vh.ended_at IS NULL ORDER BY vh.started_at DESC LIMIT 1)
           )
           LIMIT 1`,
          [order.id]
        );
        const entry = templateRegistry && Object.hasOwn(templateRegistry, template.code) ? templateRegistry[template.code] : null;
        snapshot.variant = variantRes.rows[0] ?? null;
        snapshot.color = colorRes.rows[0] ?? null;
        snapshot.vehicle = vehicleRes.rows[0] ?? null;
        snapshot.seller = getSellerProfile();
        snapshot.templateMeta = {
          code: template.code,
          version: template.version,
          sha256: template.sha256,
          templateId: template.templateId,
          title: template.title ?? entry?.title ?? null,
          clauses: entry?.clauses ?? null,
        };
      }
      return snapshot;
    },
    async assertSignedAttachment(_client, { sourceVersion }) {
      if (sourceVersion) {
        if (!templateRegistry) {
          throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh xac minh phien ban mau.');
        }
        const code = sourceVersion.template_code;
        const entry = typeof code === 'string' && Object.hasOwn(templateRegistry, code) ? templateRegistry[code] : null;
        if (!isApprovedEntry(entry)) {
          throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Mau hop dong chua duoc phe duyet.');
        }
      }
      return true;
    },
  };

  if (templateRegistry) {
    hooks.resolveTemplate = async (client, { order, document, input }) => {
      if (document?.document_type !== 'contract') {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Loai chung tu chua duoc cau hinh.');
      }
      const customerRes = await client.query('SELECT customer_type FROM public.customers WHERE id=$1', [order.customer_id]);
      const customerType = customerRes.rows[0]?.customer_type;
      if (!customerType) throw missing();
      const resolved = resolveApprovedTemplate(customerType, order.purchase_type, templateRegistry);
      if (input?.templateCode !== undefined && input?.templateCode !== null && input.templateCode !== resolved.code) {
        throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Mau hop dong phai khop loai khach hang va hinh thuc mua.');
      }
      const entry = templateRegistry[resolved.code];
      return {
        ...resolved,
        title: typeof entry?.title === 'string' ? entry.title : null,
      };
    };
  }

  return hooks;
}

// Caller holds the order lock. Matching the server snapshot prevents reuse of
// an old scanned contract after an order/customer/item change. It does not
// verify the physical signatures or the contents of the uploaded image.
async function assertCurrentSignedContract(client, order) {
  const result = await client.query(`SELECT v.data_snapshot FROM public.documents d
    JOIN public.document_versions v ON v.document_id=d.id JOIN public.stored_files f ON f.id=v.file_id
    WHERE d.order_id=$1 AND d.document_type='contract' AND v.is_signed=true
    ORDER BY v.version_number DESC,v.created_at DESC,v.id DESC LIMIT 1`,[order.id]);
  const saved=result.rows[0]?.data_snapshot;
  if (!saved || typeof saved!=='object') throw new ApiError(422,'BUSINESS_RULE_UNMET','Can ban hop dong da ky.');
  // Project strictly to canonical order/customer/item fields so soft-contract
  // metadata (variant, color, vehicle, templateMeta) does not mask or cause false diffs.
  const savedCore={documentType:saved.documentType,order:saved.order,items:saved.items};
  const current=await createDocumentWorkflowHooks().buildSnapshot(client,{order,document:{document_type:'contract'}});
  const normalize=x=>JSON.stringify(x,(_key,v)=>v instanceof Date?v.toISOString():v);
  // JSONB does not preserve key order; recursively order keys before comparison.
  const canonical=x=>Array.isArray(x)?x.map(canonical):x && typeof x==='object' && !(x instanceof Date)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
  if (normalize(canonical(savedCore))!==normalize(canonical(current))) throw new ApiError(409,'CONTRACT_OUTDATED','Don hang hoac thong tin khach da thay doi; can doi soat ban hop dong.');
  return true;
}
module.exports = { createDocumentWorkflowHooks, assertCurrentSignedContract };
