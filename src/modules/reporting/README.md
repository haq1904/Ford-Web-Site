# Reporting module (not mounted)

Implements read-only dashboard, global search, sales report, operations report, and XLSX export orchestration (`GET /dashboard`, `GET /search`, `GET /reports/sales`, `GET /reports/operations`, `GET /reports/:type/export`). All routes enforce `Cache-Control: no-store` and injected `authenticate` middleware.

## Boundaries and fail-closed defaults

- **Explicit policy required**: `createReportingService` requires `db`, `store`, and `policy` implementing `dashboardCapabilities(actor)`, `searchScopes(actor)`, `salesReportScope(actor)`, and `canViewOperationsReport(actor)`. Missing/invalid policies or unrecognized capability shapes fail closed (`TypeError` at construction, `403 FORBIDDEN` at request time).
- **Stock classification (`available`, `incoming`, `held`)**: Because OK / OK XE / OK2S vehicle-status mapping is not approved in the initial schema, `dashboard` returns `{ available: null, incoming: null, held: null, delivered, asOf }` unless an explicit `stockCalculator(db, { actor })` hook is injected. It never invents `0`.
- **Commission (`commissionAmount`)**: `salesReport` aggregates `sales_orders` (`orderCount`, `completedVehicles`, exact `numeric(18,2)::text` `salesAmount`) and sets `commissionAmount: null` per row unless an explicit `computeCommission(row)` hook is injected.
- **XLSX export**: `GET /reports/:type/export` returns `404 NOT_FOUND` for types other than `'sales'` or `'operations'`, runs the exact same authorization and data fetch as the corresponding report endpoint, and fails closed with `422 BUSINESS_RULE_UNCONFIGURED` unless an explicit `exportXlsx` hook is injected.

## Scope filtering and privacy

- **Dashboard**: Only returns sections enabled in `dashboardCapabilities(actor)` (`stock`, `ordersByStatus`, `pendingPayments`, `overdueRegistrations`) plus `myTasks`. `myTasks` queries are bounded (`LIMIT $limit`) per allowed task kind (`pending_allocations`, `pending_payments`, `pending_approvals`, `assigned_registrations`, `draft_handovers`) and expose only non-sensitive codes/statuses (no CCCD, phone, license plate, or payment amounts).
- **Search**: Intersects requested `types` (`order`, `customer`, `vehicle`, `model`) with `policy.searchScopes(actor)`. Uses parameterized `ILIKE ... ESCAPE '\'` with `escapeLike()` escaping `\`, `%`, and `_`. `customer` search matches and displays `legal_name` only (never `identity_number`, `phone`, `email`, or `tax_code`), and `'sale'` scope restricts `order` (`o.sale_id = $userId`) and `customer` (`c.created_by = $userId` or linked via `sales_orders.sale_id`).
- **Reports**: `salesReport` forces `sale_id = scope.userId` and throws `403 FORBIDDEN` if a `sale`-scoped actor requests another `saleId`. `operationsReport` requires `policy.canViewOperationsReport(actor) === true`.

## Verification

```bash
node --test tests/reporting.test.js
```
