# Ford Order Requests module (`Phiếu đặt xe Ford`, not mounted)

Implements `/api/v1/ford-order-requests` CRUD (list, create, detail, patch) and XLSX export boundary for dealer wholesale order requests to Ford. This module never mutates stock (`vehicles`, `vehicle_batches`, `vehicle_allocations`) or customer `sales_orders`.

## Endpoints & Contract

- `GET /api/v1/ford-order-requests`: paginated list (`page` default `1`, `pageSize` default `20` max `100`), optional filters `status`, `from`, `to` (`YYYY-MM-DD`, `from <= to`). Summary DTO omits `items`; `bankDetails` is omitted unless `policy.canViewBankDetails(actor, row) === true`.
- `POST /api/v1/ford-order-requests`: requires `verifyCsrf`, `Idempotency-Key` UUID, `requestDate`, and non-empty `items` (`[{ variantId, colorId, quantity, wsPrice }]`). Resolves active `(variantId, colorId)` across `variant_colors`, `vehicle_variants`, `vehicle_models`, and `colors` (`is_active = true`) to record immutable snapshots, computes `lineTotal` and `total` using `BigInt` (`numeric(18,2)`), initializes `status = 'draft'` and `createdBy = actor.id`, and records audit log. Returns `201` with `Location` and `ETag`.
- `GET /api/v1/ford-order-requests/:id`: returns detail DTO + `ETag`. `bankDetails` requires `canViewBankDetails`; `wsPrice`, `lineTotal`, and `total` require `canViewWsPrice`.
- `PATCH /api/v1/ford-order-requests/:id`: requires `verifyCsrf`, `If-Match`, row lock (`FOR UPDATE`), and revision match. When `exportedAt !== null`, editing fails closed with `422 BUSINESS_RULE_UNCONFIGURED` unless `policy.allowEditAfterExport(actor, row) === true`. Replacing `items` re-resolves active catalog snapshots and recalculates `BigInt` totals without touching vehicle stock.
- `POST /api/v1/ford-order-requests/:id/export`: requires `verifyCsrf`, `Idempotency-Key` UUID, and exact `{}` JSON body. Checks `policy.canExport(actor, row) === true`; if `exportWorkbook` is not injected, fails closed with `422 BUSINESS_RULE_UNCONFIGURED`. Otherwise executes atomically inside `executeIdempotent`, optionally verifies `If-Match` when supplied, marks `exported_at = now()`, records `ford_orders.export` audit, and returns XLSX binary with `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` and `Content-Disposition`.

## Revision Migration & Optimistic Locking

- Migration `supabase/migrations/20261128061000_ford_orders_revision.sql` adds `version bigint not null default 1` to `public.ford_order_requests` and creates `public.ford_order_requests_increment_version()` + trigger `ford_order_requests_revision`.
- ETags are strong, representation-aware tags produced via `src/shared/etag.js` (`makeETag` / `assertIfMatch`), binding `resource: 'ford_order_request'`, `id`, `version`, and `{ bank, ws }` field visibility so visibility changes cannot overwrite unseen fields. Missing `If-Match` returns `428 PRECONDITION_REQUIRED`; malformed or mismatched `If-Match` returns `412 VERSION_CONFLICT`.

## Fail-Closed Boundaries & Verification

- Both `createFordOrderService` and `createFordOrderRouter` throw `TypeError` if mandatory dependencies (`db.transaction`, `store`, `policy` with all 8 callbacks, `executeIdempotent`, `recordAudit`, `authenticate`, `verifyCsrf`) are missing.
- All money math uses exact `BigInt` decimal cents (`numeric(18,2)`), rejecting JS numbers/floats and overflow.
- Unit & router tests: `node --test tests/ford-orders.test.js`.
- Opt-in PostgreSQL test: `RUN_FORD_ORDERS_DB_TEST=1 FORD_ORDERS_TEST_DATABASE_URL=... node --test tests/ford-orders.postgres.test.js` (runs in `BEGIN`/`ROLLBACK`).
