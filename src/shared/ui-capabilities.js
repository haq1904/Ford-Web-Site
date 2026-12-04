'use strict';

const KNOWN_ROLES = ['sale', 'ketoan', 'quanly', 'admin', 'dangky'];

const ROLE_ALIAS_TO_UI = {
  sale: 'sale',
  accountant: 'ketoan',
  ketoan: 'ketoan',
  manager: 'quanly',
  quanly: 'quanly',
  admin: 'admin',
  registration: 'dangky',
  dangky: 'dangky',
};

/**
 * Normalize a raw role code/alias to canonical UI role ('sale' | 'ketoan' | 'quanly' | 'admin' | 'dangky').
 * Never falls back to 'sale' on empty or unknown roles.
 */
function normalizeUiRole(role) {
  const key = String(role || '').trim().toLowerCase();
  return ROLE_ALIAS_TO_UI[key] || '';
}

/**
 * Deduplicate and normalize an array of roles, dropping empty/unknown values.
 */
function normalizeUiRoles(roles = []) {
  if (!Array.isArray(roles)) return [];
  const seen = new Set();
  for (const r of roles) {
    const norm = normalizeUiRole(r);
    if (norm) seen.add(norm);
  }
  return Array.from(seen);
}

/**
 * Compute UI action capabilities strictly mirroring backend policies.
 * Fails closed when mustChangePassword is true or roles/permissions are empty.
 */
function computeCapabilities(roles = [], permissions = [], opts = {}) {
  const mustChangePassword = Boolean(opts && opts.mustChangePassword);
  const normalizedRoles = mustChangePassword ? [] : normalizeUiRoles(roles);
  const roleSet = new Set(normalizedRoles);
  const permSet = mustChangePassword
    ? new Set()
    : new Set(Array.isArray(permissions) ? permissions.map(p => String(p || '').trim()).filter(Boolean) : []);

  const isSale = roleSet.has('sale');
  const isAccountant = roleSet.has('ketoan');
  const isAdmin = roleSet.has('admin');
  const isManager = roleSet.has('quanly');
  const isRegistration = roleSet.has('dangky');
  const hasAnyRole = roleSet.size > 0;

  return {
    isSale,
    isAccountant,
    isAdmin,
    isManager,
    isRegistration,
    hasAnyRole,
    canManageUsers: permSet.has('user.manage'),
    canViewSensitiveCustomer: permSet.has('customers.view_sensitive'),
    canCreateOrder: isSale,
    canHoldVehicle: isSale,
    canManageVehicles: isAdmin,
    canViewInternalInventory: isAdmin || isManager,
    canExportStock: isAdmin || isSale || isManager,
    canViewFordOrders: isAdmin || isManager || isAccountant,
    canManageFordOrders: isAdmin,
    canDecideFordOrders: isManager,
    canReadCustomers: hasAnyRole,
    canWriteCustomers: isAdmin || isSale,
    canCheckDeal: isAdmin || isSale || isManager,
    canReadOrders: hasAnyRole,
    canReadPayments: isAccountant || isManager || isSale,
    canConfirmPayments: isAccountant,
    canReadLoans: isAccountant || isManager || isSale,
    canWriteAnyLoan: isAccountant,
    canReadInvoices: isAccountant || isManager || isSale,
    canRequestInvoices: isAccountant || isSale,
    canDecideInvoices: isAccountant,
    canReadOrderStep1: isAccountant || isManager,
    canDecideOrderStep1: isAccountant,
    canReadOrderStep2: isAdmin || isManager,
    canDecideOrderStep2: isAdmin,
    canReadOrderStep3: isManager,
    canDecideOrderStep3: isManager,
    canReadApprovalsOrders: isAccountant || isAdmin || isManager,
    canReadProposals: isAdmin || isManager,
    canDecideProposals: isAdmin,
    canDecideProposalExceptions: isManager,
    canReadDeletions: isManager || isSale,
    canDecideDeletions: isManager,
    canReadRefunds: isManager || isAccountant || isSale,
    canDecideRefunds: isManager,
    canCompleteRefunds: isAccountant,
    canReadApprovalsOther: hasAnyRole,
    canReadRegistration: !isAdmin && (isManager || isRegistration || isSale),
    canCreateRegistration: !isAdmin && isSale,
    canAssignRegistration: false,
    canReadHandover: isSale || isAdmin || isManager,
    canWriteHandover: isSale,
    canViewSalesReport: isManager || isAdmin || isSale,
    canViewAllSalesReport: isManager || isAdmin,
    canViewPersonalSales: isSale,
    canViewDashboardStock: isManager || isAdmin || isSale,
    canViewDashboardPendingPayments: isManager || isAccountant || isSale,
    canPrintContract: isSale || isAccountant || isAdmin || isManager,
    canPrintReceipt: isSale || isAccountant || isManager,
    canPrintHandover: isSale || isAdmin || isManager,
  };
}

module.exports = {
  KNOWN_ROLES,
  ROLE_ALIAS_TO_UI,
  normalizeUiRole,
  normalizeUiRoles,
  computeCapabilities,
};
