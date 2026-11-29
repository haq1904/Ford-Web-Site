require('dotenv').config();
const { Pool } = require('pg');
const { hashPassword } = require('../src/modules/auth/password');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function run() {
  console.log('--- 1. Bat dau chay migration auth_sessions ---');
  
  // 1. Column must_change_password on users
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'must_change_password'
      ) THEN
        ALTER TABLE public.users ADD COLUMN must_change_password boolean NOT NULL DEFAULT true;
      END IF;
    END $$;
  `);

  // 2. auth_sessions table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.auth_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES public.users(id),
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      CHECK (expires_at > created_at)
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON public.auth_sessions (user_id);
    ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;
  `);

  // 3. Trigger revoke_disabled_user_sessions
  await pool.query(`
    CREATE OR REPLACE FUNCTION public.revoke_disabled_user_sessions() RETURNS trigger
    LANGUAGE plpgsql SET search_path = '' AS $$
    BEGIN
      IF OLD.is_active AND NOT NEW.is_active THEN
        UPDATE public.auth_sessions SET revoked_at = now()
        WHERE user_id = NEW.id AND revoked_at IS NULL;
      END IF;
      RETURN NEW;
    END;
    $$;

    DROP TRIGGER IF EXISTS revoke_disabled_user_sessions ON public.users;
    CREATE TRIGGER revoke_disabled_user_sessions AFTER UPDATE OF is_active ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.revoke_disabled_user_sessions();
  `);

  // 4. auth_login_limits table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.auth_login_limits (
      key_hash text PRIMARY KEY,
      window_started_at timestamptz NOT NULL DEFAULT now(),
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)
    );
    ALTER TABLE public.auth_login_limits ENABLE ROW LEVEL SECURITY;
  `);
  console.log('✓ Migration thanh cong!');

  console.log('--- 2. Seed danh sach vai tro & quyen ---');
  const roles = [
    { code: 'admin', name: 'Quản trị nghiệp vụ', description: 'Quản lý xe, kho Stock, phân bổ VIN' },
    { code: 'sale', name: 'Nhân viên kinh doanh', description: 'Quản lý khách hàng, deal, đơn hàng' },
    { code: 'ketoan', name: 'Kế toán', description: 'Xác nhận thu tiền, công nợ, hóa đơn' },
    { code: 'quanly', name: 'Quản lý', description: 'Giám sát toàn bộ hệ thống và phê duyệt' },
    { code: 'dangky', name: 'Bộ phận Đăng ký', description: 'Tiếp nhận hồ sơ, làm thủ tục đăng ký xe' },
  ];

  for (const r of roles) {
    await pool.query(`
      INSERT INTO public.roles (code, name, description)
      VALUES ($1, $2, $3)
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description
    `, [r.code, r.name, r.description]);
  }

  const permissions = [
    { code: 'stock.view', name: 'Xem tồn kho Stock' },
    { code: 'stock.manage', name: 'Quản lý xe và tồn kho' },
    { code: 'deals.manage', name: 'Quản lý giao dịch và khách hàng' },
    { code: 'orders.create', name: 'Tạo đơn hàng' },
    { code: 'orders.view', name: 'Xem đơn hàng' },
    { code: 'payments.confirm', name: 'Xác nhận thanh toán' },
    { code: 'registrations.manage', name: 'Xử lý hồ sơ đăng ký xe' },
    { code: 'approvals.process', name: 'Phê duyệt yêu cầu' },
  ];

  for (const p of permissions) {
    await pool.query(`
      INSERT INTO public.permissions (code, name)
      VALUES ($1, $2)
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
    `, [p.code, p.name]);
  }

  // Map permissions to roles
  const rolePermMap = {
    admin: ['stock.view', 'stock.manage', 'orders.view'],
    sale: ['stock.view', 'deals.manage', 'orders.create', 'orders.view'],
    ketoan: ['orders.view', 'payments.confirm'],
    quanly: ['stock.view', 'orders.view', 'approvals.process'],
    dangky: ['orders.view', 'registrations.manage'],
  };

  for (const [rCode, pCodes] of Object.entries(rolePermMap)) {
    const roleRes = await pool.query('SELECT id FROM public.roles WHERE code = $1', [rCode]);
    const roleId = roleRes.rows[0]?.id;
    if (!roleId) continue;
    for (const pCode of pCodes) {
      const pRes = await pool.query('SELECT id FROM public.permissions WHERE code = $1', [pCode]);
      const pId = pRes.rows[0]?.id;
      if (pId) {
        await pool.query(`
          INSERT INTO public.role_permissions (role_id, permission_id)
          SELECT $1, $2
          WHERE NOT EXISTS (
            SELECT 1 FROM public.role_permissions WHERE role_id = $1 AND permission_id = $2
          )
        `, [roleId, pId]);
      }
    }
  }
  console.log('✓ Seed vai tro & quyen thanh cong!');

  console.log('--- 3. Seed tai khoan thu nghiem (Mat khau mac dinh: PhuMyFord@2026!) ---');
  const defaultHash = await hashPassword('PhuMyFord@2026!');
  const testUsers = [
    { username: 'admin', fullName: 'Quản Trị Viên', role: 'admin', mustChange: false, active: true },
    { username: 'sale', fullName: 'Nguyễn Văn Hùng', role: 'sale', mustChange: false, active: true },
    { username: 'ketoan', fullName: 'Trần Thị Kế Toán', role: 'ketoan', mustChange: false, active: true },
    { username: 'quanly', fullName: 'Lê Văn Quản Lý', role: 'quanly', mustChange: false, active: true },
    { username: 'dangky', fullName: 'Phạm Văn Đăng Ký', role: 'dangky', mustChange: false, active: true },
    { username: 'sale_new', fullName: 'Đặng Nhân Viên Mới', role: 'sale', mustChange: true, active: true },
    { username: 'user_locked', fullName: 'Tài Khoản Bị Khóa', role: 'sale', mustChange: false, active: false },
  ];

  for (const u of testUsers) {
    const userRes = await pool.query(`
      INSERT INTO public.users (username, password_hash, full_name, is_active, must_change_password)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (username) DO UPDATE SET 
        password_hash = EXCLUDED.password_hash,
        full_name = EXCLUDED.full_name,
        is_active = EXCLUDED.is_active,
        must_change_password = EXCLUDED.must_change_password
      RETURNING id
    `, [u.username, defaultHash, u.fullName, u.active, u.mustChange]);

    const userId = userRes.rows[0].id;
    const roleRes = await pool.query('SELECT id FROM public.roles WHERE code = $1', [u.role]);
    const roleId = roleRes.rows[0]?.id;
    if (roleId) {
      await pool.query(`
        INSERT INTO public.user_roles (user_id, role_id, assigned_at)
        SELECT $1, $2, now()
        WHERE NOT EXISTS (
          SELECT 1 FROM public.user_roles WHERE user_id = $1 AND role_id = $2
        )
      `, [userId, roleId]);
    }
  }
  console.log('✓ Seed tai khoan thanh cong!');

  await pool.end();
}

run().catch(err => {
  console.error('Loi:', err);
  pool.end();
  process.exit(1);
});
