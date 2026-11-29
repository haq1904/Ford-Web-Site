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

const { createVehicleStore } = require('../modules/vehicles/store');
const { createVehicleService } = require('../modules/vehicles/service');
const { createVehiclesRouter } = require('../modules/vehicles/router');

const { createCustomerStore } = require('../modules/customers/store');
const { createCustomerService } = require('../modules/customers/service');
const { createCustomerRouter } = require('../modules/customers/router');

const { createDealStore } = require('../modules/deals/store');
const { createDealService } = require('../modules/deals/service');
const { createDealRouter } = require('../modules/deals/router');

const { createOrderStore } = require('../modules/orders/store');
const { createOrderService } = require('../modules/orders/service');
const { createOrderRouter } = require('../modules/orders/router');

const { createAllocationStore } = require('../modules/allocations/store');
const { createAllocationService } = require('../modules/allocations/service');
const { createAllocationRouter } = require('../modules/allocations/router');

const { createPaymentStore } = require('../modules/payments/store');
const { createPaymentService } = require('../modules/payments/service');
const { createPaymentRouter } = require('../modules/payments/router');

const { createFinanceStore } = require('../modules/finance/store');
const { createFinanceService } = require('../modules/finance/service');
const { createFinanceRouter } = require('../modules/finance/router');

const { createDocumentStore } = require('../modules/documents/store');
const { createDocumentService } = require('../modules/documents/service');
const { createDocumentRouter } = require('../modules/documents/router');

const { createRegistrationStore } = require('../modules/registration/store');
const { createRegistrationWriter } = require('../modules/registration/writer');
const { createRegistrationService } = require('../modules/registration/service');
const { createRegistrationRouter } = require('../modules/registration/router');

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

const { createReportingStore } = require('../modules/reporting/store');
const { createReportingService } = require('../modules/reporting/service');
const { createReportingRouter } = require('../modules/reporting/router');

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
  const catalogRouter = createCatalogRouter({
    service: createCatalogService({ store: createCatalogStore(db) }),
    authenticate,
    authorizeRead: policies.catalog.authorizeRead,
    authorizeWrite: policies.catalog.authorizeWrite,
    verifyCsrf,
    canViewWholesale: policies.catalog.canViewWholesale,
    authorizeWholesaleWrite: policies.catalog.authorizeWholesaleWrite,
  });

  // 3. Vehicles & Stock
  const vehiclesRouter = createVehiclesRouter({
    service: createVehicleService({
      store: createVehicleStore(db, adapters.recordAudit),
      policy: policies.vehicles,
      exportImportTemplate: overrides.vehicleImportTemplate,
      exportStockXlsx: overrides.stockExportXlsx,
    }),
    authenticate,
    verifyCsrf,
  });

  // 4. Customers
  const customerRouter = createCustomerRouter({
    service: createCustomerService({ store: createCustomerStore(db) }),
    authenticate,
    verifyCsrf,
    idempotency: adapters.idempotencyMiddleware,
    resolvePolicy: policies.customers.resolvePolicy,
  });

  // 5. Deals
  const dealRouter = createDealRouter({
    service: createDealService({
      store: createDealStore(db),
      authorize: policies.deals.authorize,
      verifyCustomer: policies.deals.verifyCustomer,
      activeDealStatuses: policies.deals.activeDealStatuses,
      canClose: policies.deals.canClose,
      canTransfer: policies.deals.canTransfer,
    }),
    authenticate,
    verifyCsrf,
    idempotency: adapters.idempotencyMiddleware,
  });

  // 6. Orders
  const orderRouter = createOrderRouter({
    service: createOrderService({
      store: createOrderStore(db),
      db,
      assertDependencies: policies.orders.assertDependencies,
      assertOrderChange: policies.orders.assertOrderChange,
      executeIdempotent: adapters.executeIdempotent,
      calculateAdjustments: overrides.calculateAdjustments,
    }),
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
  const paymentRouter = createPaymentRouter({
    service: createPaymentService({
      store: createPaymentStore(db),
      authorize: policies.payments.authorize,
      authorizeOrder: policies.payments.authorizeOrder,
      verifyFile: policies.payments.verifyFile,
      idempotency: adapters.idempotencyRunner,
      recordAudit: adapters.recordAudit,
      recordEvent: adapters.recordEvents,
      canViewEvidence: policies.payments.canViewEvidence,
      applyDisbursement: policies.payments.applyDisbursement,
      adjustmentWorkflow: overrides.paymentAdjustments,
    }),
    authenticate,
    verifyCsrf,
  });

  // 9. Finance (Loans & VAT Invoices)
  const financeRouter = createFinanceRouter({
    service: createFinanceService({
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
    }),
    authenticate,
    verifyCsrf,
  });

  // 10. Documents
  const documentRouter = createDocumentRouter({
    service: createDocumentService({
      db,
      store: createDocumentStore(db),
      executeIdempotent: adapters.executeIdempotent,
      assertOrderVersion: policies.documents.assertOrderVersion,
      assertDocumentEditable: policies.documents.assertDocumentEditable,
      assertFileAccess: policies.documents.assertFileAccess,
      buildSnapshot: policies.documents.buildSnapshot,
      assertDraftClauses: policies.documents.assertDraftClauses,
      recordEvents: adapters.recordEvents,
    }),
    authenticate,
    verifyCsrf,
    resolvePolicy: policies.documents.resolvePolicy,
  });

  // 11. Registration
  const registrationRouter = createRegistrationRouter({
    service: createRegistrationService({
      store: createRegistrationStore(db),
      policy: policies.registration,
      files: {
        canLink: async (actor, fileId, caseRow) => policies.registration.canViewFileRef(actor, caseRow, fileId),
      },
      audit: adapters.recordAudit,
      write: createRegistrationWriter({
        db,
        idempotent: adapters.sharedIdempotency,
        verifyReplay: policies.registration.verifyReplay,
      }),
    }),
    authenticate,
    verifyCsrf,
  });

  // 12. Handovers
  const handoverRouter = createHandoverRouter({
    service: createHandoverService({
      db,
      store: createHandoverStore(db),
      executeIdempotent: adapters.executeIdempotent,
      assertOrderVersion: policies.handovers.assertOrderVersion,
      assertHandoverEditable: policies.handovers.assertHandoverEditable,
      assertChecklistUpdate: policies.handovers.assertChecklistUpdate,
      checkConditions: policies.handovers.checkConditions,
      recordEvents: adapters.recordEvents,
    }),
    authenticate,
    verifyCsrf,
    resolvePolicy: policies.handovers.resolvePolicy,
  });

  // 13. Approvals
  const approvalRouter = createApprovalRouter({
    service: createApprovalService({
      store: createApprovalStore(db),
      authorize: policies.approvals.authorize,
      authorizeReferences: policies.approvals.authorizeReferences,
      approveType: policies.approvals.approveType,
      approveDecision: policies.approvals.approveDecision,
      states: policies.approvals.states,
      idempotency: adapters.idempotencyRunner,
      recordAudit: adapters.recordAudit,
      recordEvent: adapters.recordEvents,
    }),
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
  const fordOrderRouter = createFordOrderRouter({
    service: createFordOrderService({
      db,
      store: createFordOrderStore(db),
      policy: policies.fordOrders,
      executeIdempotent: adapters.executeIdempotent,
      recordAudit: adapters.recordAudit,
      exportWorkbook: overrides.fordOrderExportWorkbook,
    }),
    authenticate,
    verifyCsrf,
  });

  // 17. Reporting, Dashboard & Search
  const reportingRouter = createReportingRouter({
    service: createReportingService({
      db,
      store: createReportingStore(db),
      policy: policies.reporting,
      stockCalculator: overrides.stockCalculator || null,
      computeCommission: overrides.computeCommission || null,
      exportXlsx: overrides.reportExportXlsx || null,
    }),
    authenticate,
  });

  const api = express.Router();

  // Path-guard routers that attach route-wide authorization/policy middleware
  api.use((req, res, next) => (/^\/(users|roles|permissions)(\/|$)/.test(req.path) ? accountRouter(req, res, next) : next()));
  api.use(profileRouter);
  api.use((req, res, next) => (/^\/(vehicle-models|vehicle-variants|colors|variant-colors)(\/|$)/.test(req.path) ? catalogRouter(req, res, next) : next()));

  api.use(reportingRouter);
  api.use(vehiclesRouter);
  api.use(customerRouter);
  api.use(dealRouter);
  api.use(orderRouter);
  api.use(allocationRouter);
  api.use(paymentRouter);
  api.use(financeRouter);
  api.use(documentRouter);
  api.use(registrationRouter);
  api.use(handoverRouter);
  api.use(approvalRouter);
  api.use(notificationsRouter);
  api.use(fileRouter);
  api.use(fordOrderRouter);

  api.close = () => {
    if (notificationStream && typeof notificationStream.close === 'function') {
      notificationStream.close();
    }
  };

  return api;
}

module.exports = { createApiRouter };
