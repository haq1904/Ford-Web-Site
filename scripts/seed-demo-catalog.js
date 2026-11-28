require('dotenv').config({ quiet: true });
const { Client } = require('pg');

const MODELS = [
  { code: 'RANGER', name: 'Ford Ranger' },
  { code: 'EVEREST', name: 'Ford Everest' },
  { code: 'TERRITORY', name: 'Ford Territory' },
  { code: 'EXPLORER', name: 'Ford Explorer' },
  { code: 'TRANSIT', name: 'Ford Transit' },
];

const VARIANTS = [
  { modelCode: 'RANGER', variantCode: 'RANGER-WT-4X4', name: 'Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT', description: 'Bán tải Ranger Wildtrak 4x4 AT', wsPrice: '925000000.00' },
  { modelCode: 'EVEREST', variantCode: 'EVEREST-TIT-4X4', name: 'Everest Titanium+ 2.0L Bi-Turbo 4x4 AT', description: 'SUV 7 chỗ Everest Titanium+ 4x4 AT', wsPrice: '1399000000.00' },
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

const DEMO_VEHICLES = [
  {
    variantCode: 'RANGER-WT-4X4',
    colorCode: 'YLW-LUXE',
    vin: 'VNPMF2026DEMO0001',
    engineNumber: 'ENG-RWT-260001',
    modelYear: 2026,
    sourceStatus: 'OK XE',
    availabilityStatus: 'available',
    location: 'Kho Phú Mỹ Quận 7',
    note: 'Xe demo sẵn sàng kiểm thử bán hàng',
  },
  {
    variantCode: 'EVEREST-TIT-4X4',
    colorCode: 'BLK-PANTHER',
    vin: 'VNPMF2026DEMO0002',
    engineNumber: 'ENG-EVT-260002',
    modelYear: 2026,
    sourceStatus: 'OK XE',
    availabilityStatus: 'available',
    location: 'Kho Phú Mỹ Quận 7',
    note: 'Xe demo sẵn sàng kiểm thử bán hàng',
  },
  {
    variantCode: 'TERRITORY-TIT-X',
    colorCode: 'WHT-SNOW',
    vin: 'VNPMF2026DEMO0003',
    engineNumber: 'ENG-TER-260003',
    modelYear: 2026,
    sourceStatus: 'OK2S',
    availabilityStatus: 'available',
    location: 'Kho Bình Chánh',
    note: 'Xe demo kiểm thử phân bổ VIN',
  },
  {
    variantCode: 'EXPLORER-LTD-4WD',
    colorCode: 'GRY-METEOR',
    vin: 'VNPMF2026DEMO0004',
    engineNumber: 'ENG-EXP-260004',
    modelYear: 2026,
    sourceStatus: 'OK',
    availabilityStatus: 'available',
    location: 'Kho Phú Mỹ Quận 7',
    note: 'Xe demo kiểm thử hồ sơ vay & hóa đơn',
  },
];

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

    const modelIds = new Map();
    for (const m of MODELS) {
      await client.query(
        `INSERT INTO public.vehicle_models (code, name, is_active) VALUES ($1, $2, true) ON CONFLICT (code) DO NOTHING`,
        [m.code, m.name]
      );
      const { rows } = await client.query('SELECT id FROM public.vehicle_models WHERE code = $1', [m.code]);
      modelIds.set(m.code, rows[0].id);
    }

    const variantIds = new Map();
    for (const v of VARIANTS) {
      const modelId = modelIds.get(v.modelCode);
      await client.query(
        `INSERT INTO public.vehicle_variants (model_id, model_code, name, description, ws_price, is_active)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (model_code) DO NOTHING`,
        [modelId, v.variantCode, v.name, v.description, v.wsPrice]
      );
      const { rows } = await client.query('SELECT id FROM public.vehicle_variants WHERE model_code = $1', [v.variantCode]);
      variantIds.set(v.variantCode, rows[0].id);
    }

    const colorIds = new Map();
    for (const c of COLORS) {
      await client.query(
        `INSERT INTO public.colors (code, name, is_active) VALUES ($1, $2, true) ON CONFLICT (code) DO NOTHING`,
        [c.code, c.name]
      );
      const { rows } = await client.query('SELECT id FROM public.colors WHERE code = $1', [c.code]);
      colorIds.set(c.code, rows[0].id);
    }

    for (const variantId of variantIds.values()) {
      for (const colorId of colorIds.values()) {
        await client.query(
          `INSERT INTO public.variant_colors (variant_id, color_id, is_active)
           VALUES ($1, $2, true)
           ON CONFLICT (variant_id, color_id) DO NOTHING`,
          [variantId, colorId]
        );
      }
    }

    for (const veh of DEMO_VEHICLES) {
      const variantId = variantIds.get(veh.variantCode);
      const colorId = colorIds.get(veh.colorCode);
      await client.query(
        `INSERT INTO public.vehicles (variant_id, color_id, vin, engine_number, model_year, source_status, availability_status, location, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (vin) DO NOTHING`,
        [variantId, colorId, veh.vin, veh.engineNumber, veh.modelYear, veh.sourceStatus, veh.availabilityStatus, veh.location, veh.note]
      );
    }

    await client.query('COMMIT');

    const counts = await client.query(
      `SELECT 'vehicle_models' AS tbl, count(*)::int AS n FROM public.vehicle_models
       UNION ALL SELECT 'vehicle_variants', count(*)::int FROM public.vehicle_variants
       UNION ALL SELECT 'colors', count(*)::int FROM public.colors
       UNION ALL SELECT 'variant_colors', count(*)::int FROM public.variant_colors
       UNION ALL SELECT 'vehicles', count(*)::int FROM public.vehicles`
    );
    console.log('Demo catalog seed completed:', JSON.stringify(counts.rows));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
