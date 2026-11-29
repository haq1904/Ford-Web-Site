# Reporting module

Implements read-only dashboard, global search, sales report, personal Sale statistics, operations report, and XLSX export orchestration (`GET /dashboard`, `GET /search`, `GET /reports/sales`, `GET /reports/sales/personal`, `GET /reports/operations`, `GET /reports/:type/export`). All routes enforce `Cache-Control: no-store` and injected `authenticate` middleware.

## Boundaries and fail-closed defaults

- **Explicit policy required**: `createReportingService` requires `db`, `store`, and `policy` implementing `dashboardCapabilities(actor)`, `searchScopes(actor)`, `salesReportScope(actor)`, `personalSalesStatsScope(actor)`, and `canViewOperationsReport(actor)`. Missing/invalid policies or unrecognized capability shapes fail closed (`TypeError` at construction, `403 FORBIDDEN` at request time).
- **Stock classification (`available`, `incoming`, `held`)**: Because OK / OK XE / OK2S vehicle-status mapping is not approved in the initial schema, `dashboard` returns `{ available: null, incoming: null, held: null, delivered, asOf }` unless an explicit `stockCalculator(db, { actor })` hook is injected. It never invents `0`.
- **Commission (`commissionAmount`)**: `salesReport` aggregates `sales_orders` (`orderCount`, `completedVehicles`, exact `numeric(18,2)::text` `salesAmount`) and sets `commissionAmount: null` per row unless an explicit `computeCommission(row)` hook is injected.
- **XLSX export**: `GET /reports/:type/export` returns `404 NOT_FOUND` for types other than `'sales'` or `'operations'`, runs the exact same authorization and data fetch as the corresponding report endpoint, and fails closed with `422 BUSINESS_RULE_UNCONFIGURED` unless an explicit `exportXlsx` hook is injected.

## Scope filtering and privacy

- **Dashboard**: Only returns sections enabled in `dashboardCapabilities(actor)` (`stock`, `ordersByStatus`, `pendingPayments`, `overdueRegistrations`) plus `myTasks`. `myTasks` queries are bounded (`LIMIT $limit`) per allowed task kind (`pending_allocations`, `pending_payments`, `pending_approvals`, `assigned_registrations`, `draft_handovers`) and expose only non-sensitive codes/statuses (no CCCD, phone, license plate, or payment amounts).
- **Search**: Intersects requested `types` (`order`, `customer`, `vehicle`, `model`) with `policy.searchScopes(actor)`. Uses parameterized `ILIKE ... ESCAPE '\'` with `escapeLike()` escaping `\`, `%`, and `_`. `customer` search matches and displays `legal_name` only (never `identity_number`, `phone`, `email`, or `tax_code`), and `'sale'` scope restricts `order` (`o.sale_id = $userId`) and `customer` (`c.created_by = $userId` or linked via `sales_orders.sale_id`).
- **Reports**: `salesReport` forces `sale_id = scope.userId` and throws `403 FORBIDDEN` if a `sale`-scoped actor requests another `saleId`. `operationsReport` requires `policy.canViewOperationsReport(actor) === true`.

## Personal Sale statistics

`GET /reports/sales/personal` is intentionally a separate, Sale-only endpoint. It never accepts a `saleId`; the authenticated actor must resolve to `personalSalesStatsScope(actor) === { kind: 'sale', userId: actor.id }`. This is deliberately distinct from `salesReportScope`: an account with both Manager and Sale roles keeps its dealer-wide Manager report access, while this endpoint remains limited to that account's own Sale data.

- It accepts only a calendar month (`period=month&year=YYYY&month=1..12`) or calendar quarter (`period=quarter&year=YYYY&quarter=1..4`). With no query it uses the current calendar month in `Asia/Ho_Chi_Minh`. It does not accept arbitrary date ranges or annual periods.
- Query bounds are `[from, toExclusive)` at midnight in `Asia/Ho_Chi_Minh`, calculated by PostgreSQL from parameterized ISO calendar dates. That avoids the application server timezone changing boundary records.
- Its descriptive metrics are `ordersCreated` (all own `sales_orders` created in the period, regardless of current order status), `listedOrderAmount` (the corresponding sum of `sale_price`, explicitly not revenue, confirmed funds, or commission), and `handoversDelivered` (own `handovers` with `status = 'delivered'` and `handover_at` in the period).
- Cancellation, transfer, and refund/adjustment KPIs are returned as `unconfiguredMetrics` rather than inferred. They require approved business definitions before aggregation.

The personal Sale report is displayed on `/admin/profile`; legacy page URLs redirect there. The API remains authenticated and self-scoped.

## Verification

```bash
node --test tests/reporting.test.js
node --test tests/personal-sales-reporting.test.js
```
