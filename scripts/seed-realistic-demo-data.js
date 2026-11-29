require('dotenv').config({ quiet: true });
const { Client } = require('pg');

const U = (group, n) => `90000000-${String(group).padStart(4, '0')}-4000-8000-${String(n).padStart(12, '0')}`;

const MODEL_IMAGES = {
  RANGER: '/images/vehicles/ranger.jpg',
  EVEREST: '/images/vehicles/everest.jpg',
  TERRITORY: '/images/vehicles/territory.jpg',
  EXPLORER: '/images/vehicles/explorer.jpg',
  TRANSIT: '/images/vehicles/transit.jpg',
};

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 15000,
  });
  await client.connect();

  try {
    await client.query('BEGIN');

    // 1. Lookup existing users (read-only)
    const usersRes = await client.query(`SELECT id, username FROM public.users`);
    const users = Object.fromEntries(usersRes.rows.map(r => [r.username, r.id]));
    const adminId = users.admin;
    const saleId = users.sale;
    const saleNewId = users.sale_new || saleId;
    const ketoanId = users.ketoan;
    const quanlyId = users.quanly;
    const dangkyId = users.dangky;
    if (!adminId || !saleId || !ketoanId || !quanlyId || !dangkyId) {
      throw new Error('Missing seeded staff user accounts (admin, sale, ketoan, quanly, dangky)');
    }

    // 2. Lookup catalog rows & assign showroom vehicle photos
    const modelsRes = await client.query(`SELECT id, code, name FROM public.vehicle_models`);
    const models = Object.fromEntries(modelsRes.rows.map(r => [r.code, r]));

    for (const [code, imageUrl] of Object.entries(MODEL_IMAGES)) {
      if (models[code]) {
        await client.query(
          `UPDATE public.vehicle_models SET image_url = $1 WHERE id = $2`,
          [imageUrl, models[code].id]
        );
      }
    }

    const variantsRes = await client.query(`SELECT id, model_id, model_code, name, ws_price FROM public.vehicle_variants`);
    const variants = Object.fromEntries(variantsRes.rows.map(r => [r.model_code, r]));
    const variantsByModelId = new Map(variantsRes.rows.map(r => [r.model_id, r]));

    for (const [code, imageUrl] of Object.entries(MODEL_IMAGES)) {
      const m = models[code];
      const vr = m ? variantsByModelId.get(m.id) : null;
      if (vr) {
        await client.query(
          `UPDATE public.vehicle_variants SET image_url = $1 WHERE id = $2`,
          [imageUrl, vr.id]
        );
      }
    }

    const colorsRes = await client.query(`SELECT id, code, name FROM public.colors`);
    const colors = Object.fromEntries(colorsRes.rows.map(r => [r.code, r]));

    const vRanger = variants['RANGER-WT-4X4'];
    const vEverest = variants['EVEREST-TIT-4X4'];
    const vTerritory = variants['TERRITORY-TIT-X'];
    const vExplorer = variants['EXPLORER-LTD-4WD'];
    const vTransit = variants['TRANSIT-TREND-16'];

    const cYlw = colors['YLW-LUXE'];
    const cBlk = colors['BLK-PANTHER'];
    const cWht = colors['WHT-SNOW'];
    const cGry = colors['GRY-METEOR'];
    const cSlv = colors['SLV-BRIGHT'];

    // Ensure variant_colors active pairs exist for combinations we use
    const allVariants = [vRanger, vEverest, vTerritory, vExplorer, vTransit].filter(Boolean);
    const allColors = [cYlw, cBlk, cWht, cGry, cSlv].filter(Boolean);
    for (const vr of allVariants) {
      for (const cl of allColors) {
        await client.query(
          `INSERT INTO public.variant_colors (variant_id, color_id, is_active)
           VALUES ($1, $2, true)
           ON CONFLICT (variant_id, color_id) DO NOTHING`,
          [vr.id, cl.id]
        );
      }
    }

    // 3. Seed additional realistic vehicles (+10 -> 14 total)
    const demoVehicles = [
      { id: U(1, 5), vr: vRanger, cl: cBlk, vin: 'VNPMF2026SHOW0005', eng: 'ENWT260005', year: 2026, src: 'OK XE', avail: 'available', eta: null, ata: '2026-11-18', loc: 'Bãi Kho Quận 7 - Khu A', note: 'Xe đã PDI hoàn chỉnh, sẵn sàng giao ngay 24h' },
      { id: U(1, 6), vr: vRanger, cl: cWht, vin: 'VNPMF2026SHOW0006', eng: 'ENWT260006', year: 2026, src: 'OK XE', avail: 'held', eta: null, ata: '2026-11-19', loc: 'Showroom Phú Mỹ - Tầng 1', note: 'Đang giữ cọc chờ duyệt thanh toán' },
      { id: U(1, 7), vr: vRanger, cl: cGry, vin: 'VNPMF2026SHOW0007', eng: 'ENWT260007', year: 2026, src: 'IN_TRANSIT', avail: 'incoming', eta: '2026-12-08', ata: null, loc: 'Vận chuyển từ Hải Dương', note: 'Dự kiến cập bãi tuần 2 tháng 12' },
      { id: U(1, 8), vr: vEverest, cl: cWht, vin: 'VNPMF2026SHOW0008', eng: 'ENEV260008', year: 2026, src: 'OK XE', avail: 'allocated', eta: null, ata: '2026-11-12', loc: 'Khu Giao Xe Quận 7', note: 'Đã khóa VIN theo hợp đồng khách doanh nghiệp' },
      { id: U(1, 9), vr: vEverest, cl: cSlv, vin: 'VNPMF2026SHOW0009', eng: 'ENEV260009', year: 2026, src: 'OK2S', avail: 'delivered', eta: null, ata: '2026-10-25', loc: 'Đã giao khách hàng', note: 'Hoàn tất bàn giao và đăng kiểm' },
      { id: U(1, 10), vr: vTerritory, cl: cBlk, vin: 'VNPMF2026SHOW0010', eng: 'ENTR260010', year: 2026, src: 'OK XE', avail: 'available', eta: null, ata: '2026-11-21', loc: 'Bãi Kho Quận 7 - Khu B', note: 'Xe trưng bày nội thất mới' },
      { id: U(1, 11), vr: vTerritory, cl: cGry, vin: 'VNPMF2026SHOW0011', eng: 'ENTR260011', year: 2026, src: 'IN_TRANSIT', avail: 'incoming', eta: '2026-12-12', ata: null, loc: 'Xe đang trung chuyển', note: 'Về kho theo lô T12' },
      { id: U(1, 12), vr: vExplorer, cl: cBlk, vin: 'VNPMF2026SHOW0012', eng: 'ENEX260012', year: 2026, src: 'OK XE', avail: 'allocated', eta: null, ata: '2026-11-10', loc: 'Khu VIP Phú Mỹ', note: 'Chờ xuất hóa đơn GTGT và nộp thuế trước bạ' },
      { id: U(1, 13), vr: vTransit, cl: cSlv, vin: 'VNPMF2026SHOW0013', eng: 'ENTS260013', year: 2026, src: 'OK XE', avail: 'available', eta: null, ata: '2026-11-22', loc: 'Bãi Xe Thương Mại', note: 'Phù hợp khách du lịch / hợp đồng vận tải' },
      { id: U(1, 14), vr: vTransit, cl: cWht, vin: 'VNPMF2026SHOW0014', eng: 'ENTS260014', year: 2026, src: 'OK2S', avail: 'delivered', eta: null, ata: '2026-11-02', loc: 'Đã giao khách hàng', note: 'Bàn giao cho doanh nghiệp vận tải Sài Gòn' },
    ];

    for (const v of demoVehicles) {
      await client.query(
        `INSERT INTO public.vehicles (id, variant_id, color_id, vin, engine_number, model_year, source_status, availability_status, estimated_arrival_date, actual_arrival_date, location, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (vin) DO NOTHING`,
        [v.id, v.vr.id, v.cl.id, v.vin, v.eng, v.year, v.src, v.avail, v.eta, v.ata, v.loc, v.note]
      );
      await client.query(
        `INSERT INTO public.vehicle_status_history (id, vehicle_id, old_status, new_status, changed_by, reason, changed_at)
         VALUES ($1,$2,$3,$4,$5,$6,now())
         ON CONFLICT (id) DO NOTHING`,
        [U(11, Number(v.vin.slice(-4))), v.id, null, v.avail, adminId, 'Khởi tạo trạng thái kho Phú Mỹ Ford']
      );
    }

    // 4. Vehicle Batches (incoming pipeline)
    const batches = [
      { id: U(12, 1), vr: vRanger, cl: cYlw, qty: 4, src: 'IN_TRANSIT', eta: '2026-12-10', note: 'Lô Ranger Wildtrak T12/2026 từ nhà máy Hải Dương' },
      { id: U(12, 2), vr: vEverest, cl: cBlk, qty: 3, src: 'FACTORY', eta: '2026-12-18', note: 'Lô Everest Titanium+ nhập khẩu Thái Lan' },
      { id: U(12, 3), vr: vTerritory, cl: cWht, qty: 5, src: 'IN_TRANSIT', eta: '2026-12-06', note: 'Lô Territory Titanium X bổ sung cuối năm' },
    ];
    for (const b of batches) {
      await client.query(
        `INSERT INTO public.vehicle_batches (id, variant_id, color_id, quantity_remaining, source_status, estimated_arrival_date, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [b.id, b.vr.id, b.cl.id, b.qty, b.src, b.eta, b.note]
      );
    }

    // 5. Customers (8 realistic records)
    const customers = [
      { id: U(2, 1), type: 'individual', name: 'Nguyễn Minh Tuấn', phone: '0903812456', email: 'minhtuan.nguyen@gmail.com', addr: '142 Nguyễn Lương Bằng, P. Tân Phú, Q.7, TP.HCM', cccd: '079088014523', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 2), type: 'individual', name: 'Trần Thị Thu Hà', phone: '0918445902', email: 'thuha.tran@outlook.com', addr: '88 Huỳnh Tấn Phát, Q.7, TP.HCM', cccd: '079192008341', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 3), type: 'company', name: 'Công ty TNHH Vận Tải Hoàng Gia', phone: '02837758899', email: 'ketoan@vantaihoanggia.vn', addr: 'Lô K4 KCN Hiệp Phước, Nhà Bè, TP.HCM', cccd: null, tax: '0314567891', rep: 'Phạm Quốc Bảo', repTitle: 'Giám đốc', owner: saleId },
      { id: U(2, 4), type: 'individual', name: 'Lê Hoàng Nam', phone: '0987654321', email: 'hoangnam.le@gmail.com', addr: '45 Đường số 10, Khu dân cư Him Lam, Q.7, TP.HCM', cccd: '079090025614', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 5), type: 'company', name: 'Công ty CP Du Lịch & Lữ Hành Nam Bộ', phone: '02839102244', email: 'dieu.hanh@nambo.travel', addr: '215 Võ Văn Tần, Q.3, TP.HCM', cccd: null, tax: '0309876543', rep: 'Đặng Thị Ngọc Mai', repTitle: 'Phó Tổng Giám đốc', owner: saleNewId },
      { id: U(2, 6), type: 'individual', name: 'Võ Thành Đạt', phone: '0932118877', email: 'dat.vo@icloud.com', addr: '19 Mai Chí Thọ, TP. Thủ Đức, TP.HCM', cccd: '079095004129', tax: null, rep: null, repTitle: null, owner: saleId },
      { id: U(2, 7), type: 'company', name: 'Công ty TNHH Xây Dựng An Thịnh Phát', phone: '02838629911', email: 'info@anthinhphat.vn', addr: '62 Nguyễn Văn Linh, Bình Chánh, TP.HCM', cccd: null, tax: '0316677882', rep: 'Huỳnh Tấn Lực', repTitle: 'Tổng Giám đốc', owner: saleId },
      { id: U(2, 8), type: 'individual', name: 'Phạm Ngọc Ánh', phone: '0977203388', email: 'anh.pham92@gmail.com', addr: '310 Lê Văn Việt, TP. Thủ Đức, TP.HCM', cccd: '079194017732', tax: null, rep: null, repTitle: null, owner: saleNewId },
    ];

    for (const c of customers) {
      await client.query(
        `INSERT INTO public.customers (id, customer_type, legal_name, phone, email, address, identity_number, tax_code, representative_name, representative_title, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO NOTHING`,
        [c.id, c.type, c.name, c.phone, c.email, c.addr, c.cccd, c.tax, c.rep, c.repTitle, c.owner]
      );
    }

    // 6. Deals (6 records)
    const deals = [
      { id: U(3, 1), custId: U(2, 1), phone: '0903812456', sale: saleId, status: 'won', vr: vRanger.id, reason: 'Đã chốt hợp đồng giữ VIN Ranger Wildtrak', owner: saleId },
      { id: U(3, 2), custId: U(2, 2), phone: '0918445902', sale: saleId, status: 'active', vr: vTerritory.id, reason: null, owner: saleId },
      { id: U(3, 3), custId: U(2, 3), phone: '02837758899', sale: saleId, status: 'won', vr: vEverest.id, reason: 'Khách doanh nghiệp ký hợp đồng mua lô', owner: saleId },
      { id: U(3, 4), custId: U(2, 4), phone: '0987654321', sale: saleId, status: 'active', vr: vExplorer.id, reason: null, owner: saleId },
      { id: U(3, 5), custId: U(2, 5), phone: '02839102244', sale: saleNewId, status: 'won', vr: vTransit.id, reason: 'Đã giao xe Transit Trend 16 chỗ', owner: saleNewId },
      { id: U(3, 6), custId: U(2, 6), phone: '0932118877', sale: saleId, status: 'lost', vr: vRanger.id, reason: 'Khách tạm hoãn kế hoạch mua xe sang quý sau', owner: saleId },
    ];
    for (const d of deals) {
      await client.query(
        `INSERT INTO public.deals (id, customer_id, contact_phone, assigned_sale_id, status, interested_variant_id, closed_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO NOTHING`,
        [d.id, d.custId, d.phone, d.sale, d.status, d.vr, d.reason, d.owner]
      );
      await client.query(
        `INSERT INTO public.deal_histories (id, deal_id, action, old_value, new_value, reason, actor_id, occurred_at)
         VALUES ($1,$2,'status_change',NULL,$3::jsonb,$4,$5,now() - interval '2 days')
         ON CONFLICT (id) DO NOTHING`,
        [U(31, Number(d.id.slice(-4))), d.id, JSON.stringify({ status: d.status }), d.reason || 'Tạo hồ sơ cơ hội khách hàng mới', d.owner]
      );
    }

    // 7. Sales Orders (8 records) + Order Items
    const orders = [
      { id: U(4, 1), code: 'ORD-202611-0001', custId: U(2, 1), dealId: U(3, 1), sale: saleId, buy: 'cash', vr: vRanger, cl: cWht, price: '965000000.00', status: 'deposited', eta: '2026-12-03', note: 'Khách thanh toán tiền mặt 100% khi giao xe' },
      { id: U(4, 2), code: 'ORD-202611-0002', custId: U(2, 3), dealId: U(3, 3), sale: saleId, buy: 'bank_loan', vr: vEverest, cl: cWht, price: '1458000000.00', status: 'allocated', eta: '2026-12-01', note: 'Vay VPBank 70%, đang làm thủ tục trước bạ' },
      { id: U(4, 3), code: 'ORD-202611-0003', custId: U(2, 4), dealId: U(3, 4), sale: saleId, buy: 'bank_loan', vr: vExplorer, cl: cBlk, price: '1999000000.00', status: 'allocated', eta: '2026-12-05', note: 'Chờ xuất hóa đơn GTGT để giải ngân' },
      { id: U(4, 4), code: 'ORD-202611-0004', custId: U(2, 5), dealId: U(3, 5), sale: saleNewId, buy: 'cash', vr: vTransit, cl: cWht, price: '889000000.00', status: 'delivered', eta: '2026-11-15', note: 'Đã giao xe và hoàn tất hồ sơ' },
      { id: U(4, 5), code: 'ORD-202611-0005', custId: U(2, 7), dealId: null, sale: saleId, buy: 'cash', vr: vEverest, cl: cSlv, price: '1458000000.00', status: 'delivered', eta: '2026-11-10', note: 'Hoàn tất bàn giao xe doanh nghiệp' },
      { id: U(4, 6), code: 'ORD-202611-0006', custId: U(2, 2), dealId: U(3, 2), sale: saleId, buy: 'bank_loan', vr: vTerritory, cl: cBlk, price: '889000000.00', status: 'pending_deposit', eta: '2026-12-10', note: 'Khách chuẩn bị chuyển khoản cọc 50 triệu' },
      { id: U(4, 7), code: 'ORD-202611-0007', custId: U(2, 8), dealId: null, sale: saleNewId, buy: 'bank_loan', vr: vTerritory, cl: cGry, price: '889000000.00', status: 'deposited', eta: '2026-12-14', note: 'Đã duyệt vay TPBank, chờ xe về kho' },
      { id: U(4, 8), code: 'ORD-202611-0008', custId: U(2, 6), dealId: U(3, 6), sale: saleId, buy: 'cash', vr: vRanger, cl: cYlw, price: '965000000.00', status: 'cancelled', eta: '2026-11-20', note: 'Khách thay đổi kế hoạch đầu tư' },
    ];

    for (const o of orders) {
      await client.query(
        `INSERT INTO public.sales_orders (id, order_code, customer_id, deal_id, sale_id, purchase_type, variant_id, color_id, sale_price, status, estimated_delivery_date, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (order_code) DO NOTHING`,
        [o.id, o.code, o.custId, o.dealId, o.sale, o.buy, o.vr.id, o.cl.id, o.price, o.status, o.eta, o.note]
      );
      await client.query(
        `INSERT INTO public.order_items (id, order_id, item_type, description, quantity, unit_price, amount, note)
         VALUES ($1,$2,'vehicle',$3,1,$4,$4,'Giá xe niêm yết theo hợp đồng')
         ON CONFLICT (id) DO NOTHING`,
        [U(41, Number(o.id.slice(-4))), o.id, o.vr.name, o.price]
      );
    }

    // 8. Allocation Requests & Vehicle Allocations (linked to held/allocated/delivered VINs)
    const allocReqs = [
      { id: U(5, 1), orderId: U(4, 1), reqBy: saleId, status: 'pending', revBy: null, reason: 'Giữ xe Ranger Wildtrak Trắng Tuyết cho khách Minh Tuấn', vehicleId: U(1, 6), allocStatus: 'held' },
      { id: U(5, 2), orderId: U(4, 2), reqBy: saleId, status: 'approved', revBy: adminId, reason: 'Khóa VIN Everest Trắng cho Vận Tải Hoàng Gia', vehicleId: U(1, 8), allocStatus: 'allocated' },
      { id: U(5, 3), orderId: U(4, 3), reqBy: saleId, status: 'approved', revBy: adminId, reason: 'Khóa VIN Explorer Đen cho khách Hoàng Nam', vehicleId: U(1, 12), allocStatus: 'allocated' },
      { id: U(5, 4), orderId: U(4, 4), reqBy: saleNewId, status: 'approved', revBy: adminId, reason: 'Khóa VIN Transit đã bàn giao', vehicleId: U(1, 14), allocStatus: 'delivered' },
    ];
    for (let i = 0; i < allocReqs.length; i++) {
      const a = allocReqs[i];
      await client.query(
        `INSERT INTO public.allocation_requests (id, order_id, requested_by, status, requested_at, reviewed_by, reviewed_at, reason)
         VALUES ($1,$2,$3,$4,now() - interval '2 days',$5::uuid,CASE WHEN $5::uuid IS NULL THEN NULL ELSE now() - interval '1 day' END,$6)
         ON CONFLICT (id) DO NOTHING`,
        [a.id, a.orderId, a.reqBy, a.status, a.revBy, a.reason]
      );
      await client.query(
        `INSERT INTO public.vehicle_allocations (id, request_id, order_id, vehicle_id, status, allocated_by, allocated_at, released_at)
         VALUES ($1,$2,$3,$4,$5,$6,now() - interval '1 day',NULL)
         ON CONFLICT DO NOTHING`,
        [U(51, i + 1), a.id, a.orderId, a.vehicleId, a.allocStatus, a.revBy || a.reqBy]
      );
    }

    // 9. Payment Requests & Payment Confirmations
    const payments = [
      { id: U(6, 1), orderId: U(4, 1), type: 'deposit', amt: '50000000.00', date: '2026-11-26', method: 'bank_transfer', reqBy: saleId, status: 'pending', note: 'Cọc giữ VIN Ranger Wildtrak - MB Bank', decision: null, reason: null },
      { id: U(6, 2), orderId: U(4, 2), type: 'deposit', amt: '100000000.00', date: '2026-11-18', method: 'bank_transfer', reqBy: saleId, status: 'confirmed', note: 'Cọc Everest Titanium+ công ty Hoàng Gia', decision: 'confirmed', reason: 'Đã đối chiếu sao kê Techcombank' },
      { id: U(6, 3), orderId: U(4, 2), type: 'partial', amt: '337400000.00', date: '2026-11-24', method: 'bank_transfer', reqBy: saleId, status: 'confirmed', note: 'Đối ứng 30% giá trị xe', decision: 'confirmed', reason: 'Đã khớp UNC công ty Hoàng Gia' },
      { id: U(6, 4), orderId: U(4, 3), type: 'deposit', amt: '150000000.00', date: '2026-11-20', method: 'bank_transfer', reqBy: saleId, status: 'confirmed', note: 'Cọc giữ xe Explorer Limited', decision: 'confirmed', reason: 'Đã nhận đủ tiền cọc vào tài khoản đại lý' },
      { id: U(6, 5), orderId: U(4, 4), type: 'full', amt: '889000000.00', date: '2026-11-14', method: 'bank_transfer', reqBy: saleNewId, status: 'confirmed', note: 'Thanh toán đủ 100% trước giao xe Transit', decision: 'confirmed', reason: 'Đã xác nhận thu đủ công nợ' },
      { id: U(6, 6), orderId: U(4, 5), type: 'full', amt: '1458000000.00', date: '2026-11-08', method: 'bank_transfer', reqBy: saleId, status: 'confirmed', note: 'Thanh toán trọn gói Everest Titanium+', decision: 'confirmed', reason: 'Hoàn tất đối soát' },
      { id: U(6, 7), orderId: U(4, 7), type: 'deposit', amt: '50000000.00', date: '2026-11-25', method: 'bank_transfer', reqBy: saleNewId, status: 'pending', note: 'Cọc giữ Territory Titanium X - chờ kế toán duyệt', decision: null, reason: null },
      { id: U(6, 8), orderId: U(4, 6), type: 'deposit', amt: '30000000.00', date: '2026-11-23', method: 'bank_transfer', reqBy: saleId, status: 'rejected', note: 'Phiếu thu cọc Territory', decision: 'rejected', reason: 'Chưa thấy tiền vào tài khoản Vietcombank tại thời điểm kiểm tra' },
    ];
    for (let i = 0; i < payments.length; i++) {
      const p = payments[i];
      await client.query(
        `INSERT INTO public.payment_requests (id, order_id, payment_type, amount, payment_date, method, requested_by, status, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.orderId, p.type, p.amt, p.date, p.method, p.reqBy, p.status, p.note]
      );
      if (p.decision) {
        await client.query(
          `INSERT INTO public.payment_confirmations (id, payment_request_id, decision, confirmed_amount, actor_id, reason, evidence_note, decided_at)
           VALUES ($1,$2,$3,$4,$5,$6,'Xác nhận bởi kế toán Phú Mỹ Ford',now() - interval '1 day')
           ON CONFLICT (id) DO NOTHING`,
          [U(61, i + 1), p.id, p.decision, p.decision === 'confirmed' ? p.amt : '0.00', ketoanId, p.reason]
        );
      }
    }

    // 10. Bank Loans (4 records)
    const loans = [
      { id: U(7, 1), orderId: U(4, 2), bank: 'VPBank - Chi nhánh Quận 7', status: 'disbursed', noticeDate: '2026-11-22', amt: '1020600000.00', note: 'Đã có TBCT & giải ngân 70%' },
      { id: U(7, 2), orderId: U(4, 3), bank: 'Techcombank - AMC Sài Gòn', status: 'approved', noticeDate: '2026-11-25', amt: '1399300000.00', note: 'Đã cấp Thông báo cho vay (TBCT), chờ hóa đơn đi giải ngân' },
      { id: U(7, 3), orderId: U(4, 6), bank: 'VIB - Quận 1', status: 'pending', noticeDate: null, amt: '622300000.00', note: 'Đang thẩm định hồ sơ thu nhập khách hàng' },
      { id: U(7, 4), orderId: U(4, 7), bank: 'TPBank AutoLoan', status: 'approved', noticeDate: '2026-11-24', amt: '622300000.00', note: 'TBCT hợp lệ, chờ ghép VIN' },
    ];
    for (const l of loans) {
      await client.query(
        `INSERT INTO public.bank_loans (id, order_id, bank_name, status, approval_notice_date, expected_financed_amount, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT DO NOTHING`,
        [l.id, l.orderId, l.bank, l.status, l.noticeDate, l.amt, l.note]
      );
    }

    // 11. Invoice Requests (4 records)
    const invoices = [
      { id: U(8, 1), orderId: U(4, 2), reqBy: saleId, status: 'completed', procBy: ketoanId, note: 'Đã xuất HĐ GTGT bản điện tử gửi phòng Đăng ký' },
      { id: U(8, 2), orderId: U(4, 3), reqBy: saleId, status: 'pending', procBy: null, note: 'Đề nghị kế toán xuất hóa đơn để giải ngân Techcombank' },
      { id: U(8, 3), orderId: U(4, 4), reqBy: saleNewId, status: 'completed', procBy: ketoanId, note: 'Đã xuất hóa đơn giao xe Transit' },
      { id: U(8, 4), orderId: U(4, 1), reqBy: saleId, status: 'pending', procBy: null, note: 'Chờ duyệt cọc xong tiến hành xuất hóa đơn' },
    ];
    for (const inv of invoices) {
      await client.query(
        `INSERT INTO public.invoice_requests (id, order_id, requested_by, status, requested_at, processed_by, note)
         VALUES ($1,$2,$3,$4,now() - interval '1 day',$5,$6)
         ON CONFLICT (id) DO NOTHING`,
        [inv.id, inv.orderId, inv.reqBy, inv.status, inv.procBy, inv.note]
      );
    }

    // 12. Registration Cases (4 records, including 1 overdue SLA!) + Checklist Items
    const regCases = [
      { id: U(9, 1), orderId: U(4, 2), status: 'tax_paid', offsetDays: -3, plate: null, note: 'Đã đóng thuế trước bạ, hồ sơ quá hạn hẹn bấm biển 3 ngày - cần xử lý ưu tiên' },
      { id: U(9, 2), orderId: U(4, 3), status: 'pending', offsetDays: 5, plate: null, note: 'Chờ kế toán xuất hóa đơn VAT để nộp thuế trước bạ' },
      { id: U(9, 3), orderId: U(4, 4), status: 'completed', offsetDays: -5, plate: '51K-868.22', note: 'Đã có biển số, đăng kiểm và cavet gốc' },
      { id: U(9, 4), orderId: U(4, 5), status: 'plate_issued', offsetDays: 2, plate: '51H-539.79', note: 'Đã bấm biển số tại CSGT Q.7, chờ hẹn lấy đăng kiểm' },
    ];
    const regDocs = [
      { code: 'CMND_CCCD', stDone: 'approved', note: 'CCCD/GPKD bản sao công chứng' },
      { code: 'HOA_DON_VAT', stDone: 'approved', note: 'Hóa đơn GTGT mua bán xe' },
      { code: 'LE_PHI_TRUOC_BA', stDone: 'submitted', note: 'Biên lai nộp lệ phí trước bạ' },
      { code: 'BIEN_SO', stDone: 'pending', note: 'Giấy hẹn / Biển số kiểm soát' },
    ];
    for (let i = 0; i < regCases.length; i++) {
      const rc = regCases[i];
      await client.query(
        `INSERT INTO public.registration_cases (id, order_id, assigned_to, status, estimated_completion_date, license_plate, note)
         VALUES ($1,$2,$3,$4,(CURRENT_DATE + make_interval(days => $5::int))::date,$6,$7)
         ON CONFLICT DO NOTHING`,
        [rc.id, rc.orderId, dangkyId, rc.status, rc.offsetDays, rc.plate, rc.note]
      );
      for (let j = 0; j < regDocs.length; j++) {
        const doc = regDocs[j];
        const st = rc.status === 'completed' ? 'approved' : (j === 0 ? 'approved' : 'pending');
        await client.query(
          `INSERT INTO public.registration_checklist_items (id, case_id, document_type, status, reviewed_by, note)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO NOTHING`,
          [U(91, i * 10 + j + 1), rc.id, doc.code, st, st === 'approved' ? dangkyId : null, doc.note]
        );
      }
    }

    // 13. Handovers (4 records) + Checklist Items
    const handovers = [
      { id: U(10, 1), orderId: U(4, 4), vehId: U(1, 14), sale: saleNewId, status: 'completed', handAt: "now() - interval '10 days'", note: 'Bàn giao xe Transit Trend 16 chỗ thành công tại showroom' },
      { id: U(10, 2), orderId: U(4, 5), vehId: U(1, 9), sale: saleId, status: 'completed', handAt: "now() - interval '15 days'", note: 'Bàn giao xe Everest Titanium+ Bạc Tỏa Sáng cho Công ty An Thịnh Phát' },
      { id: U(10, 3), orderId: U(4, 2), vehId: U(1, 8), sale: saleId, status: 'ready', handAt: null, note: 'Xe đã vệ sinh khoang giao xe VIP, chờ bấm biển xong bàn giao' },
      { id: U(10, 4), orderId: U(4, 3), vehId: U(1, 12), sale: saleId, status: 'draft', handAt: null, note: 'Đang chuẩn bị bộ phụ kiện và quà tặng bàn giao' },
    ];
    const pdiItems = [
      { code: 'PDI_EXTERIOR', desc: 'Kiểm tra sơn, thân vỏ, kính & đèn chiếu sáng' },
      { code: 'PDI_INTERIOR', desc: 'Kiểm tra nội thất, điều hòa, màn hình SYNC 4A' },
      { code: 'DOC_HANDOVER', desc: 'Bàn giao 2 chìa khóa, sổ bảo hành & giấy tờ xe' },
    ];
    for (let i = 0; i < handovers.length; i++) {
      const h = handovers[i];
      await client.query(
        `INSERT INTO public.handovers (id, order_id, vehicle_id, sale_id, status, handover_at, note)
         VALUES ($1,$2,$3,$4,$5,${h.handAt ? h.handAt : 'NULL'},$6)
         ON CONFLICT DO NOTHING`,
        [h.id, h.orderId, h.vehId, h.sale, h.status, h.note]
      );
      for (let j = 0; j < pdiItems.length; j++) {
        const it = pdiItems[j];
        const passed = h.status === 'completed' || h.status === 'ready';
        await client.query(
          `INSERT INTO public.handover_checklist_items (id, handover_id, item_code, description, result, confirmed_by, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (id) DO NOTHING`,
          [U(101, i * 10 + j + 1), h.id, it.code, it.desc, passed ? 'passed' : 'pending', passed ? h.sale : null, passed ? 'Đạt chuẩn PDI Phú Mỹ Ford' : 'Chờ kiểm tra']
        );
      }
    }

    // 14. Approval Requests (4 records)
    const approvals = [
      { id: U(13, 1), type: 'discount', orderId: U(4, 1), dealId: U(3, 1), reqBy: saleId, status: 'pending', reason: 'Xin duyệt giảm giá tiền mặt 25.000.000 đ + tặng dán phim 3M cho khách Minh Tuấn', decBy: null, decReason: null },
      { id: U(13, 2), type: 'deposit_extension', orderId: U(4, 6), dealId: U(3, 2), reqBy: saleId, status: 'pending', reason: 'Khách công tác nước ngoài, xin gia hạn giữ cọc thêm 72 giờ', decBy: null, decReason: null },
      { id: U(13, 3), type: 'gift_package', orderId: U(4, 2), dealId: U(3, 3), reqBy: saleId, status: 'approved', decBy: quanlyId, reason: 'Tặng gói bảo hiểm thân vỏ 1 năm cho khách doanh nghiệp mua xe Everest', decReason: 'Đồng ý hỗ trợ gói phụ kiện theo chính sách khách hàng doanh nghiệp T11' },
      { id: U(13, 4), type: 'discount', orderId: U(4, 3), dealId: U(3, 4), reqBy: saleId, status: 'rejected', decBy: quanlyId, reason: 'Đề xuất chiết khấu vượt khung 60.000.000 đ cho xe Explorer Limited', decReason: 'Vượt mức biên độ duyệt giá tháng 11, tối đa hỗ trợ 30.000.000 đ' },
    ];
    for (const ap of approvals) {
      await client.query(
        `INSERT INTO public.approval_requests (id, request_type, order_id, deal_id, requested_by, status, reason, decision_by, decision_reason, decided_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::uuid,$9,CASE WHEN $8::uuid IS NULL THEN NULL ELSE now() - interval '1 day' END)
         ON CONFLICT (id) DO NOTHING`,
        [ap.id, ap.type, ap.orderId, ap.dealId, ap.reqBy, ap.status, ap.reason, ap.decBy, ap.decReason]
      );
    }

    // 15. Ford Order Requests (3 records) + Items
    const fordOrders = [
      { id: U(14, 1), num: 'FORD-202611-0001', status: 'approved', date: '2026-11-10', note: 'Đợt nhập xe tháng 11 - ưu tiên Ranger & Everest', vr: vRanger, cl: cYlw, cName: 'Vàng Luxe', qty: 3 },
      { id: U(14, 2), num: 'FORD-202611-0002', status: 'submitted', date: '2026-11-22', note: 'Đề nghị bổ sung Territory giao đầu tháng 12', vr: vTerritory, cl: cWht, cName: 'Trắng Tuyết', qty: 4 },
      { id: U(14, 3), num: 'FORD-202611-0003', status: 'draft', date: '2026-11-27', note: 'Dự thảo đặt thêm Transit Trend cho hợp đồng du lịch', vr: vTransit, cl: cSlv, cName: 'Bạc Tỏa Sáng', qty: 2 },
    ];
    for (let i = 0; i < fordOrders.length; i++) {
      const f = fordOrders[i];
      const ws = Number(f.vr.ws_price || 900000000);
      const total = (ws * f.qty).toFixed(2);
      await client.query(
        `INSERT INTO public.ford_order_requests (id, request_number, ship_to, document_send_to, offset_amount, deduct_amount, actual_paid, bank_details, request_date, status, created_by, note)
         VALUES ($1,$2,'Phú Mỹ Ford - Q.7, TP.HCM','Phòng Kế Toán Phú Mỹ Ford',0,0,$3,'{"bank":"Techcombank","account":"19036888999"}',$4,$5,$6,$7)
         ON CONFLICT (request_number) DO NOTHING`,
        [f.id, f.num, total, f.date, f.status, adminId, f.note]
      );
      await client.query(
        `INSERT INTO public.ford_order_request_items (id, request_id, variant_id, color_id, model_code_snapshot, model_description_snapshot, color_code_snapshot, color_description_snapshot, quantity, ws_price, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO NOTHING`,
        [U(141, i + 1), f.id, f.vr.id, f.cl.id, f.vr.model_code, f.vr.name, f.cl.code, f.cName, f.qty, ws.toFixed(2), total]
      );
    }

    // 16. Notifications across roles (10 records)
    const notifs = [
      { id: U(15, 1), to: adminId, type: 'allocation.pending', key: 'alloc-1', title: 'Yêu cầu giữ xe mới cần duyệt', body: 'Nhân viên bán hàng đề nghị khóa VIN VNPMF2026SHOW0006 cho đơn ORD-202611-0001.', tType: 'order', tId: U(4, 1) },
      { id: U(15, 2), to: adminId, type: 'ford_order.submitted', key: 'ford-2', title: 'Phiếu đặt xe Ford đã trình duyệt', body: 'Phiếu FORD-202611-0002 (4 xe Territory) chờ xác nhận.', tType: 'ford_order', tId: U(14, 2) },
      { id: U(15, 3), to: ketoanId, type: 'payment.pending', key: 'pay-1', title: 'Phiếu thu cọc 50.000.000 đ chờ duyệt', body: 'Đơn ORD-202611-0001 (Nguyễn Minh Tuấn) chuyển khoản MB Bank.', tType: 'order', tId: U(4, 1) },
      { id: U(15, 4), to: ketoanId, type: 'invoice.pending', key: 'inv-2', title: 'Yêu cầu xuất hóa đơn GTGT', body: 'Đơn ORD-202611-0003 (Explorer Limited) cần xuất HĐ đi giải ngân.', tType: 'order', tId: U(4, 3) },
      { id: U(15, 5), to: quanlyId, type: 'approval.pending', key: 'app-1', title: 'Đề xuất giảm giá cần phê duyệt', body: 'ORD-202611-0001 xin hỗ trợ giảm giá tiền mặt 25 triệu.', tType: 'approval', tId: U(13, 1) },
      { id: U(15, 6), to: quanlyId, type: 'registration.overdue', key: 'reg-sla-1', title: 'Cảnh báo hồ sơ đăng ký quá hạn xử lý', body: 'Hồ sơ đơn ORD-202611-0002 (Everest Titanium+) trễ 3 ngày so với dự kiến.', tType: 'registration', tId: U(9, 1) },
      { id: U(15, 7), to: dangkyId, type: 'registration.overdue', key: 'reg-sla-2', title: 'Hồ sơ ORD-202611-0002 quá hạn bấm biển', body: 'Vui lòng ưu tiên hoàn tất bấm biển số cho Công ty Hoàng Gia.', tType: 'registration', tId: U(9, 1) },
      { id: U(15, 8), to: dangkyId, type: 'registration.assigned', key: 'reg-new-2', title: 'Hồ sơ đăng ký mới được phân công', body: 'Đơn ORD-202611-0003 (Explorer Limited) đã chuyển sang danh sách chờ.', tType: 'registration', tId: U(9, 2) },
      { id: U(15, 9), to: saleId, type: 'approval.approved', key: 'app-ok-3', title: 'Giám đốc đã duyệt gói bảo hiểm tặng kèm', body: 'Yêu cầu hỗ trợ đơn ORD-202611-0002 đã được phê duyệt.', tType: 'order', tId: U(4, 2) },
      { id: U(15, 10), to: saleId, type: 'payment.rejected', key: 'pay-rej-8', title: 'Phiếu thu cọc Territory chưa khớp sao kê', body: 'Kế toán từ chối phiếu thu 30 triệu của đơn ORD-202611-0006.', tType: 'order', tId: U(4, 6) },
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

    // Summary counts
    const tables = [
      'vehicle_models', 'vehicle_variants', 'vehicles', 'vehicle_batches',
      'customers', 'deals', 'sales_orders', 'allocation_requests',
      'vehicle_allocations', 'payment_requests', 'bank_loans',
      'invoice_requests', 'registration_cases', 'handovers',
      'approval_requests', 'ford_order_requests', 'notifications',
    ];
    for (const t of tables) {
      const r = await client.query(`SELECT count(*)::int AS c FROM public.${t}`);
      console.log(`${t}: ${r.rows[0].c}`);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
