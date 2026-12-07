const express = require('express');
const { requirePermissions } = require('../middleware/authorization');
const { createAuthService } = require('../modules/auth/service');
const { createAuthMiddleware } = require('../modules/auth/router');

const { createAccountStore } = require('../modules/accounts/store');
const { createAccountService } = require('../modules/accounts/service');
const { createAccountCatalogStore } = require('../modules/accounts/catalog-store');
const { createAccountCatalogService } = require('../modules/accounts/catalog-service');
const { createAccountRouter } = require('../modules/accounts/router');

const { createProfileStore } = require('../modules/profile/store');
const { createProfileService } = require('../modules/profile/service');
const { createProfileRouter } = require('../modules/profile/router');

const { createCatalogStore } = require('../modules/vehicle-catalog/store');
const { createCatalogService } = require('../modules/vehicle-catalog/service');
const { createCatalogRouter } = require('../modules/vehicle-catalog/router');
const { createRetailPricingService, createRetailPricingRouter } = require('../modules/vehicle-catalog/retail-pricing');

const { createVehicleStore } = require('../modules/vehicles/store');
const { createVehicleService } = require('../modules/vehicles/service');
const { createVehiclesRouter } = require('../modules/vehicles/router');
const { createVehicleImportStore } = require('../modules/vehicles/import-store');
const { createVehicleImportService } = require('../modules/vehicles/import-service');
const { buildImportTemplateXlsx } = require('../modules/vehicles/import-xlsx');
const { createDealerOrderStore } = require('../modules/vehicles/dealer-order-store');
const { createDealerOrderService } = require('../modules/vehicles/dealer-order-service');
const { createDealerOrderRouter } = require('../modules/vehicles/dealer-order-router');

const { createCustomerStore } = require('../modules/customers/store');
const { createCustomerService } = require('../modules/customers/service');
const { createCustomerRouter } = require('../modules/customers/router');

const { createDealStore } = require('../modules/deals/store');
const { createDealService } = require('../modules/deals/service');
const { createDealRouter } = require('../modules/deals/router');

const { createOrderStore } = require('../modules/orders/store');
const { createOrderService } = require('../modules/orders/service');
const { createOrderRouter } = require('../modules/orders/router');
const { createHoldStore } = require('../modules/order-workflow/hold-store');
const { createHoldService } = require('../modules/order-workflow/hold-service');
const { createHoldRouter } = require('../modules/order-workflow/hold-router');
const { createOrderApprovalStore } = require('../modules/order-workflow/approval-store');
const { createOrderApprovalWorkflow } = require('../modules/order-workflow/approval-service');
const { createOrderApprovalRouter } = require('../modules/order-workflow/approval-router');
const { createOrderDeletionStore } = require('../modules/order-deletions/store');
const { createOrderDeletionService } = require('../modules/order-deletions/service');
const { createOrderDeletionRouter } = require('../modules/order-deletions/router');
const { createApprovalHooks } = require('../modules/order-workflow/approval-hooks');

const { createAllocationStore } = require('../modules/allocations/store');
const { createAllocationService } = require('../modules/allocations/service');
const { createAllocationRouter } = require('../modules/allocations/router');

const { createPaymentStore } = require('../modules/payments/store');
const { createPaymentService } = require('../modules/payments/service');
const { createPaymentRouter } = require('../modules/payments/router');
const { createRefundStore } = require('../modules/refunds/store');
const { createRefundService } = require('../modules/refunds/service');
const { createRefundRouter } = require('../modules/refunds/router');
const { createProposalStore } = require('../modules/vehicle-proposals/store');
const { createProposalService } = require('../modules/vehicle-proposals/service');
const { createProposalRouter } = require('../modules/vehicle-proposals/router');
const { ApiError } = require('../shared/errors');

const { createFinanceStore } = require('../modules/finance/store');
const { createFinanceService, createInitialLoanWriter } = require('../modules/finance/service');
const { createFinanceRouter } = require('../modules/finance/router');
const { beforeLoanRejected } = require('../modules/finance/workflow-policy');

const { createDocumentStore } = require('../modules/documents/store');
const { createDocumentService } = require('../modules/documents/service');
const { createDocumentRouter } = require('../modules/documents/router');
const { createDocumentWorkflowHooks, assertCurrentSignedContract } = require('../modules/documents/workflow-hooks');
const { DEFAULT_CONTRACT_TEMPLATE_REGISTRY } = require('../modules/contracts/templates');

const { createRegistrationStore } = require('../modules/registration/store');
const { createRegistrationWriter } = require('../modules/registration/writer');
const { createRegistrationService } = require('../modules/registration/service');
const { createRegistrationRouter } = require('../modules/registration/router');
const { createRegistrationFilePolicy } = require('../modules/registration/file-policy');

const { createHandoverStore } = require('../modules/handovers/store');
const { createHandoverService } = require('../modules/handovers/service');
const { createHandoverRouter } = require('../modules/handovers/router');

const { createApprovalStore } = require('../modules/approvals/store');
const { createApprovalService } = require('../modules/approvals/service');
const { createApprovalRouter } = require('../modules/approvals/router');

const { createNotificationsRouter } = require('../modules/notifications/router');
const { createNotificationStore } = require('../modules/notifications/store');
const { createNotificationStream } = require('../modules/notifications/stream');

const { createFileStore } = require('../modules/files/store');
const { createFileService } = require('../modules/files/service');
const { createFileRouter } = require('../modules/files/router');

const { createFordOrderStore } = require('../modules/ford-orders/store');
const { createFordOrderService } = require('../modules/ford-orders/service');
const { createFordOrderRouter } = require('../modules/ford-orders/router');
const { createIncomingSlotsService } = require('../modules/ford-orders/incoming-slots');
const { lockQueues } = require('../shared/vehicle-queue-lock');
const { createFordProcurementStore } = require('../modules/ford-procurement/store');
const { createFordProcurementService } = require('../modules/ford-procurement/service');
const { createFordProcurementRouter } = require('../modules/ford-procurement/router');

const { createReportingStore } = require('../modules/reporting/store');
const { createReportingService } = require('../modules/reporting/service');
const { createReportingRouter } = require('../modules/reporting/router');

const { createChatQuota } = require('../modules/chat/quota');
const { createPostgresChatQuota } = require('../modules/chat/quota-postgres');
const { createGeminiProvider } = require('../modules/chat/provider-gemini');
const { createChatTools } = require('../modules/chat/tools');
const { createChatService } = require('../modules/chat/service');
const { createChatRouter } = require('../modules/chat/router');

const { createPolicies } = require('./policies');
const { createSharedAdapters } = require('./adapters');

/**
 * Composition root for all 17 authenticated /api/v1 domain routers (plus /auth mounted in app.js).
 */
function createApiRouter({ db, authStore, config, overrides = {} }) {
  if (!db || typeof db.query !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('Database dependency is required for API router');
  }
  if (!authStore || typeof authStore.getSession !== 'function' || typeof authStore.getRolesAndPermissions !== 'function') {
    throw new TypeError('AuthStore dependency is required for API router');
  }

  const authService = createAuthService({ store: authStore, config });
  const { authenticate: rawAuthenticate, verifyCsrf } = createAuthMiddleware({ service: authService, config });

  const authenticate = (req, res, next) => {
    if (req.auth?.user) return next();
    return rawAuthenticate(req, res, next);
  };

  const policies = createPolicies({ db, authStore, overrides });
  const registrationFiles = createRegistrationFilePolicy({ db, canReadCase: policies.registration.canRead });
  policies.registration.canViewFileRef = registrationFiles.canViewFileRef;
  const notificationStream = overrides.disableRealtime
    ? null
    : (overrides.notificationStream || createNotificationStream({ store: createNotificationStore(db) }));
  const adapters = createSharedAdapters({
    db,
    config,
    auditPolicy: policies.audit,
    notificationStream,
    overrides,
  });
  const onInventoryChanged = (client, evt) => adapters.emitSync(client, evt);
  const incomingSlots = overrides.incomingSlots || createIncomingSlotsService({
    db,
    recordAudit: adapters.recordAudit,
    onInventoryChanged,
  });
  policies._setIncomingSlots(incomingSlots);
  let proposalServiceRef = null;
  const reconcileConfig = (client, { variantId, colorId, actor = null }) =>
    proposalServiceRef ? proposalServiceRef.reconcileForConfig(client, { variantId, colorId, actor }) : [];
  const reconcileOrderConfig = async (client, orderId, actor = null) => {
    if (!proposalServiceRef) return [];
    const row = (await client.query('SELECT variant_id,color_id FROM public.sales_orders WHERE id=$1', [orderId])).rows[0];
    if (!row) return [];
    return proposalServiceRef.reconcileForConfig(client, { variantId: row.variant_id, colorId: row.color_id, actor });
  };
  const holdService = createHoldService({
    db, store: createHoldStore(db), executeIdempotent: adapters.executeIdempotent,
    recordEvent: adapters.recordEvents,
    authorize: async actor => (await policies.ctxLoader.forActor(actor)).roleSet.has('sale'),
    onVehicleReleased: (client, ctx) => reconcileConfig(client, ctx),
  });
  const holdRouter = createHoldRouter({ service: holdService, authenticate, verifyCsrf });
  const approvalHooks = createApprovalHooks();
  const approvalWorkflow = createOrderApprovalWorkflow({
    store: createOrderApprovalStore(db), ...approvalHooks,
    beforeSubmit: async (client, context) => { await assertCurrentSignedContract(client, context.order); return approvalHooks.beforeSubmit(client, context); },
    beforeApprove: async (client, context) => { if (context.stepNo === 1) await assertCurrentSignedContract(client, context.order); return approvalHooks.beforeApprove(client, context); },
    onAfterSubmit: (client, { actor, order }) => reconcileConfig(client, { variantId: order.variant_id, colorId: order.color_id, actor }),
    onAfterDecision: async (client, { actor, order, stepNo, decision }) => {
      if (decision === 'reject' || stepNo === 1) {
        await reconcileConfig(client, { variantId: order.variant_id, colorId: order.color_id, actor });
        if (decision === 'reject') {
          await onInventoryChanged(client, { eventType: 'orders.rejected', resourceType: 'vehicle', resourceId: order.id, roles: ['sale', 'admin', 'manager'], actorId: actor });
        }
      }
    },
    executeIdempotent: adapters.executeIdempotent, recordEvent: adapters.recordEvents,
    assertOrderVersion: policies.handovers.assertOrderVersion,
    authorizeAction: async (actor, action, step) => {
      const roles = (await policies.ctxLoader.forActor(actor)).roleSet;
      return action === 'submit' ? roles.has('sale') : roles.has(({1:'accountant',2:'admin',3:'manager'})[step]);
    },
    authorizeOrder: async (_client, actor, action, order) => action !== 'submit' || order.sale_id === actor,
    authorizeRead: async (actor, order) => {
      const roles = (await policies.ctxLoader.forActor(actor)).roleSet;
      if (roles.has('accountant') || roles.has('admin') || roles.has('manager')) return true;
      if (roles.has('sale')) return Boolean(order && order.sale_id === actor);
      return false;
    },
    authorizeQueue: async (actor, stepNo) => {
      const roles = (await policies.ctxLoader.forActor(actor)).roleSet;
      if (stepNo === 1) return roles.has('accountant') || roles.has('manager');
      if (stepNo === 2) return roles.has('admin') || roles.has('manager');
      if (stepNo === 3) return roles.has('manager');
      return false;
    },
  });
  const orderApprovalRouter = createOrderApprovalRouter({ service: approvalWorkflow, authenticate, verifyCsrf });
  const deletionService = createOrderDeletionService({ store: createOrderDeletionStore(db),
    executeIdempotent: adapters.executeIdempotent, recordEvents: adapters.recordEvents,
    assertOrderVersion: policies.handovers.assertOrderVersion, releaseClaims: approvalHooks.beforeReject,
    onOrderDeleted: async (client, { actor, order }) => {
      await reconcileConfig(client, { variantId: order.variant_id, colorId: order.color_id, actor });
      await onInventoryChanged(client, { eventType: 'orders.deleted', resourceType: 'vehicle', resourceId: order.id, roles: ['sale', 'admin', 'manager'], actorId: actor });
    },
    authorize: async (actor, action, order) => {
      const roles = (await policies.ctxLoader.forActor(actor)).roleSet;
      if (action === 'listQueue') return roles.has('manager') ? 'all' : (roles.has('sale') ? 'own' : false);
      if (action === 'decide') return roles.has('manager');
      if (action === 'create') return roles.has('sale') && order?.sale_id === actor;
      return roles.has('manager') || (roles.has('sale') && order?.sale_id === actor);
    },
  });
  const deletionRouter = createOrderDeletionRouter({ service: deletionService, authenticate, verifyCsrf });
  const procurementService = createFordProcurementService({store:createFordProcurementStore(db), executeIdempotent:adapters.executeIdempotent, recordEvents:adapters.recordEvents,
    onRequestApproved: async (client, reqRow, actor) => {
      await onInventoryChanged(client, { eventType: 'ford_procurement.approved', resourceType: 'vehicle', resourceId: reqRow.id, roles: ['sale', 'admin', 'manager'], actorId: actor });
    },
    authorize:async (actor,action,row) => { const roles=(await policies.ctxLoader.forActor(actor)).roleSet; return action==='submit'?roles.has('admin'):action==='decide'?(roles.has('manager')||roles.has('accountant')):action==='decide_manager'?roles.has('manager'):action==='decide_accountant'?roles.has('accountant'):roles.has('admin')||roles.has('manager')||roles.has('accountant'); }});
  const procurementRouter = createFordProcurementRouter({service:procurementService,authenticate,verifyCsrf});
  const refundService = createRefundService({
    store: createRefundStore(db), executeIdempotent: adapters.executeIdempotent, recordEvents: adapters.recordEvents,
    authorize: async (actor, action, order) => {
      const ctx = await policies.ctxLoader.forActor(actor);
      if (action === 'listQueue') return (ctx.roleSet.has('manager') || ctx.roleSet.has('accountant')) ? 'all' : (ctx.roleSet.has('sale') ? 'own' : false);
      if (action === 'create') return ctx.roleSet.has('sale') && order?.sale_id === actor;
      if (action === 'decide') return ctx.roleSet.has('manager');
      if (action === 'complete') return ctx.roleSet.has('accountant');
      return ctx.roleSet.has('manager') || ctx.roleSet.has('accountant') || (ctx.roleSet.has('sale') && order?.sale_id === actor);
    },
    assertEligible: async (_tx, { order }) => {
      if (!order.cancelled_at && !order.deleted_at && order.status !== 'cancelled') throw new ApiError(422,'BUSINESS_RULE_UNMET','Don chua co su kien can hoan tien.');
    },
    verifyEvidence: async (tx, actor, fileId) => {
      const { rowCount } = await tx.query("SELECT 1 FROM public.stored_files WHERE id=$1 AND uploaded_by=$2 AND lower(mime_type) IN ('image/jpeg','image/png','application/pdf')", [fileId, actor]);
      return rowCount > 0;
    },
  });
  const refundRouter = createRefundRouter({ service: refundService, authenticate, verifyCsrf });
  const proposalService = createProposalService({ db, store: createProposalStore(db), executeIdempotent: adapters.executeIdempotent,
    recordEvents: adapters.recordEvents, authorize: async (actor, action) => {
      const roles = (await policies.ctxLoader.forActor(actor)).roleSet;
      if (action === 'decideException') return roles.has('manager');
      if (['queue','read'].includes(action)) return roles.has('admin') || roles.has('manager');
      return roles.has('admin');
    } });
  proposalServiceRef = proposalService;
  const proposalRouter = createProposalRouter({ service: proposalService, authenticate, verifyCsrf });

  // 1. Accounts (requires separate user.manage permission; path-guarded so authorize doesn't block sibling modules)
  const accountRouter = createAccountRouter({
    service: createAccountService({ store: createAccountStore(db) }),
    catalog: createAccountCatalogService(createAccountCatalogStore(db)),
    authenticate,
    authorize: requirePermissions(authStore, 'user.manage'),
    verifyCsrf,
  });

  // Self-service profile: never shares the account-administration router or
  // generic file permissions, even for privileged users.
  const profileRouter = createProfileRouter({
    service: createProfileService({
      store: createProfileStore(db),
      storage: overrides.storage || adapters.storage,
      bucket: config.profile.avatarBucket,
      maxAvatarBytes: config.profile.avatarMaxBytes,
      onCleanupFailure: overrides.onProfileAvatarCleanupFailure,
    }),
    authenticate,
    verifyCsrf,
    maxAvatarBytes: config.profile.avatarMaxBytes,
  });

  // 2. Vehicle Catalog
  const retailPricingRouter = createRetailPricingRouter({
    service: createRetailPricingService({ db, recordAudit: adapters.recordAudit, onInventoryChanged }),
    authenticate,
    authorizeAdmin: policies.catalog.authorizeWrite,
    verifyCsrf,
  });
  const catalogRouter = createCatalogRouter({
    service: createCatalogService({ store: createCatalogStore(db, adapters.recordAudit, onInventoryChanged) }),
    authenticate,
    authorizeRead: policies.catalog.authorizeRead,
    authorizeWrite: policies.catalog.authorizeWrite,
    verifyCsrf,
    canViewWholesale: policies.catalog.canViewWholesale,
    authorizeWholesaleWrite: policies.catalog.authorizeWholesaleWrite,
  });

  // 3. Vehicles & Stock
  const autoProposeVehicle = (client, vehicle, actor) =>
    proposalService.proposeForLockedVehicle(client, {
      vehicleId: vehicle.id,
      actor: actor?.id ?? actor ?? null,
    });
  const onVehicleIntake = async (client, vehicle, actor) => {
    if (client && vehicle?.availability_status === 'available' && vehicle.variant_id && vehicle.color_id) {
      await incomingSlots.consumeIncomingOnVehicleReceived(client, {
        variantId: vehicle.variant_id,
        colorId: vehicle.color_id,
        count: 1,
      });
    }
    return autoProposeVehicle(client, vehicle, actor);
  };
  const dealerOrderRouter=createDealerOrderRouter({
    service:createDealerOrderService({db,store:createDealerOrderStore(db),executeIdempotent:adapters.executeIdempotent,recordAudit:adapters.recordAudit,onVehicleCreated:onVehicleIntake,onInventoryChanged}),
    authenticate,authorizeAdmin:policies.catalog.authorizeWrite,verifyCsrf,
  });
  const vehicleImportService = overrides.vehicleImportService || createVehicleImportService({
    db,
    store: createVehicleImportStore(db),
    executeIdempotent: adapters.executeIdempotent,
    recordAudit: adapters.recordAudit,
    onVehicleCreated: onVehicleIntake,
    onInventoryChanged,
  });
  const vehicleStore = createVehicleStore(db, adapters.recordAudit);
  const vehicleService = createVehicleService({
      store: vehicleStore,
      policy: policies.vehicles,
      exportImportTemplate: overrides.vehicleImportTemplate || buildImportTemplateXlsx,
      exportStockXlsx: overrides.stockExportXlsx || require('../modules/vehicles/stock-xlsx').buildStockXlsx,
      importService: vehicleImportService,
      onVehicleCreated: onVehicleIntake,
      executeIdempotent: adapters.executeIdempotent,
      onInventoryChanged,
    });
  const vehiclesRouter = createVehiclesRouter({
    service: vehicleService,
    authenticate,
    verifyCsrf,
  });

  // 4. Customers
  const customerService = createCustomerService({ store: createCustomerStore(db) });
  const customerRouter = createCustomerRouter({
    service: customerService,
    authenticate,
    verifyCsrf,
    idempotency: adapters.idempotencyMiddleware,
    resolvePolicy: policies.customers.resolvePolicy,
  });

  // 5. Deals
  const dealService = createDealService({
    store: createDealStore(db),
    authorize: policies.deals.authorize,
    verifyCustomer: policies.deals.verifyCustomer,
    activeDealStatuses: policies.deals.activeDealStatuses,
    canClose: policies.deals.canClose,
    canTransfer: policies.deals.canTransfer,
  });
  const dealRouter = createDealRouter({
    service: dealService,
    authenticate,
    verifyCsrf,
    idempotency: adapters.idempotencyMiddleware,
  });

  // 6. Orders
  const orderService = createOrderService({
    store: createOrderStore(db),
    db,
    assertDependencies: policies.orders.assertDependencies,
    assertOrderChange: policies.orders.assertOrderChange,
    executeIdempotent: adapters.executeIdempotent,
    calculateAdjustments: overrides.calculateAdjustments,
    attachHold: holdService.attachToLockedOrder,
    recordAudit: adapters.recordAudit,
    createInitialLoan: createInitialLoanWriter({store:createFinanceStore(db)}),
  });
  const orderRouter = createOrderRouter({
    service: orderService,
    authenticate,
    verifyCsrf,
    resolvePolicy: policies.orders.resolvePolicy,
  });

  // 7. Allocations
  const allocationRouter = createAllocationRouter({
    service: createAllocationService({
      db,
      store: createAllocationStore(db),
      executeIdempotent: adapters.executeIdempotent,
      assertOrderEligible: policies.allocations.assertOrderEligible,
      assertOrderVersion: policies.allocations.assertOrderVersion,
      assertVehicleAvailable: policies.allocations.assertVehicleAvailable,
      markVehicleAllocated: policies.allocations.markVehicleAllocated,
      recordEvents: adapters.recordEvents,
    }),
    authenticate,
    verifyCsrf,
    resolvePolicy: policies.allocations.resolvePolicy,
  });

  // 8. Payments
  const moneyToCents = val => {
    const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(val ?? '0').trim());
    return m ? BigInt(m[1]) * 100n + BigInt((m[2] || '').padEnd(2, '0')) : 0n;
  };
  const paymentService = createPaymentService({
    store: createPaymentStore(db),
    authorize: policies.payments.authorize,
    authorizeOrder: policies.payments.authorizeOrder,
    verifyFile: policies.payments.verifyFile,
    idempotency: adapters.idempotencyRunner,
    recordAudit: adapters.recordAudit,
    recordEvent: adapters.recordEvents,
    canViewEvidence: policies.payments.canViewEvidence,
    applyDisbursement: policies.payments.applyDisbursement,
    beforePaymentConfirm: async (tx, { orderId, paymentType, confirmedAmount }) => {
      const ordRes = await tx.query(
        'SELECT id, variant_id, color_id, approved_retail_price_snapshot FROM public.sales_orders WHERE id = $1',
        [orderId]
      );
      const ord = ordRes.rows[0];
      if (!ord) return;
      await lockQueues(tx, [{ variantId: ord.variant_id, colorId: ord.color_id }]);
      const hasClaim = await tx.query(
        `SELECT 1 FROM public.vehicle_allocations WHERE order_id = $1 AND released_at IS NULL
         UNION ALL
         SELECT 1 FROM public.vehicle_holds WHERE order_id = $1 AND ended_at IS NULL
         LIMIT 1`,
        [orderId]
      );
      if (hasClaim.rowCount > 0) return;
      if (ord.approved_retail_price_snapshot === null && paymentType === 'deposit' && moneyToCents(confirmedAmount) < 5000000000n) {
        throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Khoan coc toi thieu cho xe dang ve chua chot gia la 50.000.000 VND.');
      }
      const slotStatus = await incomingSlots.getSlotStatusForConfig(tx, ord.variant_id, ord.color_id, { excludeOrderId: orderId });
      if (!slotStatus.hasSupply) {
        throw new ApiError(
          409,
          'INCOMING_SLOTS_EXHAUSTED',
          'Mau xe nay da het suat dang ve tren don dat cua Admin, khong the xac nhan them coc cho.'
        );
      }
    },
    onPaymentConfirmed: async (client, { orderId, actor }) => {
      await reconcileOrderConfig(client, orderId, actor);
      await onInventoryChanged(client, { eventType: 'payments.deposit_confirmed', resourceType: 'vehicle', resourceId: orderId, roles: ['sale', 'admin', 'manager'], actorId: actor });
    },
  });
  const paymentRouter = createPaymentRouter({
    service: paymentService,
    authenticate,
    verifyCsrf,
  });

  // 9. Finance (Loans & VAT Invoices)
  const financeService = createFinanceService({
    store: createFinanceStore(db),
    authorize: policies.finance.authorize,
    authorizeOrder: policies.finance.authorizeOrder,
    verifyFile: policies.finance.verifyFile,
    canViewField: policies.finance.canViewField,
    idempotency: adapters.idempotencyRunner,
    recordAudit: adapters.recordAudit,
    recordEvent: adapters.recordEvents,
    invoiceInitialStatus: policies.finance.invoiceInitialStatus,
    invoiceTransition: policies.finance.invoiceTransition,
    loanTransition: policies.finance.loanTransition,
    beforeLoanRejected,
    onAfterLoanRejected: (client, { actor, order }) => reconcileConfig(client, { variantId: order.variant_id, colorId: order.color_id, actor }),
  });
  const financeRouter = createFinanceRouter({
    service: financeService,
    authenticate,
    verifyCsrf,
  });

  // 10. Documents
  const documentService = createDocumentService({
    db,
    store: createDocumentStore(db),
    executeIdempotent: adapters.executeIdempotent,
    assertOrderVersion: policies.documents.assertOrderVersion,
    ...createDocumentWorkflowHooks({
      templateRegistry: overrides.contractTemplateRegistry ?? DEFAULT_CONTRACT_TEMPLATE_REGISTRY,
    }),
    assertDraftClauses: policies.documents.assertDraftClauses,
    recordEvents: adapters.recordEvents,
  });
  const documentRouter = createDocumentRouter({
    service: documentService,
    authenticate,
    verifyCsrf,
    resolvePolicy: policies.documents.resolvePolicy,
  });

  // 11. Registration
  const registrationService = createRegistrationService({
    store: createRegistrationStore(db),
    policy: policies.registration,
    files: {
      canLink: registrationFiles.canLink,
    },
    audit: adapters.recordAudit,
    write: createRegistrationWriter({
      db,
      idempotent: adapters.sharedIdempotency,
      verifyReplay: policies.registration.verifyReplay,
    }),
  });
  const registrationRouter = createRegistrationRouter({
    service: registrationService,
    authenticate,
    verifyCsrf,
  });

  // 12. Handovers
  const handoverService = createHandoverService({
    db,
    store: createHandoverStore(db),
    executeIdempotent: adapters.executeIdempotent,
    assertOrderVersion: policies.handovers.assertOrderVersion,
    assertHandoverEditable: policies.handovers.assertHandoverEditable,
    assertChecklistUpdate: policies.handovers.assertChecklistUpdate,
    checkConditions: policies.handovers.checkConditions,
    recordEvents: adapters.recordEvents,
  });
  const handoverRouter = createHandoverRouter({
    service: handoverService,
    authenticate,
    verifyCsrf,
    resolvePolicy: policies.handovers.resolvePolicy,
  });

  // 13. Approvals
  const approvalService = createApprovalService({
    store: createApprovalStore(db),
    authorize: policies.approvals.authorize,
    authorizeReferences: policies.approvals.authorizeReferences,
    approveType: policies.approvals.approveType,
    approveDecision: policies.approvals.approveDecision,
    states: policies.approvals.states,
    idempotency: adapters.idempotencyRunner,
    recordAudit: adapters.recordAudit,
    recordEvent: adapters.recordEvents,
  });
  const approvalRouter = createApprovalRouter({
    service: approvalService,
    authenticate,
    verifyCsrf,
  });

  // 14. Notifications & Audit Logs
  const notificationsRouter = createNotificationsRouter({
    notifications: adapters.notificationService,
    audit: adapters.auditService,
    authenticate,
    verifyCsrf,
    stream: notificationStream,
    resolveRoles: async userId => (await authStore.getRolesAndPermissions(userId))?.roles || [],
  });

  // 15. Private Files
  const fileRouter = createFileRouter({
    service: createFileService({
      store: createFileStore(db),
      storage: overrides.storage || adapters.storage,
      policy: policies.files.policy,
      bucket: config.storage.bucket,
      maxBytes: config.storage.maxBytes,
      allowedTypes: config.storage.allowedTypes,
    }),
    authenticate,
    authorizeUpload: policies.files.authorizeUpload,
    verifyCsrf,
    maxBytes: config.storage.maxBytes,
  });

  // 16. Ford Order Requests
  const fordOrderService = createFordOrderService({
    db,
    store: createFordOrderStore(db),
    policy: policies.fordOrders,
    executeIdempotent: adapters.executeIdempotent,
    recordAudit: adapters.recordAudit,
    exportWorkbook: overrides.fordOrderExportWorkbook || require('../modules/ford-orders/export-xlsx').buildFordOrderXlsx,
  });
  const fordOrderRouter = createFordOrderRouter({
    service: fordOrderService,
    authenticate,
    verifyCsrf,
    incomingSlots,
    authorizeIncomingAdmin: policies.fordOrders.canViewIncomingSummary,
    authorizeIncomingClose: policies.fordOrders.canCloseIncomingItem,
    authorizeSalesIncoming: policies.fordOrders.canViewSalesIncoming,
  });

  // 17. Reporting, Dashboard & Search
  const reportingStore = createReportingStore(db);
  const reportingService = createReportingService({
    db,
    store: reportingStore,
    policy: policies.reporting,
    stockCalculator: overrides.stockCalculator || (async (_client, { actor }) => {
      const [stock, delivered] = await Promise.all([
        vehicleStore.stockSummary({}),
        reportingStore.stockSummary(db),
      ]);
      return {
        available: stock.available,
        incoming: stock.incoming,
        held: stock.held,
        delivered: delivered.delivered,
        asOf: delivered.asOf,
      };
    }),
    computeCommission: overrides.computeCommission || null,
    exportXlsx: overrides.reportExportXlsx || require('../modules/reporting/sales-export-xlsx').buildSalesReportXlsx,
  });
  const reportingRouter = createReportingRouter({
    service: reportingService,
    authenticate,
  });

  // 18. Role-Based AI Assistant (read-only)
  const chatConfig = {
    enabled: Boolean(config?.chat?.enabled),
    model: config?.chat?.model || 'gemini-3.5-flash-lite',
    apiKey: config?.chat?.apiKey || '',
    apiMode: config?.chat?.apiMode || 'auto',
    quotaStore: config?.chat?.quotaStore || 'memory',
    timeoutMs: config?.chat?.timeoutMs || 20000,
    maxOutputTokens: config?.chat?.maxOutputTokens || 1024,
    quota: {
      perUserPerDay: config?.chat?.quota?.perUserPerDay || 20,
      systemPerDay: config?.chat?.quota?.systemPerDay || 200,
      perUserPerMinute: config?.chat?.quota?.perUserPerMinute || 10,
      maxModelCallsPerTurn: config?.chat?.quota?.maxModelCallsPerTurn || 3,
      maxToolCallsPerTurn: config?.chat?.quota?.maxToolCallsPerTurn || 3,
    },
  };
  const chatQuota = overrides.chatQuota || (
    chatConfig.quotaStore === 'postgres'
      ? createPostgresChatQuota({
          db,
          perUserPerDay: chatConfig.quota.perUserPerDay,
          systemPerDay: chatConfig.quota.systemPerDay,
          perUserPerMinute: chatConfig.quota.perUserPerMinute,
        })
      : createChatQuota({
          perUserPerDay: chatConfig.quota.perUserPerDay,
          systemPerDay: chatConfig.quota.systemPerDay,
          perUserPerMinute: chatConfig.quota.perUserPerMinute,
        })
  );
  const chatProvider = overrides.chatProvider !== undefined
    ? overrides.chatProvider
    : (chatConfig.enabled && chatConfig.apiKey
      ? createGeminiProvider({
          apiKey: chatConfig.apiKey,
          model: chatConfig.model,
          apiMode: chatConfig.apiMode,
          timeoutMs: chatConfig.timeoutMs,
          maxOutputTokens: chatConfig.maxOutputTokens,
        })
      : null);
  const chatTools = createChatTools({
    policies,
    services: {
      reportingService,
      orderService,
      vehicleService,
      customerService,
      registrationService,
      paymentService,
      refundService,
      financeService,
      approvalWorkflow,
      deletionService,
      proposalService,
      fordOrderService,
      documentService,
      handoverService,
      dealService,
      approvalService,
    },
  });
  const chatService = createChatService({
    config: chatConfig,
    ctxLoader: policies.ctxLoader,
    tools: chatTools,
    provider: chatProvider,
    quota: chatQuota,
    logger: overrides.chatLogger === null ? null : (overrides.chatLogger || console),
  });
  const chatRouter = createChatRouter({
    service: chatService,
    authenticate,
    verifyCsrf,
  });

  const api = express.Router();

  // Path-guard routers that attach route-wide authorization/policy middleware
  api.use((req, res, next) => (/^\/(users|roles|permissions)(\/|$)/.test(req.path) ? accountRouter(req, res, next) : next()));
  api.use(profileRouter);
  api.use(retailPricingRouter);
  api.use(dealerOrderRouter);
  api.use((req, res, next) => (/^\/(vehicle-models|vehicle-variants|colors|variant-colors|vehicle-catalog)(\/|$)/.test(req.path) ? catalogRouter(req, res, next) : next()));

  api.use(reportingRouter);
  api.use(vehiclesRouter);
  api.use(holdRouter);
  api.use(customerRouter);
  api.use(dealRouter);
  api.use(orderRouter);
  api.use(orderApprovalRouter);
  api.use(deletionRouter);
  api.use(allocationRouter);
  api.use(proposalRouter);
  api.use(paymentRouter);
  api.use(refundRouter);
  api.use(financeRouter);
  api.use(documentRouter);
  api.use(registrationRouter);
  api.use(handoverRouter);
  api.use(approvalRouter);
  api.use(notificationsRouter);
  api.use(fileRouter);
  api.use(fordOrderRouter);
  api.use(procurementRouter);
  api.use(chatRouter);

  api.holdService = holdService;
  api.chatQuota = chatQuota;
  api.notificationStream = notificationStream;
  api.close = () => {
    if (notificationStream && typeof notificationStream.close === 'function') {
      notificationStream.close();
    }
  };

  return api;
}

module.exports = { createApiRouter };
