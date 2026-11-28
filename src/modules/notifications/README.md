# Notifications & Audit Module (not mounted)

Implements recipient-scoped in-app notifications and append-only audit log recording/querying.

## Exports & Components

- `createNotificationStore(db)` (`store.js`): PostgreSQL persistence for `public.notifications`. Requires `db.query` and `db.transaction`. Every `list`, `unreadCount`, `read`, and `readAll` query filters strictly by `recipient_id`. `insert(client, event)` deduplicates on `(recipient_id, event_type, event_key)` via `ON CONFLICT ... DO NOTHING`.
- `createNotificationService({ store, buildEvent, canReceive })` (`service.js`):
  - `publish(client, input)`: Validates the template returned by `buildEvent(input)`, deduplicates recipient UUIDs (max 1000), verifies `await canReceive(client, recipientId, event) === true` (failing closed with `403 FORBIDDEN`), and inserts rows using the caller's transaction `client`.
  - `list(actor, query)`, `count(actor)`, `read(actor, id)`, `readAll(actor)`: Exposes only recipient-owned notification metadata (never exposes `recipient_id` or cross-user records).
- `createAuditStore(db)` (`audit-store.js`): PostgreSQL persistence for `public.audit_logs`. Supports `insert(client, event)` and scoped `list(actor, q, scope)` (without returning `before_data` / `after_data` snapshots).
- `createAuditService({ store, policy, sanitizeAudit })` (`audit-service.js`):
  - `record(client, input)`: Validates input, calls `sanitizeAudit(input)`, validates sanitized snapshots with `safeSnapshot`, and inserts within the caller's transaction.
  - `list(actor, query)`: Enforces `policy.scope(actor)` (`'all'` or `'actor'`), checks `policy.canRead(actor, row) === true` per row, omits `beforeData`/`afterData` snapshots from HTTP responses, and includes `reason` only when `policy.canViewReason(actor, row) === true`.
- `createNotificationsRouter({ notifications, audit, authenticate, verifyCsrf })` (`router.js`):
  - Requires `authenticate` on all routes and `verifyCsrf` on state-changing routes (`POST /notifications/read-all`, `POST /notifications/:id/read`, both requiring `{}` body).
  - Exposes `GET /notifications`, `GET /notifications/unread-count`, `GET /notifications/events`, `POST /notifications/read-all`, `POST /notifications/:id/read`, `GET /audit-logs`.

## Security & Operational Guarantees

- **Transaction client requirement**: Both `notifications.publish(client, input)` and `audit.record(client, input)` require an active database transaction client (`client.query` must be a function, throwing `TypeError('Transaction client required')` otherwise) so durable notifications and audit records commit or roll back atomically with the business mutation.
- **SSE fail-closed (`BUSINESS_RULE_UNCONFIGURED`)**: `GET /notifications/events` is not faked; it fails closed via `ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', ...)` until an approved realtime transport/subscription design is implemented.
- **Snapshot secret filtering**: `audit-service.js` runs `safeSnapshot` on `beforeData` and `afterData` returned by `sanitizeAudit`. It requires plain objects (or `null`), limits nesting depth to `<= 10` and serialized JSON size to `<= 16384` bytes, rejects non-primitive/unsupported values, and rejects any key matching `/password|passwd|secret|token|authorization|cookie|credential/i` (throwing `TypeError('Sensitive audit key')`). Read responses via `audit.list` never return `beforeData` or `afterData`.
