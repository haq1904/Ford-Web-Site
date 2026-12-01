'use strict';

require('dotenv').config({ quiet: true });
const { Client } = require('pg');
const { loadConfig } = require('../src/config');
const { hashPassword } = require('../src/modules/auth/password');
const { DEFAULT_CONTRACT_TEMPLATE_REGISTRY } = require('../src/modules/contracts/templates');
const { createDocumentWorkflowHooks } = require('../src/modules/documents/workflow-hooks');
const { createSupabaseStorage } = require('../src/modules/files/storage');

const U = (group, n) => `91000000-${String(group).padStart(4, '0')}-4000-8000-${String(n).padStart(12, '0')}`;

const TINY_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
  'utf8'
);

// Valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

const MODEL_IMAGES = {
  RANGER: '/images/vehicles/ranger.jpg',
  EVEREST: '/images/vehicles/everest.jpg',
  TERRITORY: '/images/vehicles/territory.jpg',
  EXPLORER: '/images/vehicles/explorer.jpg',
  TRANSIT: '/images/vehicles/transit.jpg',
};

const MODELS = [
  { code: 'RANGER', name: 'Ford Ranger' },
  { code: 'EVEREST', name: 'Ford Everest' },
  { code: 'TERRITORY', name: 'Ford Territory' },
  { code: 'EXPLORER', name: 'Ford Explorer' },
  { code: 'TRANSIT', name: 'Ford Transit' },
];

const VARIANTS = [
  { modelCode: 'RANGER', variantCode: 'RANGER-WT-4X4', name: 'Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT', description: 'Bán tải Ranger Wildtrak 4x4 AT', wsPrice: '925000000.00' },
  { modelCode: 'RANGER', variantCode: 'RANGER-XLS-4X2', name: 'Ranger XLS 2.0L 4x2 AT', description: 'Bán tải Ranger XLS 4x2 AT', wsPrice: '685000000.00' },
  { modelCode: 'EVEREST', variantCode: 'EVEREST-TIT-4X4', name: 'Everest Titanium+ 2.0L Bi-Turbo 4x4 AT', description: 'SUV 7 chỗ Everest Titanium+ 4x4 AT', wsPrice: '1399000000.00' },
  { modelCode: 'EVEREST', variantCode: 'EVEREST-SPT-4X2', name: 'Everest Sport 2.0L Turbo 4x2 AT', description: 'SUV 7 chỗ Everest Sport 4x2 AT', wsPrice: '1120000000.00' },
  { modelCode: 'TERRITORY', variantCode: 'TERRITORY-TIT-X', name: 'Territory Titanium X 1.5L EcoBoost', description: 'CUV 5 chỗ Territory Titanium X', wsPrice: '845000000.00' },
  { modelCode: 'EXPLORER', variantCode: 'EXPLORER-LTD-4WD', name: 'Explorer Limited 2.3L EcoBoost 4WD', description: 'SUV cao cấp Explorer Limited', wsPrice: '1980000000.00' },
  { modelCode: 'TRANSIT', variantCode: 'TRANSIT-TREND-16', name: 'Transit Trend 16 Chỗ 2.3L TDCi', description: 'Xe thương mại Transit 16 chỗ', wsPrice: '865000000.00' },
];

const COLORS = [
  { code: 'YLW-LUXE', name: 'Vàng Luxe' },
  { code: 'BLK-PANTHER', name: 'Đen Panther' },
  { code: 'WHT-SNOW', name: 'Trắng Tuyết' },
  { code: 'GRY-METEOR', name: 'Xám Meteor' },
  { code: 'SLV-BRIGHT', name: 'Bạc Tỏa Sáng' },
];

async function upsertStoredFile({ client, storage, bucket, id, objectKey, originalName, mimeType, buffer, uploadedBy, accessScope }) {
  const existing = await client.query(`SELECT id FROM public.stored_files WHERE id = $1`, [id]);
  if (existing.rowCount === 0 && storage) {
    try {
      await storage.upload(bucket, objectKey, buffer, mimeType);
    } catch (_err) {
      // Non-fatal if object already exists or Storage is offline; metadata still lets UI workflows operate
    }
  }
  await client.query(
    `INSERT INTO public.stored_files (id, bucket, object_key, original_name, mime_type, size_bytes, uploaded_by, access_scope)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (id) DO NOTHING`,
    [id, bucket, objectKey, originalName, mimeType, buffer.length, uploadedBy, accessScope]
  );
}

async function ensureOrderDocumentVersion({
  client,
  hooks,
  docId,
  verId,
  orderId,
  docNumber,
  docType,
  fileId,
  createdBy,
  isSigned,
}) {
  const orderRow = (await client.query(`SELECT * FROM public.sales_orders WHERE id = $1`, [orderId])).rows[0];
  if (!orderRow) throw new Error(`Missing order for document ${orderId}`);

  const docStatus = isSigned ? 'signed' : 'draft';
  await client.query(
    `INSERT INTO public.documents (id, order_id, document_type, document_number, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (id) DO NOTHING`,
    [docId, orderId, docType, docNumber, docStatus, createdBy]
  );

  let templateCode = null;
  let snapshot = null;
  if (docType === 'contract') {
    const resolved = await hooks.resolveTemplate(client, {
      order: orderRow,
      document: { id: docId, order_id: orderId, document_type: 'contract' },
      input: {},
    });
    templateCode = resolved.code;
    snapshot = await hooks.buildSnapshot(client, {
      order: orderRow,
      document: { id: docId, order_id: orderId, document_type: 'contract' },
      template: resolved,
    });
  } else {
    snapshot = await hooks.buildSnapshot(client, {
      order: orderRow,
      document: { id: docId, order_id: orderId, document_type: docType },
      template: null,
    });
  }

  await client.query(
    `INSERT INTO public.document_versions (
       id, document_id, version_number, template_code, data_snapshot, file_id, is_signed, signed_at, created_by
     )
     VALUES ($1,$2,1,$3,$4::jsonb,$5,$6,CASE WHEN $6 THEN now() - interval '1 day' ELSE NULL END,$7)
     ON CONFLICT (id) DO NOTHING`,
    [verId, docId, templateCode, JSON.stringify(snapshot), fileId, isSigned, createdBy]
  );
}

async function main() {
  const config = loadConfig();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required in .env');
  }

  let storage = null;
  if (config.storage?.url && config.storage?.key) {
    try {
      storage = createSupabaseStorage({ url: config.storage.url, key: config.storage.key });
    } catch (_err) {
      storage = null;
    }
  }
  const bucket = config.storage?.bucket || 'private-files';

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
  });
  await client.connect();

  const hooks = createDocumentWorkflowHooks({
    templateRegistry: DEFAULT_CONTRACT_TEMPLATE_REGISTRY,
  });

  try {
    await client.query('BEGIN');

    // 1. Roles lookup & ensure dangky + sale2 users exist
    const rolesRes = await client.query(`SELECT id, code FROM public.roles`);
    const roleMap = Object.fromEntries(rolesRes.rows.map(r => [r.code, r.id]));
    for (const code of ['admin', 'quanly', 'ketoan', 'sale', 'dangky']) {
      if (!roleMap[code]) throw new Error(`Missing role "${code}" in public.roles`);
    }

    const extraPasswordHash = await hashPassword('Test@123456');
    const extraUsers = [
      { id: U(100, 1), username: 'dangky', fullName: 'Đăng ký thử nghiệm', roleCode: 'dangky' },
      { id: U(100, 2), username: 'sale2', fullName: 'Sale 2 thử nghiệm', roleCode: 'sale' },
    ];
    for (const u of extraUsers) {
      await client.query(
        `INSERT INTO public.users (id, username, full_name, password_hash, is_active, must_change_password)
         VALUES ($1,$2,$3,$4,true,false)
         ON CONFLICT (username) DO NOTHING`,
        [u.id, u.username, u.fullName, extraPasswordHash]
      );
      const userRow = (await client.query(`SELECT id FROM public.users WHERE username = $1`, [u.username])).rows[0];
      await client.query(
        `INSERT INTO public.user_roles (user_id, role_id, assigned_at)
         VALUES ($1,$2,now())
         ON CONFLICT (user_id, role_id) DO NOTHING`,
        [userRow.id, roleMap[u.roleCode]]
      );
    }

    const usersRes = await client.query(`SELECT id, username FROM public.users`);
    const users = Object.fromEntries(usersRes.rows.map(r => [r.username, r.id]));
    const adminId = users.admin;
    const managerId = users.giamdoc || users.quanly;
    const accountantId = users.ketoan;
    const saleId = users.sale;
    const sale2Id = users.sale2;
    const dangkyId = users.dangky;
    if (!adminId || !managerId || !accountantId || !saleId || !sale2Id || !dangkyId) {
      throw new Error('Missing required user accounts after user setup');
    }

    // 2. Catalog: Models, Variants, Colors, VariantColors
    const modelIds = new Map();
    for (const m of MODELS) {
      const imgUrl = MODEL_IMAGES[m.code] || null;
      await client.query(
        `INSERT INTO public.vehicle_models (code, name, image_url, is_active)
         VALUES ($1,$2,$3,true)
         ON CONFLICT (code) DO UPDATE SET image_url = COALESCE(public.vehicle_models.image_url, EXCLUDED.image_url)`,
        [m.code, m.name, imgUrl]
      );
      const row = (await client.query(`SELECT id FROM public.vehicle_models WHERE code = $1`, [m.code])).rows[0];
      modelIds.set(m.code, row.id);
    }

    const variants = {};
    for (const v of VARIANTS) {
      const modelId = modelIds.get(v.modelCode);
      const imgUrl = MODEL_IMAGES[v.modelCode] || null;
      await client.query(
        `INSERT INTO public.vehicle_variants (model_id, model_code, name, description, ws_price, image_url, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,true)
         ON CONFLICT (model_code) DO UPDATE SET image_url = COALESCE(public.vehicle_variants.image_url, EXCLUDED.image_url)`,
        [modelId, v.variantCode, v.name, v.description, v.wsPrice, imgUrl]
      );
      variants[v.variantCode] = (await client.query(`SELECT id, model_id, model_code, name, ws_price FROM public.vehicle_variants WHERE model_code = $1`, [v.variantCode])).rows[0];
    }

    const colors = {};
    for (const c of COLORS) {
      await client.query(
        `INSERT INTO public.colors (code, name, is_active)
         VALUES ($1,$2,true)
         ON CONFLICT (code) DO NOTHING`,
        [c.code, c.name]
      );
      colors[c.code] = (await client.query(`SELECT id, code, name FROM public.colors WHERE code = $1`, [c.code])).rows[0];
    }

    for (const vr of Object.values(variants)) {
      for (const cl of Object.values(colors)) {
        await client.query(
          `INSERT INTO public.variant_colors (variant_id, color_id, is_active)
           VALUES ($1,$2,true)
           ON CONFLICT (variant_id, color_id) DO NOTHING`,
          [vr.id, cl.id]
        );
      }
    }

    // 3. Vehicles (16 vehicles, internal_code PMF-2026-001..016, source_status IN ('Sẵn', 'OK2S'))
    const vehicleSpecs = [
      { id: U(1, 1), code: 'PMF-2026-001', vr: 'RANGER-WT-4X4', cl: 'YLW-LUXE', vin: 'RLLPMF2026WT00001', eng: 'ENG26WT0001', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-24', loc: 'Showroom Phú Mỹ - Tầng 1', note: 'Xe sẵn sàng giữ 30 phút & tạo đơn ngay' },
      { id: U(1, 2), code: 'PMF-2026-002', vr: 'RANGER-WT-4X4', cl: 'BLK-PANTHER', vin: 'RLLPMF2026WT00002', eng: 'ENG26WT0002', src: 'OK2S', avail: 'available', eta: null, ata: '2026-11-25', loc: 'Bãi Kho Cát Lái - Khu A', note: 'Xe OK2S chuẩn bị giao' },
      { id: U(1, 3), code: 'PMF-2026-003', vr: 'RANGER-XLS-4X2', cl: 'WHT-SNOW', vin: 'RLLPMF2026XL00003', eng: 'ENG26XL0003', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-25', loc: 'Bãi Kho Cát Lái - Khu A', note: 'Ranger XLS sẵn sàng xuất kho' },
      { id: U(1, 4), code: 'PMF-2026-004', vr: 'EVEREST-TIT-4X4', cl: 'BLK-PANTHER', vin: 'RLLPMF2026EV00004', eng: 'ENG26EV0004', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-26', loc: 'Showroom Phú Mỹ - Tầng 1', note: 'Everest Titanium+ Đen Panther' },
      { id: U(1, 5), code: 'PMF-2026-005', vr: 'EVEREST-SPT-4X2', cl: 'SLV-BRIGHT', vin: 'RLLPMF2026ES00005', eng: 'ENG26ES0005', src: 'OK2S', avail: 'available', eta: null, ata: '2026-11-26', loc: 'Bãi Kho Quận 7', note: 'Everest Sport Bạc Tỏa Sáng' },
      { id: U(1, 6), code: 'PMF-2026-006', vr: 'TERRITORY-TIT-X', cl: 'WHT-SNOW', vin: 'RLLPMF2026TR00006', eng: 'ENG26TR0006', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-27', loc: 'Showroom Phú Mỹ - Khu CUV', note: 'Territory Trắng Tuyết tự do giữ xe' },
      { id: U(1, 7), code: 'PMF-2026-007', vr: 'EXPLORER-LTD-4WD', cl: 'GRY-METEOR', vin: 'RLLPMF2026EX00007', eng: 'ENG26EX0007', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-27', loc: 'Khu VIP Phú Mỹ', note: 'Explorer Limited sẵn giao' },
      { id: U(1, 8), code: 'PMF-2026-008', vr: 'TRANSIT-TREND-16', cl: 'SLV-BRIGHT', vin: 'RLLPMF2026TS00008', eng: 'ENG26TS0008', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-28', loc: 'Bãi Xe Thương Mại', note: 'Transit Trend 16 chỗ sẵn sàng bán' },
      // 2 available vehicles locked by open FIFO proposals
      { id: U(1, 9), code: 'PMF-2026-009', vr: 'TERRITORY-TIT-X', cl: 'GRY-METEOR', vin: 'RLLPMF2026TR00009', eng: 'ENG26TR0009', src: 'Sẵn', avail: 'available', eta: null, ata: '2026-11-29', loc: 'Bãi Kho Cát Lái - Khu B', note: 'Đang khóa đề xuất FIFO cho đơn PMF-DH-2612-008' },
      { id: U(1, 10), code: 'PMF-2026-010', vr: 'EVEREST-TIT-4X4', cl: 'WHT-SNOW', vin: 'RLLPMF2026EV00010', eng: 'ENG26EV0010', src: 'OK2S', avail: 'available', eta: null, ata: '2026-11-29', loc: 'Bãi Kho Cát Lái - Khu B', note: 'Đang có yêu cầu ngoại lệ phân bổ chờ Giám đốc duyệt' },
      // 4 allocated vehicles in active pipeline
      { id: U(1, 11), code: 'PMF-2026-011', vr: 'EXPLORER-LTD-4WD', cl: 'BLK-PANTHER', vin: 'RLLPMF2026EX00011', eng: 'ENG26EX0011', src: 'Sẵn', avail: 'allocated', eta: null, ata: '2026-11-20', loc: 'Khu VIP Phú Mỹ', note: 'Giữ theo đơn chờ Giám đốc duyệt Bước 3 (PMF-DH-2612-004)' },
      { id: U(1, 12), code: 'PMF-2026-012', vr: 'EVEREST-TIT-4X4', cl: 'WHT-SNOW', vin: 'RLLPMF2026EV00012', eng: 'ENG26EV0012', src: 'Sẵn', avail: 'allocated', eta: null, ata: '2026-11-18', loc: 'Khu Chờ Xuất HĐ Q.7', note: 'Chờ xuất hóa đơn GTGT & kiểm tra xe Stage A (PMF-DH-2612-005)' },
      { id: U(1, 13), code: 'PMF-2026-013', vr: 'RANGER-WT-4X4', cl: 'GRY-METEOR', vin: 'RLLPMF2026WT00013', eng: 'ENG26WT0013', src: 'OK2S', avail: 'allocated', eta: null, ata: '2026-11-16', loc: 'Khu Chờ Đăng Ký Q.7', note: 'Đang làm thủ tục bấm biển số (PMF-DH-2612-006)' },
      { id: U(1, 14), code: 'PMF-2026-014', vr: 'TERRITORY-TIT-X', cl: 'BLK-PANTHER', vin: 'RLLPMF2026TR00014', eng: 'ENG26TR0014', src: 'Sẵn', avail: 'allocated', eta: null, ata: '2026-11-14', loc: 'Khoang Giao Xe VIP', note: 'Đã có biển số, sẵn sàng bàn giao Stage B (PMF-DH-2612-007)' },
      // 2 delivered vehicles for completed orders & charts
      { id: U(1, 15), code: 'PMF-2026-015', vr: 'EVEREST-TIT-4X4', cl: 'SLV-BRIGHT', vin: 'RLLPMF2026EV00015', eng: 'ENG26EV0015', src: 'Sẵn', avail: 'delivered', eta: null, ata: '2026-11-05', loc: 'Đã giao khách hàng', note: 'Đã bàn giao hoàn tất (PMF-DH-2611-001)' },
      { id: U(1, 16), code: 'PMF-2026-016', vr: 'TRANSIT-TREND-16', cl: 'WHT-SNOW', vin: 'RLLPMF2026TS00016', eng: 'ENG26TS0016', src: 'OK2S', avail: 'delivered', eta: null, ata: '2026-11-02', loc: 'Đã giao khách hàng', note: 'Đã bàn giao hoàn tất (PMF-DH-2611-002)' },
    ];

    for (let i = 0; i < vehicleSpecs.length; i++) {
      const v = vehicleSpecs[i];
      await client.query(
        `INSERT INTO public.vehicles (
           id, internal_code, variant_id, color_id, vin, engine_number, model_year,
           source_status, availability_status, estimated_arrival_date, actual_arrival_date, location, note
         )
         VALUES ($1,$2,$3,$4,$5,$6,2026,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (vin) DO NOTHING`,
        [v.id, v.code, variants[v.vr].id, colors[v.cl].id, v.vin, v.eng, v.src, v.avail, v.eta, v.ata, v.loc, v.note]
      );
      await client.query(
        `INSERT INTO public.vehicle_status_history (id, vehicle_id, old_status, new_status, changed_by, reason, changed_at)
         VALUES ($1,$2,NULL,$3,$4,$5,now() - interval '3 days')
         ON CONFLICT (id) DO NOTHING`,
        [U(11, i + 1), v.id, v.avail, adminId, 'Khởi tạo dữ liệu xe manual test Phú Mỹ Ford']
      );
    }

    // 4. Customers (10 realistic individual & company customers)
    const customers = [
      { id: U(2, 1), type: 'individual', name: 'Nguyễn Minh Tuấn', phone: '0903812456', email: 'minhtuan.nguyen@example.com', addr: '142 Nguyễn Lương Bằng, P. Tân Phú, Q.7, TP.HCM', cccd: '079088014523', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 2), type: 'company', name: 'Công ty TNHH Vận Tải Hoàng Gia', phone: '02837758899', email: 'ketoan@hoanggia-transport.example.vn', addr: 'Lô K4 KCN Hiệp Phước, Nhà Bè, TP.HCM', cccd: null, tax: '0314567891', rep: 'Phạm Quốc Bảo', repTitle: 'Giám đốc', owner: saleId },
      { id: U(2, 3), type: 'individual', name: 'Trần Thị Thu Hà', phone: '0918445902', email: 'thuha.tran@example.com', addr: '88 Huỳnh Tấn Phát, Q.7, TP.HCM', cccd: '079192008341', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 4), type: 'individual', name: 'Lê Hoàng Nam', phone: '0987654321', email: 'hoangnam.le@example.com', addr: '45 Đường số 10, KDC Him Lam, Q.7, TP.HCM', cccd: '079090025614', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 5), type: 'company', name: 'Công ty CP Xây Dựng An Thịnh Phát', phone: '02838629911', email: 'info@anthinhphat.example.vn', addr: '62 Nguyễn Văn Linh, Bình Chánh, TP.HCM', cccd: null, tax: '0316677882', rep: 'Huỳnh Tấn Lực', repTitle: 'Tổng Giám đốc', owner: saleId },
      { id: U(2, 6), type: 'company', name: 'Công ty CP Logistics Cát Lái', phone: '02837425566', email: 'ops@catlailogistics.example.vn', addr: 'KCN Cát Lái 2, TP. Thủ Đức, TP.HCM', cccd: null, tax: '0312233445', rep: 'Trần Văn Hải', repTitle: 'Giám đốc Điều hành', owner: saleId },
      { id: U(2, 7), type: 'individual', name: 'Võ Hoàng Yến', phone: '0933556677', email: 'hoangyen.vo@example.com', addr: '19 Mai Chí Thọ, TP. Thủ Đức, TP.HCM', cccd: '079195004129', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 8), type: 'individual', name: 'Phạm Ngọc Ánh', phone: '0977203388', email: 'anh.pham92@example.com', addr: '310 Lê Văn Việt, TP. Thủ Đức, TP.HCM', cccd: '079194017732', tax: null, rep: null, repTitle: null, owner: sale2Id },
      { id: U(2, 9), type: 'individual', name: 'Đỗ Quốc Khánh', phone: '0909445511', email: 'khanh.do@example.com', addr: '15 Trần Não, P. An Khánh, TP. Thủ Đức, TP.HCM', cccd: '079091009988', tax: null, rep: null, repTitle: null, owner: sale2Id },
      { id: U(2, 10), type: 'company', name: 'Công ty CP Du Lịch Nam Bộ', phone: '02839102244', email: 'dieuhanh@nambo.example.vn', addr: '215 Võ Văn Tần, Q.3, TP.HCM', cccd: null, tax: '0309876543', rep: 'Đặng Thị Ngọc Mai', repTitle: 'Phó Tổng Giám đốc', owner: sale2Id },
    ];
    for (const c of customers) {
      await client.query(
        `INSERT INTO public.customers (id, customer_type, legal_name, phone, email, address, identity_number, tax_code, representative_name, representative_title, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO NOTHING`,
        [c.id, c.type, c.name, c.phone, c.email, c.addr, c.cccd, c.tax, c.rep, c.repTitle, c.owner]
      );
    }

    // 5. Deals (6 CRM records)
    const deals = [
      { id: U(3, 1), custId: U(2, 1), phone: '0903812456', sale: saleId, status: 'active', vr: variants['RANGER-WT-4X4'].id, reason: null },
      { id: U(3, 2), custId: U(2, 2), phone: '02837758899', sale: saleId, status: 'active', vr: variants['EVEREST-TIT-4X4'].id, reason: null },
      { id: U(3, 3), custId: U(2, 4), phone: '0987654321', sale: saleId, status: 'won', vr: variants['EXPLORER-LTD-4WD'].id, reason: 'Khách đồng ý cọc Explorer Limited' },
      { id: U(3, 4), custId: U(2, 5), phone: '02838629911', sale: saleId, status: 'won', vr: variants['EVEREST-TIT-4X4'].id, reason: 'Chốt hợp đồng xe công ty thanh toán 100%' },
      { id: U(3, 5), custId: U(2, 10), phone: '02839102244', sale: sale2Id, status: 'won', vr: variants['TRANSIT-TREND-16'].id, reason: 'Đã giao xe Transit cho đoàn du lịch' },
      { id: U(3, 6), custId: U(2, 9), phone: '0909445511', sale: sale2Id, status: 'lost', vr: variants['TERRITORY-TIT-X'].id, reason: 'Khách hủy đơn hoàn cọc' },
    ];
    for (let i = 0; i < deals.length; i++) {
      const d = deals[i];
      await client.query(
        `INSERT INTO public.deals (id, customer_id, contact_phone, assigned_sale_id, status, interested_variant_id, closed_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$4)
         ON CONFLICT (id) DO NOTHING`,
        [d.id, d.custId, d.phone, d.sale, d.status, d.vr, d.reason]
      );
      await client.query(
        `INSERT INTO public.deal_histories (id, deal_id, action, old_value, new_value, reason, actor_id, occurred_at)
         VALUES ($1,$2,'status_change',NULL,$3::jsonb,$4,$5,now() - interval '2 days')
         ON CONFLICT (id) DO NOTHING`,
        [U(31, i + 1), d.id, JSON.stringify({ status: d.status }), d.reason || 'Khởi tạo hồ sơ cơ hội bán hàng', d.sale]
      );
    }

    // 6. Stored Files (uploaded to private bucket if Storage is reachable)
    const files = [
      { id: U(20, 1), key: 'manual-seed/contract-002.pdf', name: 'HDMB-002-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 2), key: 'manual-seed/contract-003.pdf', name: 'HDMB-003-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 3), key: 'manual-seed/contract-004.pdf', name: 'HDMB-004-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 4), key: 'manual-seed/contract-005.pdf', name: 'HDMB-005-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 5), key: 'manual-seed/contract-006.pdf', name: 'HDMB-006-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 6), key: 'manual-seed/contract-007.pdf', name: 'HDMB-007-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 7), key: 'manual-seed/contract-101.pdf', name: 'HDMB-2611-001-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'contract' },
      { id: U(20, 8), key: 'manual-seed/contract-102.pdf', name: 'HDMB-2611-002-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: sale2Id, scope: 'contract' },
      { id: U(20, 9), key: 'manual-seed/inspection-006.png', name: 'kiem-tra-xe-006.png', mime: 'image/png', buf: TINY_PNG, by: saleId, scope: 'handover-inspection' },
      { id: U(20, 10), key: 'manual-seed/inspection-007.png', name: 'kiem-tra-xe-007.png', mime: 'image/png', buf: TINY_PNG, by: saleId, scope: 'handover-inspection' },
      { id: U(20, 11), key: 'manual-seed/reg-result-007.pdf', name: 'giay-hen-bien-so-007.pdf', mime: 'application/pdf', buf: TINY_PDF, by: dangkyId, scope: 'registration-result' },
      { id: U(20, 12), key: 'manual-seed/reg-result-101.pdf', name: 'dang-ky-xe-51K66888.pdf', mime: 'application/pdf', buf: TINY_PDF, by: dangkyId, scope: 'registration-result' },
      { id: U(20, 13), key: 'manual-seed/reg-result-102.pdf', name: 'dang-ky-xe-51H53979.pdf', mime: 'application/pdf', buf: TINY_PDF, by: dangkyId, scope: 'registration-result' },
      { id: U(20, 14), key: 'manual-seed/handover-101.pdf', name: 'BBBG-2611-001-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: saleId, scope: 'handover' },
      { id: U(20, 15), key: 'manual-seed/handover-102.pdf', name: 'BBBG-2611-002-signed.pdf', mime: 'application/pdf', buf: TINY_PDF, by: sale2Id, scope: 'handover' },
    ];
    for (const f of files) {
      await upsertStoredFile({
        client,
        storage,
        bucket,
        id: f.id,
        objectKey: f.key,
        originalName: f.name,
        mimeType: f.mime,
        buffer: f.buf,
        uploadedBy: f.by,
        accessScope: f.scope,
      });
    }

    // 7. 14 Sales Orders covering every single workflow state
    const orders = [
      { id: U(4, 1), code: 'PMF-DH-2612-001', custId: U(2, 1), dealId: U(3, 1), sale: saleId, buy: 'cash', vr: 'RANGER-WT-4X4', cl: 'YLW-LUXE', price: '965000000.00', status: 'draft', eta: '2026-12-10', submitted: false, cancelled: false, completed: false, note: 'Đơn nháp chưa ký HĐ, có phụ kiện 3M - Sale test tạo bản mềm & trình duyệt' },
      { id: U(4, 2), code: 'PMF-DH-2612-002', custId: U(2, 2), dealId: U(3, 2), sale: saleId, buy: 'bank_loan', vr: 'EVEREST-TIT-4X4', cl: 'BLK-PANTHER', price: '1458000000.00', status: 'pending_approval', eta: '2026-12-12', submitted: true, cancelled: false, completed: false, note: 'Chờ Kế toán duyệt cọc 100tr & Duyệt Bước 1' },
      { id: U(4, 3), code: 'PMF-DH-2612-003', custId: U(2, 3), dealId: null, sale: saleId, buy: 'cash', vr: 'RANGER-XLS-4X2', cl: 'WHT-SNOW', price: '705000000.00', status: 'pending_approval', eta: '2026-12-11', submitted: true, cancelled: false, completed: false, note: 'Đã qua Bước 1 - Chờ Admin Duyệt Bước 2' },
      { id: U(4, 4), code: 'PMF-DH-2612-004', custId: U(2, 4), dealId: U(3, 3), sale: saleId, buy: 'bank_loan', vr: 'EXPLORER-LTD-4WD', cl: 'BLK-PANTHER', price: '1999000000.00', status: 'pending_approval', eta: '2026-12-09', submitted: true, cancelled: false, completed: false, note: 'Đã qua Bước 1 & 2, có TBCT NH - Chờ Giám đốc Duyệt Bước 3' },
      { id: U(4, 5), code: 'PMF-DH-2612-005', custId: U(2, 5), dealId: U(3, 4), sale: saleId, buy: 'cash', vr: 'EVEREST-TIT-4X4', cl: 'WHT-SNOW', price: '1458000000.00', status: 'allocated', eta: '2026-12-07', submitted: true, cancelled: false, completed: false, note: 'Đã duyệt 3 bước & thu đủ 100% - Chờ xuất VAT và kiểm tra xe Stage A' },
      { id: U(4, 6), code: 'PMF-DH-2612-006', custId: U(2, 6), dealId: null, sale: saleId, buy: 'bank_loan', vr: 'RANGER-WT-4X4', cl: 'GRY-METEOR', price: '965000000.00', status: 'allocated', eta: '2026-12-05', submitted: true, cancelled: false, completed: false, note: 'Đã xuất VAT & kiểm tra xe Stage A - Phòng Đăng ký xử lý biển số' },
      { id: U(4, 7), code: 'PMF-DH-2612-007', custId: U(2, 7), dealId: null, sale: saleId, buy: 'cash', vr: 'TERRITORY-TIT-X', cl: 'BLK-PANTHER', price: '889000000.00', status: 'allocated', eta: '2026-12-04', submitted: true, cancelled: false, completed: false, note: 'Đã có biển 51K-789.45 - Sẵn sàng bàn giao Stage B' },
      { id: U(4, 8), code: 'PMF-DH-2612-008', custId: U(2, 1), dealId: null, sale: saleId, buy: 'cash', vr: 'TERRITORY-TIT-X', cl: 'GRY-METEOR', price: '889000000.00', status: 'deposited', eta: '2026-12-15', submitted: true, cancelled: false, completed: false, note: 'Đơn chờ xe FIFO #1 - Đang có đề xuất ghép xe PMF-2026-009' },
      { id: U(4, 9), code: 'PMF-DH-2612-009', custId: U(2, 8), dealId: null, sale: sale2Id, buy: 'bank_loan', vr: 'EVEREST-TIT-4X4', cl: 'WHT-SNOW', price: '1458000000.00', status: 'deposited', eta: '2026-12-16', submitted: true, cancelled: false, completed: false, note: 'Đơn chờ xe FIFO #2 - Có ngoại lệ phân bổ PMF-2026-010 chờ Giám đốc' },
      { id: U(4, 10), code: 'PMF-DH-2612-010', custId: U(2, 3), dealId: null, sale: saleId, buy: 'cash', vr: 'RANGER-XLS-4X2', cl: 'WHT-SNOW', price: '705000000.00', status: 'draft', eta: '2026-12-18', submitted: false, cancelled: false, completed: false, note: 'Đơn nháp có yêu cầu xóa đơn chờ Giám đốc phê duyệt' },
      { id: U(4, 11), code: 'PMF-DH-2612-011', custId: U(2, 7), dealId: null, sale: saleId, buy: 'cash', vr: 'EVEREST-SPT-4X2', cl: 'SLV-BRIGHT', price: '1150000000.00', status: 'cancelled', eta: '2026-12-14', submitted: true, cancelled: true, completed: false, note: 'Đơn đã hủy có yêu cầu hoàn tiền chờ Giám đốc duyệt' },
      { id: U(4, 12), code: 'PMF-DH-2612-012', custId: U(2, 9), dealId: U(3, 6), sale: sale2Id, buy: 'bank_loan', vr: 'TERRITORY-TIT-X', cl: 'WHT-SNOW', price: '889000000.00', status: 'cancelled', eta: '2026-12-12', submitted: true, cancelled: true, completed: false, note: 'Đơn đã hủy: có phiếu thu pending đối soát + hoàn tiền đã duyệt chờ Kế toán chi' },
      { id: U(4, 13), code: 'PMF-DH-2611-001', custId: U(2, 5), dealId: null, sale: saleId, buy: 'cash', vr: 'EVEREST-TIT-4X4', cl: 'SLV-BRIGHT', price: '1458000000.00', status: 'delivered', eta: '2026-11-18', submitted: true, cancelled: false, completed: true, note: 'Đã hoàn tất bàn giao xe Everest Titanium+ Bạc Tỏa Sáng' },
      { id: U(4, 14), code: 'PMF-DH-2611-002', custId: U(2, 10), dealId: U(3, 5), sale: sale2Id, buy: 'cash', vr: 'TRANSIT-TREND-16', cl: 'WHT-SNOW', price: '889000000.00', status: 'delivered', eta: '2026-11-15', submitted: true, cancelled: false, completed: true, note: 'Đã hoàn tất bàn giao xe Transit Trend 16 chỗ' },
    ];

    for (const o of orders) {
      await client.query(
        `INSERT INTO public.sales_orders (
           id, order_code, customer_id, deal_id, sale_id, purchase_type, variant_id, color_id,
           sale_price, status, estimated_delivery_date, note,
           submitted_at, cancelled_at, cancel_reason, completed_at, locked_at
         )
         VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
           CASE WHEN $13 THEN now() - interval '2 days' ELSE NULL END,
           CASE WHEN $14 THEN now() - interval '1 day' ELSE NULL END,
           CASE WHEN $14 THEN 'Khách hàng thay đổi kế hoạch mua xe' ELSE NULL END,
           CASE WHEN $15 THEN now() - interval '3 days' ELSE NULL END,
           CASE WHEN $15 THEN now() - interval '3 days' ELSE NULL END
         )
         ON CONFLICT (order_code) DO NOTHING`,
        [o.id, o.code, o.custId, o.dealId, o.sale, o.buy, variants[o.vr].id, colors[o.cl].id, o.price, o.status, o.eta, o.note, o.submitted, o.cancelled, o.completed]
      );
    }

    // Order Items (accessory / service items)
    const orderItems = [
      { id: U(41, 1), orderId: U(4, 1), type: 'accessory', desc: 'Dán phim cách nhiệt 3M Crystalline toàn xe', qty: 1, unit: '12000000.00', amt: '12000000.00', note: 'Phụ kiện lắp thêm trước bàn giao' },
      { id: U(41, 2), orderId: U(4, 1), type: 'service', desc: 'Phủ gầm chống rỉ Wurth Đức', qty: 1, unit: '4500000.00', amt: '4500000.00', note: 'Theo nhu cầu khách' },
      { id: U(41, 3), orderId: U(4, 5), type: 'accessory', desc: 'Bệ bước điện & Camera hành trình Vietmap', qty: 1, unit: '18500000.00', amt: '18500000.00', note: 'Đã lắp hoàn chỉnh tại xưởng' },
      { id: U(41, 4), orderId: U(4, 13), type: 'gift', desc: 'Gói bảo dưỡng 1.000 km đầu & thảm lót sàn', qty: 1, unit: '0.00', amt: '0.00', note: 'Quà tặng chính hãng' },
    ];
    for (const it of orderItems) {
      await client.query(
        `INSERT INTO public.order_items (id, order_id, item_type, description, quantity, unit_price, amount, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO NOTHING`,
        [it.id, it.orderId, it.type, it.desc, it.qty, it.unit, it.amt, it.note]
      );
    }

    // 8. Signed Contract Documents (must be inserted AFTER order_items so canonical snapshot matches 100%)
    const contractSpecs = [
      { docId: U(50, 1), verId: U(51, 1), orderId: U(4, 2), num: 'HDMB-2612-002', fileId: U(20, 1), by: saleId },
      { docId: U(50, 2), verId: U(51, 2), orderId: U(4, 3), num: 'HDMB-2612-003', fileId: U(20, 2), by: saleId },
      { docId: U(50, 3), verId: U(51, 3), orderId: U(4, 4), num: 'HDMB-2612-004', fileId: U(20, 3), by: saleId },
      { docId: U(50, 4), verId: U(51, 4), orderId: U(4, 5), num: 'HDMB-2612-005', fileId: U(20, 4), by: saleId },
      { docId: U(50, 5), verId: U(51, 5), orderId: U(4, 6), num: 'HDMB-2612-006', fileId: U(20, 5), by: saleId },
      { docId: U(50, 6), verId: U(51, 6), orderId: U(4, 7), num: 'HDMB-2612-007', fileId: U(20, 6), by: saleId },
      { docId: U(50, 7), verId: U(51, 7), orderId: U(4, 13), num: 'HDMB-2611-001', fileId: U(20, 7), by: saleId },
      { docId: U(50, 8), verId: U(51, 8), orderId: U(4, 14), num: 'HDMB-2611-002', fileId: U(20, 8), by: sale2Id },
    ];
    for (const cs of contractSpecs) {
      await ensureOrderDocumentVersion({
        client,
        hooks,
        docId: cs.docId,
        verId: cs.verId,
        orderId: cs.orderId,
        docNumber: cs.num,
        docType: 'contract',
        fileId: cs.fileId,
        createdBy: cs.by,
        isSigned: true,
      });
    }

    // Signed handover docs for completed orders
    await ensureOrderDocumentVersion({
      client, hooks, docId: U(50, 9), verId: U(51, 9), orderId: U(4, 13), docNumber: 'BBBG-2611-001',
      docType: 'handover', fileId: U(20, 14), createdBy: saleId, isSigned: true,
    });
    await ensureOrderDocumentVersion({
      client, hooks, docId: U(50, 10), verId: U(51, 10), orderId: U(4, 14), docNumber: 'BBBG-2611-002',
      docType: 'handover', fileId: U(20, 15), createdBy: sale2Id, isSigned: true,
    });

    // 9. Allocation Requests & Vehicle Allocations (orders 004, 005, 006, 007 + delivered 11-001, 11-002)
    const allocs = [
      { reqId: U(5, 1), allocId: U(52, 1), orderId: U(4, 4), vehId: U(1, 11), reqBy: saleId, revBy: adminId, status: 'allocated', reason: 'Giữ xe Explorer Limited cho đơn chờ Giám đốc duyệt Bước 3' },
      { reqId: U(5, 2), allocId: U(52, 2), orderId: U(4, 5), vehId: U(1, 12), reqBy: saleId, revBy: adminId, status: 'allocated', reason: 'Phân bổ xe Everest Trắng cho đơn công ty An Thịnh Phát' },
      { reqId: U(5, 3), allocId: U(52, 3), orderId: U(4, 6), vehId: U(1, 13), reqBy: saleId, revBy: adminId, status: 'allocated', reason: 'Phân bổ xe Ranger Wildtrak cho Logistics Cát Lái' },
      { reqId: U(5, 4), allocId: U(52, 4), orderId: U(4, 7), vehId: U(1, 14), reqBy: saleId, revBy: adminId, status: 'allocated', reason: 'Phân bổ xe Territory Đen cho Võ Hoàng Yến' },
      { reqId: U(5, 5), allocId: U(52, 5), orderId: U(4, 13), vehId: U(1, 15), reqBy: saleId, revBy: adminId, status: 'delivered', reason: 'Đã bàn giao Everest Bạc Tỏa Sáng' },
      { reqId: U(5, 6), allocId: U(52, 6), orderId: U(4, 14), vehId: U(1, 16), reqBy: sale2Id, revBy: adminId, status: 'delivered', reason: 'Đã bàn giao Transit Trend 16 chỗ' },
    ];
    for (const a of allocs) {
      await client.query(
        `INSERT INTO public.allocation_requests (id, order_id, requested_by, status, requested_at, reviewed_by, reviewed_at, reason)
         VALUES ($1,$2,$3,'approved',now() - interval '3 days',$4,now() - interval '2 days',$5)
         ON CONFLICT (id) DO NOTHING`,
        [a.reqId, a.orderId, a.reqBy, a.revBy, a.reason]
      );
      await client.query(
        `INSERT INTO public.vehicle_allocations (id, request_id, order_id, vehicle_id, status, allocated_by, allocated_at, released_at)
         VALUES ($1,$2,$3,$4,$5,$6,now() - interval '2 days',NULL)
         ON CONFLICT (id) DO NOTHING`,
        [a.allocId, a.reqId, a.orderId, a.vehId, a.status, a.revBy]
      );
    }

    // 10. Order Approval Steps (orders 002..007 & 11-001..11-002)
    const approvalStepMatrix = [
      // order 002: step 1 pending
      [U(4, 2), [['pending', null], ['pending', null], ['pending', null]]],
      // order 003: step 1 approved, step 2 pending
      [U(4, 3), [['approved', accountantId], ['pending', null], ['pending', null]]],
      // order 004: step 1 & 2 approved, step 3 pending
      [U(4, 4), [['approved', accountantId], ['approved', adminId], ['pending', null]]],
      // orders 005, 006, 007, 11-001, 11-002: all 3 steps approved
      [U(4, 5), [['approved', accountantId], ['approved', adminId], ['approved', managerId]]],
      [U(4, 6), [['approved', accountantId], ['approved', adminId], ['approved', managerId]]],
      [U(4, 7), [['approved', accountantId], ['approved', adminId], ['approved', managerId]]],
      [U(4, 13), [['approved', accountantId], ['approved', adminId], ['approved', managerId]]],
      [U(4, 14), [['approved', accountantId], ['approved', adminId], ['approved', managerId]]],
    ];
    for (const [orderId, steps] of approvalStepMatrix) {
      for (let idx = 0; idx < steps.length; idx++) {
        const [st, actor] = steps[idx];
        await client.query(
          `INSERT INTO public.order_approval_steps (id, order_id, step_no, status, decided_by, decided_at, reason)
           VALUES ($1,$2,$3::smallint,$4::text,$5::uuid,CASE WHEN $4::text = 'pending' THEN NULL ELSE now() - interval '1 day' END,CASE WHEN $4::text = 'approved' THEN 'Đã phê duyệt đủ điều kiện bước ' || ($3::int)::text ELSE NULL END)
           ON CONFLICT (order_id, step_no) DO NOTHING`,
          [U(62, Number(orderId.slice(-2)) * 10 + idx + 1), orderId, idx + 1, st, actor]
        );
      }
    }

    // 11. Payment Requests & Payment Confirmations
    const payments = [
      // order 002: pending deposit (accountant verifies)
      { id: U(6, 1), orderId: U(4, 2), type: 'deposit', amt: '100000000.00', date: '2026-11-30', method: 'bank_transfer', by: saleId, status: 'pending', note: 'Cọc công ty Hoàng Gia chuyển khoản Techcombank - chờ Kế toán duyệt', dec: null },
      // order 003: confirmed deposit
      { id: U(6, 2), orderId: U(4, 3), type: 'deposit', amt: '50000000.00', date: '2026-11-28', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Đã nhận cọc Ranger XLS', dec: 'confirmed', decReason: 'Đã khớp sao kê MB Bank' },
      // order 004: confirmed deposit
      { id: U(6, 3), orderId: U(4, 4), type: 'deposit', amt: '80000000.00', date: '2026-11-27', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Cọc Explorer Limited', dec: 'confirmed', decReason: 'Đã khớp sao kê Vietcombank' },
      // order 005: deposit + partial = 100% (1.458B)
      { id: U(6, 4), orderId: U(4, 5), type: 'deposit', amt: '100000000.00', date: '2026-11-20', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Cọc Everest công ty An Thịnh Phát', dec: 'confirmed', decReason: 'Đã xác nhận tiền cọc' },
      { id: U(6, 5), orderId: U(4, 5), type: 'partial', amt: '1358000000.00', date: '2026-11-25', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Thanh toán phần còn lại đủ 100%', dec: 'confirmed', decReason: 'Đã nhận đủ tiền xe trước xuất VAT' },
      // order 006: deposit + counterpart + bank_disbursement = 100% (965M)
      { id: U(6, 6), orderId: U(4, 6), type: 'deposit', amt: '50000000.00', date: '2026-11-18', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Cọc Ranger Wildtrak Logistics Cát Lái', dec: 'confirmed', decReason: 'Đã đối chiếu sao kê' },
      { id: U(6, 7), orderId: U(4, 6), type: 'counterpart', amt: '240000000.00', date: '2026-11-21', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Tiền đối ứng 30%', dec: 'confirmed', decReason: 'Đã nhận tiền đối ứng' },
      { id: U(6, 8), orderId: U(4, 6), type: 'bank_disbursement', amt: '675000000.00', date: '2026-11-24', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Ngân hàng VPBank giải ngân thực tế 70%', dec: 'confirmed', decReason: 'Đã nhận tiền giải ngân từ VPBank' },
      // order 007: 100% full (889M)
      { id: U(6, 9), orderId: U(4, 7), type: 'deposit', amt: '50000000.00', date: '2026-11-16', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Cọc Territory Đen', dec: 'confirmed', decReason: 'Đã khớp sao kê' },
      { id: U(6, 10), orderId: U(4, 7), type: 'partial', amt: '839000000.00', date: '2026-11-20', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Thanh toán đủ trước đăng ký & bàn giao', dec: 'confirmed', decReason: 'Thu đủ 100%' },
      // order 008 (FIFO #1): confirmed deposit
      { id: U(6, 11), orderId: U(4, 8), type: 'deposit', amt: '50000000.00', date: '2026-11-22', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Cọc chờ xe FIFO #1', dec: 'confirmed', decReason: 'Đã vào hàng chờ FIFO lúc 09:00' },
      // order 009 (FIFO #2): confirmed deposit
      { id: U(6, 12), orderId: U(4, 9), type: 'deposit', amt: '100000000.00', date: '2026-11-23', method: 'bank_transfer', by: sale2Id, status: 'confirmed', note: 'Cọc chờ xe FIFO #2', dec: 'confirmed', decReason: 'Đã vào hàng chờ FIFO #2' },
      // order 011 (cancelled, refund pending): confirmed deposit
      { id: U(6, 13), orderId: U(4, 11), type: 'deposit', amt: '50000000.00', date: '2026-11-21', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Tiền cọc chờ duyệt hoàn tiền', dec: 'confirmed', decReason: 'Đã thu tiền cọc trước khi hủy đơn' },
      // order 012 (cancelled, refund approved + 1 pending non-disbursement payment to test reconciliation)
      { id: U(6, 14), orderId: U(4, 12), type: 'deposit', amt: '60000000.00', date: '2026-11-19', method: 'bank_transfer', by: sale2Id, status: 'confirmed', note: 'Tiền cọc hợp lệ hoàn lại khách', dec: 'confirmed', decReason: 'Đã khớp sao kê trước khi hủy đơn' },
      { id: U(6, 15), orderId: U(4, 12), type: 'partial', amt: '20000000.00', date: '2026-11-26', method: 'bank_transfer', by: sale2Id, status: 'pending', note: 'Phiếu thu bổ sung trên đơn đã hủy - Kế toán đối soát', dec: null },
      // orders 11-001 & 11-002 (delivered): 100% confirmed
      { id: U(6, 16), orderId: U(4, 13), type: 'deposit', amt: '100000000.00', date: '2026-11-04', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Cọc Everest Bạc', dec: 'confirmed', decReason: 'Đã đối chiếu' },
      { id: U(6, 17), orderId: U(4, 13), type: 'partial', amt: '1358000000.00', date: '2026-11-10', method: 'bank_transfer', by: saleId, status: 'confirmed', note: 'Thu đủ tiền giao xe', dec: 'confirmed', decReason: 'Đã thu đủ' },
      { id: U(6, 18), orderId: U(4, 14), type: 'deposit', amt: '80000000.00', date: '2026-11-01', method: 'bank_transfer', by: sale2Id, status: 'confirmed', note: 'Cọc Transit Trend', dec: 'confirmed', decReason: 'Đã đối chiếu' },
      { id: U(6, 19), orderId: U(4, 14), type: 'partial', amt: '809000000.00', date: '2026-11-08', method: 'bank_transfer', by: sale2Id, status: 'confirmed', note: 'Thu đủ trước giao Transit', dec: 'confirmed', decReason: 'Đã thu đủ' },
    ];
    for (let i = 0; i < payments.length; i++) {
      const p = payments[i];
      await client.query(
        `INSERT INTO public.payment_requests (id, order_id, payment_type, amount, payment_date, method, requested_by, status, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.orderId, p.type, p.amt, p.date, p.method, p.by, p.status, p.note]
      );
      if (p.dec) {
        await client.query(
          `INSERT INTO public.payment_confirmations (id, payment_request_id, decision, confirmed_amount, actor_id, reason, evidence_note, decided_at)
           VALUES ($1,$2,$3,$4,$5,$6,'Xác nhận đối chiếu sao kê Phú Mỹ Ford',now() - interval '2 days')
           ON CONFLICT (id) DO NOTHING`,
          [U(61, i + 1), p.id, p.dec, p.amt, accountantId, p.decReason]
        );
      }
    }

    // 12. Bank Loans (strictly using reviewing / approved / rejected — never disbursed)
    const loans = [
      { id: U(7, 1), orderId: U(4, 2), bank: 'Techcombank - Chi nhánh Sài Gòn', status: 'reviewing', noticeDate: null, amt: '1020600000.00', note: 'Đang thẩm định hồ sơ vay doanh nghiệp (70%)' },
      { id: U(7, 2), orderId: U(4, 4), bank: 'VPBank AutoLoan - Quận 7', status: 'approved', noticeDate: '2026-11-28', amt: '1399300000.00', note: 'Đã có Thông báo cho vay (chưa giải ngân thực tế)' },
      { id: U(7, 3), orderId: U(4, 6), bank: 'VPBank AutoLoan - Quận 7', status: 'approved', noticeDate: '2026-11-20', amt: '675000000.00', note: 'Đã có TBCT và đã tạo phiếu thu bank_disbursement xác nhận thực thu' },
      { id: U(7, 4), orderId: U(4, 9), bank: 'TPBank Auto - TP. Thủ Đức', status: 'approved', noticeDate: '2026-11-25', amt: '1020600000.00', note: 'Đã duyệt hạn mức vay 70%, đang chờ ghép VIN' },
      { id: U(7, 5), orderId: U(4, 12), bank: 'VIB - Quận 1', status: 'rejected', noticeDate: null, amt: '622300000.00', note: 'Từ chối hồ sơ vay: Dư nợ tín dụng hiện tại vượt tỷ lệ DTI quy định' },
    ];
    for (const l of loans) {
      await client.query(
        `INSERT INTO public.bank_loans (id, order_id, bank_name, status, approval_notice_date, expected_financed_amount, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (order_id) DO NOTHING`,
        [l.id, l.orderId, l.bank, l.status, l.noticeDate, l.amt, l.note]
      );
    }

    // 13. Invoice Requests
    const invoices = [
      { id: U(8, 1), orderId: U(4, 5), by: saleId, status: 'pending', procBy: null, note: 'Đủ tiền 100% - Đề nghị Kế toán xuất hóa đơn GTGT để chuyển Đăng ký' },
      { id: U(8, 2), orderId: U(4, 6), by: saleId, status: 'completed', procBy: accountantId, note: 'Đã xuất HĐ GTGT điện tử số 0004128' },
      { id: U(8, 3), orderId: U(4, 7), by: saleId, status: 'completed', procBy: accountantId, note: 'Đã xuất HĐ GTGT điện tử số 0004115' },
      { id: U(8, 4), orderId: U(4, 13), by: saleId, status: 'completed', procBy: accountantId, note: 'Đã xuất HĐ GTGT hoàn tất' },
      { id: U(8, 5), orderId: U(4, 14), by: sale2Id, status: 'completed', procBy: accountantId, note: 'Đã xuất HĐ GTGT hoàn tất' },
    ];
    for (const inv of invoices) {
      await client.query(
        `INSERT INTO public.invoice_requests (id, order_id, requested_by, status, requested_at, processed_by, note)
         VALUES ($1,$2,$3,$4,now() - interval '2 days',$5,$6)
         ON CONFLICT (id) DO NOTHING`,
        [inv.id, inv.orderId, inv.by, inv.status, inv.procBy, inv.note]
      );
    }

    // 14. Vehicle Proposals & Exceptions (FIFO queue test)
    await client.query(
      `INSERT INTO public.vehicle_proposals (id, vehicle_id, order_id, status, proposed_at, reason)
       VALUES ($1,$2,$3,'pending',now() - interval '6 hours','Tự động đề xuất FIFO theo thứ tự xác nhận cọc đơn PMF-DH-2612-008')
       ON CONFLICT (id) DO NOTHING`,
      [U(70, 1), U(1, 9), U(4, 8)]
    );
    await client.query(
      `INSERT INTO public.vehicle_proposals (id, vehicle_id, order_id, status, proposed_at, reason)
       VALUES ($1,$2,$3,'exception_pending',now() - interval '5 hours','Đề xuất FIFO gốc bị Admin gửi yêu cầu ngoại lệ ưu tiên giao xe sớm')
       ON CONFLICT (id) DO NOTHING`,
      [U(70, 2), U(1, 10), U(4, 9)]
    );
    await client.query(
      `INSERT INTO public.vehicle_proposal_exceptions (id, proposal_id, target_order_id, requested_by, reason, status)
       VALUES ($1,$2,$3,$4,'Khách hàng doanh nghiệp cam kết thanh toán 100% trong ngày để kịp ngày khai trương tuyến vận tải','pending')
       ON CONFLICT (id) DO NOTHING`,
      [U(71, 1), U(70, 2), U(4, 9), adminId]
    );

    // 15. Order Deletion Request (order 010) & Refunds (orders 011, 012)
    await client.query(
      `INSERT INTO public.approval_requests (id, request_type, order_id, requested_by, status, reason)
       VALUES ($1,'order_deletion',$2,$3,'pending','Khách đổi ý sang dòng Everest Titanium+, xin xóa đơn nháp Ranger XLS này')
       ON CONFLICT (id) DO NOTHING`,
      [U(13, 1), U(4, 10), saleId]
    );

    await client.query(
      `INSERT INTO public.refund_requests (id, order_id, requested_by, reason, amount, status)
       VALUES ($1,$2,$3,'Khách hàng hủy đơn do thay đổi kế hoạch tài chính cá nhân',50000000.00,'pending')
       ON CONFLICT (id) DO NOTHING`,
      [U(72, 1), U(4, 11), saleId]
    );
    await client.query(
      `INSERT INTO public.refund_items (id, refund_request_id, payment_request_id, amount)
       VALUES ($1,$2,$3,50000000.00)
       ON CONFLICT (id) DO NOTHING`,
      [U(73, 1), U(72, 1), U(6, 13)]
    );

    await client.query(
      `INSERT INTO public.refund_requests (id, order_id, requested_by, reason, amount, status, decided_by, decided_at, decision_reason)
       VALUES ($1,$2,$3,'Ngân hàng VIB từ chối hồ sơ vay, hoàn cọc cho khách theo quy định',60000000.00,'approved',$4,now() - interval '6 hours','Giám đốc đã duyệt hoàn tiền - chuyển Kế toán đối soát và chi hoàn')
       ON CONFLICT (id) DO NOTHING`,
      [U(72, 2), U(4, 12), sale2Id, managerId]
    );
    await client.query(
      `INSERT INTO public.refund_items (id, refund_request_id, payment_request_id, amount)
       VALUES ($1,$2,$3,60000000.00)
       ON CONFLICT (id) DO NOTHING`,
      [U(73, 2), U(72, 2), U(6, 14)]
    );

    // 16. Handovers (Stage A / Stage B / Completed) & Checklist items
    const handovers = [
      { id: U(10, 1), orderId: U(4, 5), vehId: U(1, 12), sale: saleId, status: 'draft', handAt: null, docId: null, inspBy: null, inspFile: null, note: 'Chưa xác nhận kiểm tra xe Stage A — Sale test tải ảnh & Confirm Inspection' },
      { id: U(10, 2), orderId: U(4, 6), vehId: U(1, 13), sale: saleId, status: 'ready', handAt: null, docId: null, inspBy: saleId, inspFile: U(20, 9), note: 'Đã xác nhận Stage A - Đang chờ Phòng Đăng ký hoàn tất biển số' },
      { id: U(10, 3), orderId: U(4, 7), vehId: U(1, 14), sale: saleId, status: 'ready', handAt: null, docId: null, inspBy: saleId, inspFile: U(20, 10), note: 'Đã có biển số 51K-789.45 & Stage A - Sẵn sàng bàn giao Stage B' },
      { id: U(10, 4), orderId: U(4, 13), vehId: U(1, 15), sale: saleId, status: 'completed', handAt: "now() - interval '4 days'", docId: U(50, 9), inspBy: saleId, inspFile: U(20, 9), note: 'Đã hoàn tất bàn giao xe Everest Titanium+' },
      { id: U(10, 5), orderId: U(4, 14), vehId: U(1, 16), sale: sale2Id, status: 'completed', handAt: "now() - interval '6 days'", docId: U(50, 10), inspBy: sale2Id, inspFile: U(20, 10), note: 'Đã hoàn tất bàn giao xe Transit Trend 16 chỗ' },
    ];
    const pdiItems = [
      { code: 'PDI_EXTERIOR', desc: 'Kiểm tra sơn, thân vỏ, kính & cụm đèn trước/sau' },
      { code: 'PDI_INTERIOR', desc: 'Kiểm tra nội thất, điều hòa, màn hình SYNC 4A & lốp dự phòng' },
      { code: 'DOC_HANDOVER', desc: 'Kiểm tra đủ 2 chìa khóa, sổ bảo hành & bộ giấy tờ theo xe' },
    ];
    for (let i = 0; i < handovers.length; i++) {
      const h = handovers[i];
      await client.query(
        `INSERT INTO public.handovers (
           id, order_id, vehicle_id, sale_id, status, handover_at, signed_document_id,
           inspection_confirmed_by, inspection_confirmed_at, inspection_photo_file_id, note
         )
         VALUES (
           $1,$2,$3,$4,$5,
           ${h.handAt ? h.handAt : 'NULL'},
           $6,$7,
           CASE WHEN $7::uuid IS NULL THEN NULL ELSE now() - interval '2 days' END,
           $8,$9
         )
         ON CONFLICT (order_id) DO NOTHING`,
        [h.id, h.orderId, h.vehId, h.sale, h.status, h.docId, h.inspBy, h.inspFile, h.note]
      );
      for (let j = 0; j < pdiItems.length; j++) {
        const it = pdiItems[j];
        const passed = Boolean(h.inspBy);
        await client.query(
          `INSERT INTO public.handover_checklist_items (id, handover_id, item_code, description, result, confirmed_by, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (id) DO NOTHING`,
          [U(101, i * 10 + j + 1), h.id, it.code, it.desc, passed ? 'passed' : 'pending', passed ? h.sale : null, passed ? 'Đạt kiểm tra thực tế' : 'Chờ Sale kiểm tra xe Stage A']
        );
      }
    }

    // 17. Registration Cases (orders 006 [accepted, overdue], 007 [completed], 11-001 [completed], 11-002 [completed])
    const regCases = [
      { id: U(9, 1), orderId: U(4, 6), status: 'accepted', offsetDays: -2, plate: null, resFile: null, note: 'Đã tiếp nhận hồ sơ từ VAT & Stage A, trễ hẹn bấm biển 2 ngày - DangKy upload file kết quả & nhập biển để Hoàn tất' },
      { id: U(9, 2), orderId: U(4, 7), status: 'completed', offsetDays: -1, plate: '51K-789.45', resFile: U(20, 11), note: 'Đã hoàn tất bấm biển số 51K-789.45 và tải giấy hẹn CSGT' },
      { id: U(9, 3), orderId: U(4, 13), status: 'completed', offsetDays: -6, plate: '51K-668.88', resFile: U(20, 12), note: 'Đã giao cavet & biển số hoàn chỉnh' },
      { id: U(9, 4), orderId: U(4, 14), status: 'completed', offsetDays: -8, plate: '51H-539.79', resFile: U(20, 13), note: 'Đã giao biển vàng kinh doanh vận tải' },
    ];
    const regDocs = [
      { code: 'CMND_CCCD', desc: 'CCCD/ĐKKD pháp nhân hợp lệ' },
      { code: 'HOA_DON_VAT', desc: 'Hóa đơn GTGT điện tử xuất cho khách' },
      { code: 'LE_PHI_TRUOC_BA', desc: 'Biên lai nộp lệ phí trước bạ' },
      { code: 'BIEN_SO', desc: 'Giấy hẹn / Kết quả đăng ký biển số CSGT' },
    ];
    for (let i = 0; i < regCases.length; i++) {
      const rc = regCases[i];
      await client.query(
        `INSERT INTO public.registration_cases (id, order_id, assigned_to, status, estimated_completion_date, license_plate, result_file_id, note)
         VALUES ($1,$2,$3,$4,(CURRENT_DATE + make_interval(days => $5::int))::date,$6,$7,$8)
         ON CONFLICT (order_id) DO NOTHING`,
        [rc.id, rc.orderId, dangkyId, rc.status, rc.offsetDays, rc.plate, rc.resFile, rc.note]
      );
      for (let j = 0; j < regDocs.length; j++) {
        const d = regDocs[j];
        const st = rc.status === 'completed' ? 'approved' : (j < 2 ? 'approved' : 'submitted');
        await client.query(
          `INSERT INTO public.registration_checklist_items (id, case_id, document_type, status, reviewed_by, note)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO NOTHING`,
          [U(91, i * 10 + j + 1), rc.id, d.code, st, st === 'approved' ? dangkyId : null, d.desc]
        );
      }
    }

    // 18. Ford Order Requests (3 procurement batches)
    await client.query(
      `INSERT INTO public.approval_requests (id, request_type, requested_by, status, reason)
       VALUES ($1,'ford_procurement',$2,'pending','Trình Giám đốc duyệt phiếu đặt xe nhà máy FORD-202612-002')
       ON CONFLICT (id) DO NOTHING`,
      [U(13, 2), adminId]
    );
    const fordBatches = [
      { id: U(14, 1), num: 'FORD-202612-001', status: 'draft', approvalId: null, vr: 'RANGER-WT-4X4', cl: 'YLW-LUXE', qty: 4, note: 'Bản nháp đặt bổ sung Ranger Wildtrak — Admin test Gửi GĐ duyệt' },
      { id: U(14, 2), num: 'FORD-202612-002', status: 'submitted', approvalId: U(13, 2), vr: 'EVEREST-TIT-4X4', cl: 'WHT-SNOW', qty: 3, note: 'Đã trình Giám đốc — Giám đốc test Duyệt / Từ chối' },
      { id: U(14, 3), num: 'FORD-202612-003', status: 'approved', approvalId: null, vr: 'TERRITORY-TIT-X', cl: 'BLK-PANTHER', qty: 5, note: 'Giám đốc đã duyệt — Admin test Xuất Excel Dealer Payment Request' },
    ];
    for (let i = 0; i < fordBatches.length; i++) {
      const fb = fordBatches[i];
      const vr = variants[fb.vr];
      const cl = colors[fb.cl];
      const total = (Number(vr.ws_price) * fb.qty).toFixed(2);
      await client.query(
        `INSERT INTO public.ford_order_requests (
           id, request_number, ship_to, document_send_to, offset_amount, deduct_amount, actual_paid,
           bank_details, request_date, status, created_by, approval_request_id, note
         )
         VALUES ($1,$2,'Công ty CP Phú Mỹ Ford - KCN Cát Lái 2, TP. Thủ Đức','Phòng Kế toán Phú Mỹ Ford',0,0,$3,'Techcombank CN Sài Gòn - STK 19036888999',CURRENT_DATE,$4,$5,$6,$7)
         ON CONFLICT (request_number) DO NOTHING`,
        [fb.id, fb.num, total, fb.status, adminId, fb.approvalId, fb.note]
      );
      await client.query(
        `INSERT INTO public.ford_order_request_items (
           id, request_id, variant_id, color_id, model_code_snapshot, model_description_snapshot,
           color_code_snapshot, color_description_snapshot, quantity, ws_price, line_total
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO NOTHING`,
        [U(141, i + 1), fb.id, vr.id, cl.id, vr.model_code, vr.name, cl.code, cl.name, fb.qty, vr.ws_price, total]
      );
    }

    // 19. Notifications for all 6 test users
    const notifs = [
      { id: U(15, 1), to: adminId, type: 'order.approval.step_ready', key: 'seed-step2-003', title: 'Đơn PMF-DH-2612-003 chờ Admin duyệt Bước 2', body: 'Kế toán đã duyệt cọc Bước 1, vui lòng kiểm tra hợp đồng & phân bổ xe.', tType: 'order', tId: U(4, 3) },
      { id: U(15, 2), to: adminId, type: 'vehicle_proposal.created', key: 'seed-prop-1', title: 'Đề xuất phân bổ FIFO mới cho PMF-2026-009', body: 'Xe Territory PMF-2026-009 được tự động ghép đề xuất cho đơn PMF-DH-2612-008.', tType: 'vehicle_proposal', tId: U(70, 1) },
      { id: U(15, 3), to: accountantId, type: 'order.approval.step_ready', key: 'seed-step1-002', title: 'Đơn PMF-DH-2612-002 chờ duyệt cọc Bước 1', body: 'Khách Công ty Hoàng Gia đã chuyển cọc 100.000.000 đ.', tType: 'order', tId: U(4, 2) },
      { id: U(15, 4), to: accountantId, type: 'refund.approved', key: 'seed-ref-2', title: 'Yêu cầu hoàn tiền đơn PMF-DH-2612-012 chờ chi', body: 'Giám đốc đã duyệt hoàn 60.000.000 đ; cần đối soát phiếu thu pending trước khi hoàn tất.', tType: 'refund', tId: U(72, 2) },
      { id: U(15, 5), to: managerId, type: 'order.approval.step_ready', key: 'seed-step3-004', title: 'Đơn PMF-DH-2612-004 chờ Giám đốc duyệt Bước 3', body: 'Đơn vay ngân hàng đã có TBCT VPBank, đủ điều kiện bước cuối.', tType: 'order', tId: U(4, 4) },
      { id: U(15, 6), to: managerId, type: 'vehicle_proposal.exception_requested', key: 'seed-exc-1', title: 'Yêu cầu ngoại lệ phân bổ xe PMF-2026-010', body: 'Admin đề xuất chuyển xe Everest sang đơn PMF-DH-2612-009.', tType: 'vehicle_proposal', tId: U(70, 2) },
      { id: U(15, 7), to: managerId, type: 'ford_order.submitted', key: 'seed-ford-2', title: 'Phiếu đặt xe nhà máy FORD-202612-002 chờ duyệt', body: 'Đề nghị đặt 3 xe Everest Titanium+ Trắng Tuyết từ Ford Việt Nam.', tType: 'ford_order', tId: U(14, 2) },
      { id: U(15, 8), to: managerId, type: 'order_deletion.requested', key: 'seed-del-10', title: 'Yêu cầu xóa đơn nháp PMF-DH-2612-010', body: 'Sale đề xuất hủy bỏ đơn nháp do khách đổi dòng xe.', tType: 'order', tId: U(4, 10) },
      { id: U(15, 9), to: dangkyId, type: 'registration.assigned', key: 'seed-reg-1', title: 'Hồ sơ đăng ký đơn PMF-DH-2612-006 quá hạn 2 ngày', body: 'Đã xuất VAT & xác nhận kiểm tra xe Stage A; cần tải file kết quả & nhập biển số.', tType: 'registration', tId: U(9, 1) },
      { id: U(15, 10), to: saleId, type: 'registration.completed', key: 'seed-hand-7', title: 'Đơn PMF-DH-2612-007 đã có biển 51K-789.45', body: 'Xe sẵn sàng bàn giao Stage B cho khách hàng Võ Hoàng Yến.', tType: 'order', tId: U(4, 7) },
      { id: U(15, 11), to: saleId, type: 'order.stage_a_ready', key: 'seed-insp-5', title: 'Đơn PMF-DH-2612-005 sẵn sàng kiểm tra xe Stage A', body: 'Đã duyệt 3 bước và gán xe PMF-2026-012; vui lòng tải ảnh & xác nhận kiểm tra xe.', tType: 'order', tId: U(4, 5) },
      { id: U(15, 12), to: sale2Id, type: 'refund.approved', key: 'seed-sale2-ref-2', title: 'Giám đốc đã duyệt hoàn tiền đơn PMF-DH-2612-012', body: 'Đang chờ Kế toán đối soát & hoàn tất chi trả cho khách.', tType: 'refund', tId: U(72, 2) },
    ];
    for (const n of notifs) {
      await client.query(
        `INSERT INTO public.notifications (id, recipient_id, event_type, event_key, title, body, target_type, target_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (recipient_id, event_type, event_key) DO NOTHING`,
        [n.id, n.to, n.type, n.key, n.title, n.body, n.tType, n.tId]
      );
    }

    await client.query('COMMIT');

    const summaryTables = [
      'users', 'vehicle_models', 'vehicle_variants', 'colors', 'variant_colors',
      'vehicles', 'customers', 'deals', 'sales_orders', 'order_items',
      'documents', 'document_versions', 'stored_files', 'order_approval_steps',
      'payment_requests', 'bank_loans', 'invoice_requests', 'vehicle_proposals',
      'vehicle_proposal_exceptions', 'refund_requests', 'handovers',
      'registration_cases', 'ford_order_requests', 'notifications',
    ];
    const counts = {};
    for (const t of summaryTables) {
      const r = await client.query(`SELECT count(*)::int AS c FROM public.${t}`);
      counts[t] = r.rows[0].c;
    }
    console.log('Manual test seed completed:', JSON.stringify(counts, null, 2));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Manual test seed failed:', err.message);
  process.exit(1);
});
