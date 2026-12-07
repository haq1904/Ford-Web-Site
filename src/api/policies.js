const { ApiError, invalid } = require('../shared/errors');
const { checkHandoverConditions } = require('../modules/handovers/readiness');
const { createRegistrationWorkflowPolicy } = require('../modules/registration/workflow-policy');
const financeWorkflow = require('../modules/finance/workflow-policy');
const { STOCK_SOURCE, saleAvailableSql } = require('../modules/vehicles/stock-rules');

const ROLE_ALIASES = {
  admin: 'admin',
  sale: 'sale',
  accountant: 'accountant',
  ketoan: 'accountant',
  manager: 'manager',
  quanly: 'manager',
  registration: 'registration',
  dangky: 'registration',
};

const CUSTOMER_SENSITIVE_FIELDS = [
  'phone',
  'email',
  'address',
  'identityNumber',
  'taxCode',
  'representativeName',
  'representativeTitle',
];

const CUSTOMER_CARE_FIELDS = ['careStatus', 'careStatusNote'];
const CUSTOMER_WRITE_FIELDS = ['customerType', 'legalName', ...CUSTOMER_SENSITIVE_FIELDS];

const ALL_TASK_KINDS = [
  'pending_allocations',
  'pending_payments',
  'pending_approvals',
  'assigned_registrations',
  'draft_handovers',
];

const forbidden = (message = 'Khong du quyen.') => new ApiError(403, 'FORBIDDEN', message);
const unconfigured = (message = 'Quy tac nghiep vu chua duoc phe duyet.') =>
  new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', message);

function normalizeRoles(rawRoles = []) {
  const set = new Set();
  for (const r of rawRoles) {
    const key = String(r || '').trim().toLowerCase();
    if (ROLE_ALIASES[key]) set.add(ROLE_ALIASES[key]);
  }
  return set;
}

function hasAnyRole(ctx, allowed) {
  return allowed.some(r => ctx.roleSet.has(r));
}

function createContextLoader(authStore) {
  const cache = new WeakMap();

  async function forActor(actor) {
    const userId = typeof actor === 'string' ? actor : actor?.id;
    if (!userId || typeof userId !== 'string') throw new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.');
    if (typeof actor === 'object' && actor?.must_change_password) {
      throw forbidden('Can doi mat khau truoc khi tiep tuc.');
    }
    const { roles, permissions } = await authStore.getRolesAndPermissions(userId);
    return {
      userId,
      roles,
      permissions,
      roleSet: normalizeRoles(roles),
      permSet: new Set(permissions),
    };
  }

  async function forRequest(req) {
    const user = req.auth?.user;
    if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.');
    if (user.must_change_password) throw forbidden('Can doi mat khau truoc khi tiep tuc.');
    let promise = cache.get(req);
    if (!promise) {
      promise = forActor(user);
      cache.set(req, promise);
    }
    return promise;
  }

  return { forActor, forRequest };
}

function createPolicies({ db, authStore, incomingSlots = null, overrides = {} }) {
  let activeIncomingSlots = overrides.incomingSlots || incomingSlots || null;
  const ctxLoader = createContextLoader(authStore);
  const registrationWorkflow = createRegistrationWorkflowPolicy();

  async function requireAnyRole(req, roles) {
    const ctx = await ctxLoader.forRequest(req);
    if (!hasAnyRole(ctx, roles)) throw forbidden();
    return ctx;
  }

  function orderVersionCheck(client, { order, header }) {
    if (!header) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can If-Match.');
    const expected = `"${order.id}:${order.version}"`;
    if (header !== expected && !header.startsWith(`"${order.id}:${order.version}:`)) {
      throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban don hang khong khop.');
    }
    return true;
  }

  async function canAccessOrder(tx, actorId, action, orderId) {
    const ctx = await ctxLoader.forActor(actorId);
    const client = tx || db;
    const { rows } = await client.query('SELECT id, sale_id FROM public.sales_orders WHERE id = $1', [orderId]);
    const order = rows[0];
    if (!order) return false;
    if (hasAnyRole(ctx, ['manager', 'accountant', 'admin'])) {
      if (action.endsWith('.create') || action === 'create') {
        return hasAnyRole(ctx, ['admin', 'accountant']) || (ctx.roleSet.has('sale') && order.sale_id === actorId);
      }
      return true;
    }
    if (ctx.roleSet.has('sale')) return order.sale_id === actorId;
    return false;
  }

  async function canAccessFile(tx, actorId, fileId, _orderId) {
    const ctx = await ctxLoader.forActor(actorId);
    const client = tx || db;
    const { rows } = await client.query('SELECT id, uploaded_by, access_scope FROM public.stored_files WHERE id = $1', [fileId]);
    const file = rows[0];
    if (!file) return false;
    if (file.uploaded_by === actorId) return true;
    return hasAnyRole(ctx, ['manager', 'accountant', 'admin', 'registration']);
  }

  return {
    _setIncomingSlots: svc => {
      activeIncomingSlots = svc;
    },
    ctxLoader,

    catalog: {
      authorizeRead: async (req, _res, next) => {
        try {
          await requireAnyRole(req, ['admin', 'sale', 'manager', 'registration', 'accountant']);
          next();
        } catch (err) { next(err); }
      },
      authorizeWrite: async (req, _res, next) => {
        try {
          await requireAnyRole(req, ['admin']);
          next();
        } catch (err) { next(err); }
      },
      canViewWholesale: async req => {
        const ctx = await ctxLoader.forRequest(req);
        return hasAnyRole(ctx, ['admin', 'manager', 'accountant']);
      },
      authorizeWholesaleWrite: overrides.authorizeWholesaleWrite || (async req => {
        const ctx = await ctxLoader.forRequest(req);
        return hasAnyRole(ctx, ['admin']);
      }),
    },

    vehicles: {
      canRead: async (actor, resource, row) => {
        const ctx = await ctxLoader.forActor(actor);
        if (hasAnyRole(ctx, ['admin', 'manager', 'accountant'])) return true;
        if (resource === 'vehicles' && row?.id && ctx.roleSet.has('sale')) {
          const { rowCount } = await db.query(
            `SELECT 1 FROM public.vehicles v WHERE v.id = $1 AND (
              ${saleAvailableSql('v', '$3')}
              OR EXISTS (SELECT 1 FROM public.vehicle_holds h WHERE h.vehicle_id = v.id
                AND h.ended_at IS NULL AND h.expires_at > clock_timestamp()
                AND (h.sale_id = $2 OR EXISTS (SELECT 1 FROM public.sales_orders o WHERE o.id = h.order_id AND o.sale_id = $2)))
              OR EXISTS (SELECT 1 FROM public.vehicle_allocations a JOIN public.sales_orders o ON o.id = a.order_id
                WHERE a.vehicle_id = v.id AND o.sale_id = $2)
            ) LIMIT 1`,
            [row.id, ctx.userId, STOCK_SOURCE.AVAILABLE]
          );
          if (rowCount > 0) return true;
        }
        if (resource === 'vehicles' && row?.id && ctx.roleSet.has('registration')) {
          const { rowCount } = await db.query(
            `SELECT 1 FROM public.vehicle_allocations va
             JOIN public.registration_cases rc ON rc.order_id = va.order_id
             WHERE va.vehicle_id = $1 AND va.released_at IS NULL
             LIMIT 1`,
            [row.id]
          );
          return rowCount > 0;
        }
        return false;
      },
      canListAll: async (actor, _resource) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager', 'accountant']);
      },
      listScope: async (actor, resource) => {
        const ctx = await ctxLoader.forActor(actor);
        if (hasAnyRole(ctx, ['admin', 'manager', 'accountant'])) return { kind: 'all' };
        if (resource === 'vehicles' && ctx.roleSet.has('sale') && ctx.roleSet.has('registration')) return { kind: 'saleAvailableOrAssignedRegistration', userId: ctx.userId };
        if (resource === 'vehicles' && ctx.roleSet.has('sale')) return { kind: 'saleAvailable' };
        if (resource === 'vehicles' && ctx.roleSet.has('registration')) {
          return { kind: 'assignedRegistration', userId: ctx.userId };
        }
        throw forbidden();
      },
      canCreate: async (actor, _resource, _input) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
      canUpdate: async (actor, _resource, _row, _input) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
      allowTransition: overrides.allowVehicleTransition || (async (actor, row, input) => {
        const ctx = await ctxLoader.forActor(actor);
        if (!hasAnyRole(ctx, ['admin'])) return false;
        // Allow manual vehicle creation only for confirmed, on-hand Sẵn/available vehicles.
        if (row === null && input) {
          return input.sourceStatus === STOCK_SOURCE.AVAILABLE && input.availabilityStatus === 'available';
        }
        return false;
      }),
      allowBatchQuantity: overrides.allowBatchQuantity || (async () => false),
      canReadHistory: async (actor, _row) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager']);
      },
      canViewStock: async (actor, _query) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'sale', 'manager', 'accountant', 'registration']);
      },
      canViewSalesVehicles: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'sale', 'manager']);
      },
      canExportStock: async (actor, _query) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
      canImport: async (actor, _input) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
    },

    customers: {
      resolvePolicy: async (req, action) => {
        const ctx = await ctxLoader.forRequest(req);
        if (hasAnyRole(ctx, ['manager', 'accountant', 'admin'])) {
          const isAdminWrite = hasAnyRole(ctx, ['admin']) && ['create', 'update'].includes(action);
          const isSale = ctx.roleSet.has('sale');
          const visibleFields = ctx.permSet.has('customers.view_sensitive')
            ? CUSTOMER_SENSITIVE_FIELDS
            : ['phone', 'email', 'address', 'representativeName', 'representativeTitle'];
          const writeFields = isAdminWrite
            ? (isSale ? [...CUSTOMER_WRITE_FIELDS, ...CUSTOMER_CARE_FIELDS] : CUSTOMER_WRITE_FIELDS)
            : [];
          return {
            scope: { kind: 'all' },
            visibleFields,
            writeFields,
            canWriteCareStatus: isSale && isAdminWrite,
            careStatusOwnerId: isSale ? ctx.userId : null,
          };
        }
        if (ctx.roleSet.has('sale')) {
          return {
            scope: { kind: 'createdBy', userId: ctx.userId },
            visibleFields: CUSTOMER_SENSITIVE_FIELDS,
            writeFields: [...CUSTOMER_WRITE_FIELDS, ...CUSTOMER_CARE_FIELDS],
            canWriteCareStatus: true,
            careStatusOwnerId: ctx.userId,
          };
        }
        if (ctx.roleSet.has('registration') && ['list', 'get', 'duplicate'].includes(action)) {
          return {
            scope: { kind: 'assignedRegistration', userId: ctx.userId },
            visibleFields: ['phone', 'address'],
            writeFields: [],
            canWriteCareStatus: false,
            careStatusOwnerId: null,
          };
        }
        throw forbidden();
      },
    },

    deals: {
      authorize: async (actorId, action) => {
        const ctx = await ctxLoader.forActor(actorId);
        if (hasAnyRole(ctx, ['manager', 'admin']) && action === 'read') return 'all';
        if (hasAnyRole(ctx, ['manager']) && action === 'transfer') return 'all';
        if (ctx.roleSet.has('sale') && ['read', 'create', 'update', 'close'].includes(action)) return 'own';
        return null;
      },
      verifyCustomer: async (tx, actorId, customerId) => {
        const ctx = await ctxLoader.forActor(actorId);
        const client = tx || db;
        const { rows } = await client.query('SELECT id, created_by FROM public.customers WHERE id = $1', [customerId]);
        if (!rows[0]) return false;
        if (hasAnyRole(ctx, ['manager', 'admin'])) return true;
        return ctx.roleSet.has('sale') && rows[0].created_by === actorId;
      },
      activeDealStatuses: overrides.activeDealStatuses,
      canClose: overrides.canClose || (async () => false),
      canTransfer: overrides.canTransfer,
    },

    orders: {
      resolvePolicy: async (req, action) => {
        const ctx = await ctxLoader.forRequest(req);
        if (action === 'transfer') {
          if (hasAnyRole(ctx, ['manager'])) {
            return { scope: { kind: 'all' }, canViewPrice: true, canEditPrice: false };
          }
          throw forbidden();
        }
        if (action === 'paymentSummary') {
          if (hasAnyRole(ctx, ['manager', 'accountant'])) {
            return { scope: { kind: 'all' }, canViewPrice: true, canEditPrice: false };
          }
          if (ctx.roleSet.has('sale')) {
            return { scope: { kind: 'sale', userId: ctx.userId }, canViewPrice: true, canEditPrice: false };
          }
          throw forbidden();
        }
        if (action === 'summary') {
          if (hasAnyRole(ctx, ['manager'])) {
            return {
              scope: { kind: 'all' },
              canViewPrice: true,
              canEditPrice: false,
              sections: { items: true, allocation: true, paymentSummary: true, loan: true, documents: true, registration: true, handover: true, workflow: true },
            };
          }
          if (hasAnyRole(ctx, ['accountant'])) {
            return {
              scope: { kind: 'all' },
              canViewPrice: true,
              canEditPrice: false,
              sections: { items: true, allocation: false, paymentSummary: true, loan: true, documents: true, registration: false, handover: false, workflow: true },
            };
          }
          if (hasAnyRole(ctx, ['admin'])) {
            return {
              scope: { kind: 'all' },
              canViewPrice: true,
              canEditPrice: false,
              sections: { items: true, allocation: true, paymentSummary: false, loan: false, documents: true, registration: true, handover: true, workflow: true },
            };
          }
          if (ctx.roleSet.has('sale')) {
            return {
              scope: { kind: 'sale', userId: ctx.userId },
              canViewPrice: true,
              canEditPrice: false,
              sections: { items: true, allocation: true, paymentSummary: true, loan: true, documents: true, registration: { saleId: ctx.userId }, handover: true, workflow: true },
            };
          }
          if (ctx.roleSet.has('registration')) {
            return {
              scope: { kind: 'registration' },
              canViewPrice: false,
              canEditPrice: false,
              sections: { items: false, allocation: true, paymentSummary: false, loan: false, documents: false, registration: true, handover: false, workflow: false },
            };
          }
          throw forbidden();
        }
        const saleWriteActions = ['create', 'update', 'addItem', 'updateItem', 'cancel'];
        if (ctx.roleSet.has('sale')) {
          return { scope: { kind: 'sale', userId: ctx.userId }, canViewPrice: true, canEditPrice: true };
        }
        if (hasAnyRole(ctx, ['manager', 'accountant', 'admin'])) {
          if (saleWriteActions.includes(action)) throw forbidden();
          return { scope: { kind: 'all' }, canViewPrice: true, canEditPrice: false };
        }
        if (ctx.roleSet.has('registration')) {
          if (saleWriteActions.includes(action)) throw forbidden();
          return { scope: { kind: 'registration' }, canViewPrice: false, canEditPrice: false };
        }
        throw forbidden();
      },
      assertDependencies: async (client, { actor, customerId, dealId, variantId, colorId, allowDiscontinued = false, isWaitingOrder = false }) => {
        const cust = await client.query('SELECT id, created_by FROM public.customers WHERE id = $1', [customerId]);
        if (!cust.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay khach hang.');
        const ctx = await ctxLoader.forActor(actor);
        if (ctx.roleSet.has('sale') && !hasAnyRole(ctx, ['manager', 'admin']) && cust.rows[0].created_by !== actor) {
          throw forbidden();
        }
        if (dealId) {
          const deal = await client.query('SELECT id, assigned_sale_id FROM public.deals WHERE id = $1', [dealId]);
          if (!deal.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay giao dich.');
        }
        const allowedStatuses = allowDiscontinued
          ? ['active', 'discontinued']
          : (isWaitingOrder ? ['active', 'procurement_only'] : ['active']);
        const pair = await client.query(
          `SELECT vc.catalog_status AS pair_status,
                  vv.catalog_status AS variant_status,
                  vm.catalog_status AS model_status
           FROM public.variant_colors vc
           JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
           JOIN public.vehicle_models vm ON vm.id = vv.model_id
           JOIN public.colors c ON c.id = vc.color_id
           WHERE vc.variant_id = $1 AND vc.color_id = $2
             AND vc.catalog_status = ANY($3::text[])
             AND vv.catalog_status = ANY($3::text[])
             AND vm.catalog_status = ANY($3::text[])
             AND c.is_active`,
          [variantId, colorId, allowedStatuses]
        );
        if (!pair.rowCount) {
          throw new ApiError(
            422,
            'VALIDATION_ERROR',
            allowDiscontinued ? 'Cau hinh xe khong hop le hoac chi danh cho dat nha may.' : 'Cau hinh xe da ngung nhap hoac khong con hoat dong.'
          );
        }
        const pairRow = pair.rows[0] || {};
        const isProcurementOnly = [pairRow.pair_status, pairRow.variant_status, pairRow.model_status].includes('procurement_only');
        const slotService = activeIncomingSlots;
        const slotStatus = slotService
          ? await slotService.getSlotStatusForConfig(client, variantId, colorId)
          : null;
        if (isProcurementOnly && (!isWaitingOrder || !slotStatus?.hasIncomingSlot)) {
          throw new ApiError(
            422,
            'VALIDATION_ERROR',
            'Mau xe cho nhap nha may hien khong con suat dang ve tren don dat cua Admin.'
          );
        }
        if (isWaitingOrder && slotStatus && !slotStatus.hasSupply) {
          throw new ApiError(
            409,
            'INCOMING_SLOTS_EXHAUSTED',
            'Mau xe nay hien khong con xe san va khong con xe dang ve tren don dat cua Admin.'
          );
        }
        return {
          isProcurementOnly,
          hasIncomingSlot: Boolean(slotStatus?.hasIncomingSlot),
          allowProvisionalIncomingPrice: Boolean(isProcurementOnly && slotStatus?.hasIncomingSlot),
        };
      },
      assertOrderChange: async (client, context) => {
        const { order } = context;
        if (order.locked_at || order.deleted_at || order.cancelled_at || order.completed_at ||
            ['cancelled', 'closed', 'completed', 'delivered'].includes(order.status)) {
          throw new ApiError(409, 'ORDER_LOCKED', 'Don hang da ket thuc hoac bi khoa.');
        }
        // Order is locked by the caller. Approval writers must acquire the same
        // order lock before changing steps, otherwise this guard alone cannot
        // resolve a concurrent edit/approval race.
        const approved = await client.query(
          "SELECT 1 FROM public.order_approval_steps WHERE order_id = $1 AND status = 'approved' LIMIT 1",
          [order.id]
        );
        if (approved.rowCount) throw new ApiError(409, 'ORDER_LOCKED', 'Don da duoc duyet, can yeu cau xoa don.');
        if (overrides.assertOrderChange) return overrides.assertOrderChange(client, context);
        return true;
      },
    },

    allocations: {
      resolvePolicy: async (req, action) => {
        const ctx = await ctxLoader.forRequest(req);
        if (hasAnyRole(ctx, ['admin'])) return { scope: { kind: 'all' } };
        if (hasAnyRole(ctx, ['manager']) && ['list', 'get', 'listAllocations'].includes(action)) {
          return { scope: { kind: 'all' } };
        }
        if (ctx.roleSet.has('sale') && ['list', 'get', 'listAllocations', 'create', 'cancel'].includes(action)) {
          return { scope: { kind: 'sale', userId: ctx.userId } };
        }
        throw forbidden();
      },
      assertOrderEligible: async (client, { order, action }) => {
        if (['cancelled', 'closed', 'completed', 'delivered'].includes(order.status)) {
          throw new ApiError(409, 'INVALID_TRANSITION', 'Don hang khong hop le de phan bo.');
        }
        if (action === 'approve') {
          // The allocation service locks the order before this check. Until
          // adjustments are reconciled, never count an altered deposit as safe.
          const { rows } = await client.query(`SELECT
            COALESCE(SUM(c.amount), 0) >= 50000000 AS sufficient,
            COALESCE(BOOL_OR(c.confirmations <> 1 OR c.amount IS NULL OR c.amount <= 0 OR c.amount <> pr.amount), false) AS ambiguous,
            EXISTS (SELECT 1 FROM public.payment_adjustments pa
              JOIN public.payment_requests p ON p.id = pa.payment_request_id
              WHERE p.order_id = $1 AND p.payment_type = 'deposit'
                AND pa.status IS DISTINCT FROM 'rejected') AS has_adjustments
            FROM public.payment_requests pr
            LEFT JOIN LATERAL (SELECT COUNT(*) AS confirmations, MIN(pc.confirmed_amount) AS amount
              FROM public.payment_confirmations pc
              WHERE pc.payment_request_id = pr.id AND pc.decision = 'confirmed') c ON true
            WHERE pr.order_id = $1 AND pr.payment_type = 'deposit' AND pr.status = 'confirmed'`, [order.id]);
          if (!rows[0] || rows[0].has_adjustments || rows[0].ambiguous) throw unconfigured('Can doi soat tien coc truoc khi phan bo.');
          const active = await client.query('SELECT 1 FROM public.vehicle_allocations WHERE order_id = $1 AND released_at IS NULL LIMIT 1', [order.id]);
          if (active.rowCount) throw new ApiError(409, 'CONFLICT', 'Don da co xe phan bo.');
          if (rows[0].sufficient !== true) throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Can xac nhan du 50 trieu tien coc truoc khi phan bo xe.');
        }
        return true;
      },
      assertOrderVersion: orderVersionCheck,
      assertVehicleAvailable: async (client, { vehicle }) => {
        if (vehicle.availability_status !== 'available') {
          throw new ApiError(409, 'INVALID_TRANSITION', 'Xe khong o trang thai san sang.');
        }
        const active = await client.query(
          'SELECT 1 FROM public.vehicle_allocations WHERE vehicle_id = $1 AND released_at IS NULL LIMIT 1',
          [vehicle.id]
        );
        if (active.rowCount) throw new ApiError(409, 'VIN_ALREADY_ALLOCATED', 'Xe da duoc phan bo.');
        // The caller holds the vehicle row lock. Until the new claim workflow
        // can expire holds transactionally, even an overdue open hold blocks
        // this legacy path rather than being silently discarded.
        const claims = await client.query(
          `SELECT 1 FROM public.vehicle_holds WHERE vehicle_id = $1 AND ended_at IS NULL
           UNION ALL
           SELECT 1 FROM public.vehicle_proposals WHERE vehicle_id = $1 AND status IN ('pending', 'exception_pending')
           LIMIT 1`,
          [vehicle.id]
        );
        if (claims.rowCount) throw new ApiError(409, 'VEHICLE_CLAIMED', 'Xe dang duoc giu hoac de xuat.');
        return true;
      },
      markVehicleAllocated: async (client, { actor, vehicle }) => {
        const { rows } = await client.query(
          `UPDATE public.vehicles SET availability_status = 'held' WHERE id = $1 RETURNING *`,
          [vehicle.id]
        );
        await client.query(
          `INSERT INTO public.vehicle_status_history (vehicle_id, old_status, new_status, changed_by, reason, changed_at)
           VALUES ($1, $2, 'held', $3, 'Allocated to order', now())`,
          [vehicle.id, vehicle.availability_status, actor]
        );
        return rows[0];
      },
    },

    payments: {
      authorize: async (actorId, action) => {
        const ctx = await ctxLoader.forActor(actorId);
        if (ctx.roleSet.has('accountant') && ['read', 'confirm', 'reject', 'adjust.create', 'adjust.settle'].includes(action)) return 'all';
        if (ctx.roleSet.has('manager') && ['read', 'adjust.decide'].includes(action)) return 'all';
        if (ctx.roleSet.has('sale') && ['read', 'create', 'adjust.create'].includes(action)) return 'own';
        return null;
      },
      authorizeOrder: canAccessOrder,
      verifyFile: canAccessFile,
      canViewEvidence: async (actorId, row) => {
        const ctx = await ctxLoader.forActor(actorId);
        return hasAnyRole(ctx, ['accountant', 'manager']) || row?.requested_by === actorId;
      },
      applyDisbursement: overrides.applyDisbursement || financeWorkflow.applyDisbursement,
    },

    finance: {
      authorize: async (actorId, action) => {
        const ctx = await ctxLoader.forActor(actorId);
        if (ctx.roleSet.has('accountant')) return 'all';
        if (action === 'loan.reject') return null;
        if (ctx.roleSet.has('manager') && ['loan.read', 'invoice.read'].includes(action)) return 'all';
        if (ctx.roleSet.has('sale') && ['loan.read', 'loan.write', 'invoice.read', 'invoice.create'].includes(action)) return 'own';
        return null;
      },
      authorizeOrder: canAccessOrder,
      verifyFile: canAccessFile,
      canViewField: async (actorId, _field, _row) => {
        const ctx = await ctxLoader.forActor(actorId);
        return hasAnyRole(ctx, ['accountant', 'manager', 'sale']);
      },
      invoiceInitialStatus: overrides.invoiceInitialStatus || 'pending',
      invoiceTransition: overrides.invoiceTransition || financeWorkflow.invoiceTransition,
      loanTransition: overrides.loanTransition || financeWorkflow.loanTransition,
    },

    documents: {
      resolvePolicy: async (req, action) => {
        const ctx = await ctxLoader.forRequest(req);
        const readActions = ['listDocuments', 'getDocument', 'listVersions', 'getVersion', 'getDraft', 'preview'];
        if (hasAnyRole(ctx, ['manager', 'accountant', 'admin']) && readActions.includes(action)) {
          return { scope: { kind: 'all' } };
        }
        if (ctx.roleSet.has('sale')) return { scope: { kind: 'sale', userId: ctx.userId } };
        throw forbidden();
      },
      assertOrderVersion: orderVersionCheck,
      assertDocumentEditable: overrides.assertDocumentEditable || (async () => { throw unconfigured('Quy trinh chung tu chua duoc cau hinh.'); }),
      assertFileAccess: async (client, { actor, fileId }) => {
        const ok = await canAccessFile(client, actor, fileId);
        if (!ok) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay tep.');
      },
      buildSnapshot: overrides.buildDocumentSnapshot || (async () => { throw unconfigured('Mau chung tu chua duoc phe duyet.'); }),
      assertDraftClauses: overrides.assertDraftClauses || (async () => { throw unconfigured('Danh sach dieu khoan mau chua duoc phe duyet.'); }),
    },

    registration: {
      canRead: async (actor, row) => {
        const ctx = await ctxLoader.forActor(actor);
        if (ctx.roleSet.has('admin')) return false;
        if (ctx.roleSet.has('manager')) return true;
        if (ctx.roleSet.has('registration')) return true;
        if (ctx.roleSet.has('sale')) {
          const { rows } = await db.query('SELECT sale_id FROM public.sales_orders WHERE id = $1', [row.order_id]);
          return rows[0]?.sale_id === ctx.userId;
        }
        return false;
      },
      listScope: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        if (ctx.roleSet.has('admin')) throw forbidden();
        if (ctx.roleSet.has('manager')) return { kind: 'all' };
        if (ctx.roleSet.has('registration')) return { kind: 'all' };
        if (ctx.roleSet.has('sale')) return { kind: 'sale', userId: ctx.userId };
        throw forbidden();
      },
      canCreate: async (actor, order) => {
        const ctx = await ctxLoader.forActor(actor);
        return !ctx.roleSet.has('admin') && ctx.roleSet.has('sale') && order.sale_id === ctx.userId;
      },
      canListAssignees: async () => false,
      canAssign: async () => false,
      canUpdateResult: async (actor, row) => {
        const ctx = await ctxLoader.forActor(actor);
        return registrationWorkflow.canEditCase(row) && ctx.roleSet.has('registration') && !ctx.roleSet.has('admin');
      },
      canUpdate: async (actor, row, _action, input = {}) => {
        const ctx = await ctxLoader.forActor(actor);
        if (Object.hasOwn(input, 'licensePlate') || Object.hasOwn(input, 'resultFileId') || input.status === 'completed') {
          return registrationWorkflow.canEditCase(row) && ctx.roleSet.has('registration') && !ctx.roleSet.has('admin');
        }
        return registrationWorkflow.canEditCase(row) && ctx.roleSet.has('registration') && !ctx.roleSet.has('admin');
      },
      canCreateItem: async (actor, row) => {
        const ctx = await ctxLoader.forActor(actor);
        return registrationWorkflow.canEditCase(row) && ctx.roleSet.has('registration') && !ctx.roleSet.has('admin');
      },
      canUpdateItem: async (actor, row, item) => {
        const ctx = await ctxLoader.forActor(actor);
        return registrationWorkflow.canEditItem(row,item) && ctx.roleSet.has('registration') && !ctx.roleSet.has('admin');
      },
      canSubmitItem: async (actor, row, item) => {
        const ctx = await ctxLoader.forActor(actor);
        if (!registrationWorkflow.canEditItem(row,item) || !ctx.roleSet.has('sale')) return false;
        const { rows } = await db.query('SELECT sale_id FROM public.sales_orders WHERE id = $1', [row.order_id]);
        return rows[0]?.sale_id === ctx.userId;
      },
      canViewFileRef: async (actor, _row, fileId) => Boolean(fileId) && (await canAccessFile(null, actor.id, fileId)),
      canViewSensitiveField: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return !ctx.roleSet.has('admin') && hasAnyRole(ctx, ['manager', 'registration', 'sale']);
      },
      allowInitial: overrides.allowRegistrationInitial || registrationWorkflow.allowInitial,
      caseTransition: overrides.registrationCaseTransition || registrationWorkflow.caseTransition,
      itemTransition: overrides.registrationItemTransition || registrationWorkflow.itemTransition,
      verifyReplay: async () => true,
    },

    handovers: {
      resolvePolicy: async (req, action) => {
        const ctx = await ctxLoader.forRequest(req);
        if (hasAnyRole(ctx, ['manager', 'admin']) && ['get', 'checklist', 'getItem', 'readiness'].includes(action)) {
          return { scope: { kind: 'all' } };
        }
        if (ctx.roleSet.has('sale')) return { scope: { kind: 'sale', userId: ctx.userId } };
        throw forbidden();
      },
      assertOrderVersion: orderVersionCheck,
      assertHandoverEditable: overrides.assertHandoverEditable || (async (client, { order, handover, action }) => {
        if (order.locked_at || order.completed_at || order.cancelled_at || order.deleted_at || ['cancelled', 'closed', 'completed', 'delivered'].includes(order.status) || ['delivered', 'completed'].includes(handover?.status)) {
          throw new ApiError(409, 'ORDER_LOCKED', 'Don hang da ket thuc hoac bi khoa.');
        }
        if (action === 'create') {
          const { rows } = await client.query(
            'SELECT * FROM public.order_approval_steps WHERE order_id=$1 ORDER BY step_no',
            [order.id]
          );
          if (rows.length !== 3 || !rows.every(s => s.status === 'approved')) {
            throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Don hang can duoc duyet du 3 buoc truoc khi tao ho so ban giao.');
          }
          return true;
        }
        if (['update', 'inspection', 'complete'].includes(action)) return true;
        throw unconfigured('Quy trinh ban giao chua duoc phe duyet.');
      }),
      assertChecklistUpdate: overrides.assertChecklistUpdate || (async () => { throw unconfigured('Danh muc checklist ban giao chua duoc phe duyet.'); }),
      checkConditions: overrides.checkHandoverConditions || checkHandoverConditions,
    },

    approvals: {
      authorize: async (actorId, action) => {
        const ctx = await ctxLoader.forActor(actorId);
        if (ctx.roleSet.has('manager') && ['read', 'approve', 'reject'].includes(action)) return 'all';
        if (hasAnyRole(ctx, ['sale', 'admin', 'accountant', 'registration']) && ['read', 'create'].includes(action)) return 'own';
        return null;
      },
      authorizeReferences: async (tx, actorId, action, row) => {
        const ctx = await ctxLoader.forActor(actorId);
        if (ctx.roleSet.has('manager')) return true;
        if (row.order_id) return canAccessOrder(tx, actorId, action, row.order_id);
        if (row.deal_id) {
          const client = tx || db;
          const { rows } = await client.query('SELECT assigned_sale_id FROM public.deals WHERE id = $1', [row.deal_id]);
          return Boolean(rows[0]) && (hasAnyRole(ctx, ['admin']) || rows[0].assigned_sale_id === actorId);
        }
        return false;
      },
      approveType: overrides.approveType,
      approveDecision: overrides.approveDecision,
      states: overrides.approvalStates || { pending: 'pending', approved: 'approved', rejected: 'rejected' },
    },

    audit: {
      scope: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        if (ctx.permSet.has('audit.read') || hasAnyRole(ctx, ['manager'])) return { kind: 'all' };
        throw forbidden();
      },
      canRead: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return ctx.permSet.has('audit.read') || hasAnyRole(ctx, ['manager']);
      },
      canViewReason: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return ctx.permSet.has('audit.read') || hasAnyRole(ctx, ['manager']);
      },
    },

    files: {
      authorizeUpload: async (req, _res, next) => {
        try {
          await requireAnyRole(req, ['admin', 'sale', 'accountant', 'manager', 'registration']);
          next();
        } catch (err) { next(err); }
      },
      policy: {
        canUpload: async (actor, accessScope) => {
          // Profile avatars have a dedicated self-service endpoint.  Never let
          // the generic file API create a guessed or unowned avatar object.
          if (accessScope === 'profile-avatar') return false;
          const ctx = await ctxLoader.forActor(actor);
          if (accessScope === 'vehicle-image') return hasAnyRole(ctx, ['admin']);
          return hasAnyRole(ctx, ['admin', 'sale', 'accountant', 'manager', 'registration']);
        },
        canRead: async (actor, row) => {
          // Only GET /profile/avatar may read this scope, after it verifies
          // the pointer belongs to the authenticated user.
          if (row.access_scope === 'profile-avatar') return false;
          const ctx = await ctxLoader.forActor(actor);
          if (row.access_scope === 'vehicle-image') return hasAnyRole(ctx, ['admin', 'sale', 'accountant', 'manager', 'registration']);
          if (['registration-result','registration-checklist'].includes(row.access_scope) && ctx.roleSet.has('admin')) return false;
          if (row.uploaded_by === ctx.userId) return true;
          if (['registration-result','registration-checklist'].includes(row.access_scope)) {
            if (ctx.roleSet.has('manager')) return true;
            const result = await db.query(`SELECT 1 FROM public.registration_cases r JOIN public.sales_orders o ON o.id=r.order_id
              WHERE (r.result_file_id=$1 OR EXISTS (SELECT 1 FROM public.registration_checklist_items i WHERE i.case_id=r.id AND i.file_id=$1))
                AND ($2::boolean OR ($4::boolean AND o.sale_id=$3)) LIMIT 1`,
              [row.id,ctx.roleSet.has('registration'),ctx.userId,ctx.roleSet.has('sale')]);
            return result.rowCount>0;
          }
          return hasAnyRole(ctx, ['manager', 'accountant', 'admin', 'registration']);
        },
      },
    },

    fordOrders: {
      canList: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager', 'accountant']);
      },
      canRead: async (actor, _row) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager', 'accountant']);
      },
      canCreate: async (actor, _input) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
      canUpdate: async (actor, row, _input) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']) && ['draft','rejected','legacy_review'].includes(row.status);
      },
      canExport: async (actor, _row) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
      canViewBankDetails: async (actor, _row) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager', 'accountant']);
      },
      canViewWsPrice: async (actor, _row) => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager', 'accountant']);
      },
      canViewIncomingSummary: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'manager']);
      },
      canCloseIncomingItem: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin']);
      },
      canViewSalesIncoming: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['admin', 'sale', 'manager']);
      },
      allowEditAfterExport: overrides.allowFordOrderEditAfterExport || (async () => false),
    },

    reporting: {
      dashboardCapabilities: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        if (hasAnyRole(ctx, ['manager'])) {
          return { stock: true, orders: 'all', pendingPayments: 'all', overdueRegistrations: 'all', taskKinds: ALL_TASK_KINDS };
        }
        if (hasAnyRole(ctx, ['admin'])) {
          return { stock: true, orders: 'all', pendingPayments: false, overdueRegistrations: false, taskKinds: ['pending_allocations'] };
        }
        if (ctx.roleSet.has('accountant')) {
          return { stock: false, orders: 'all', pendingPayments: 'all', overdueRegistrations: false, taskKinds: ['pending_payments'] };
        }
        if (ctx.roleSet.has('registration')) {
          return { stock: false, orders: false, pendingPayments: false, overdueRegistrations: 'all', taskKinds: ['assigned_registrations'] };
        }
        if (ctx.roleSet.has('sale')) {
          return { stock: true, orders: 'sale', pendingPayments: 'sale', overdueRegistrations: 'sale', taskKinds: ['draft_handovers'] };
        }
        throw forbidden();
      },
      searchScopes: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        if (hasAnyRole(ctx, ['manager', 'admin', 'accountant'])) {
          return { order: 'all', customer: 'all', vehicle: 'all', model: 'all' };
        }
        if (ctx.roleSet.has('registration')) {
          return { order: false, customer: false, vehicle: { kind: 'assignedRegistration', userId: ctx.userId }, model: 'all' };
        }
        if (ctx.roleSet.has('sale')) {
          return {
            order: 'sale',
            customer: { kind: 'createdBy', userId: ctx.userId },
            vehicle: { kind: 'saleAvailable', userId: ctx.userId },
            model: 'all',
          };
        }
        throw forbidden();
      },
      salesReportScope: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        if (hasAnyRole(ctx, ['manager', 'admin'])) return { kind: 'all' };
        if (ctx.roleSet.has('sale')) return { kind: 'sale', userId: ctx.userId };
        throw forbidden();
      },
      personalSalesStatsScope: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        // Do not reuse salesReportScope here. A manager who is also a Sale
        // retains the manager's dealer-wide report scope, but may only read
        // their own data through the personal Sales endpoint.
        if (ctx.roleSet.has('sale')) return { kind: 'sale', userId: ctx.userId };
        throw forbidden();
      },
      canViewOperationsReport: async actor => {
        const ctx = await ctxLoader.forActor(actor);
        return hasAnyRole(ctx, ['manager']);
      },
    },
  };
}

module.exports = { createPolicies, normalizeRoles };
