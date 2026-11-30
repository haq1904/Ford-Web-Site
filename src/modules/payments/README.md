# Payment requests and confirmations

Unwired module covering requests, list/detail, immutable confirmation history, confirm and reject. Payment summaries, adjustments, refunds and invoice/loan workflows remain outside this module and must not be assumed complete.

`createPaymentService` requires `store`, `authorize(actor,action)`, `authorizeOrder(tx,actor,action,orderId)`, `verifyFile(tx,actor,fileId,orderId)`, `canViewEvidence(actor,row)`, `recordAudit(tx,event)`, `recordEvent(tx,event)` and `idempotency.run(context, callback)`. Only `own` or `all` authorization scopes are accepted. `own` is safe only if the actor can read every payment belonging to their own sales orders; `all` is safe ONLY if the actor can read every matching payment across all orders. Restricted scopes require a new query-scoped policy, never use all as a shortcut. List does not call `authorizeOrder` for each record; it depends on this scope guarantee. `authorizeOrder` and `verifyFile` must return exactly true and enforce per-record rights; tx is null for reads and a DB client for mutations. Audit/event callbacks must persist safely in that same tx and throw on failure.

`idempotency.run` MUST start a database transaction, fingerprint actor + operation + resource + body + expectedVersion, lock/insert its key atomically and invoke `callback(tx)` only once. It must store and replay the returned internal result in the same transaction, and reject same key/different input with 409. Do not wire a fake header-only middleware. Service reapplies read and field policy after replay. Ensure unauthorized users cannot read cached values and storage is restricted and cleaned up by policy.

Sale-only creation and accountant-only confirm/reject are the responsibility of injected `authorize`/`authorizeOrder`; do not infer them from role names. A confirmation requires exact amount equality until policy allows differences. Confirming `bank_disbursement` fails closed unless `applyDisbursement(tx,actor,lockedRequest)` updates the approved loan state and returns true in the same transaction.

Proposed `20261128022000_payment_revision.sql` has not been applied. Reconcile numbering, ETag and schema against other worktrees. Import/export status enums are proposal values from the contract and require business approval. No implicit seed, migration application or deployment. Configure customer/file/event data access with actual permissions before integration; no business rules may be bypassed.

## Refund workflow prepared for isolated testing

The refund workflow is disabled by default (`enableRefundWorkflow` is false). Do not enable it until its migrations have been tested on an isolated PostgreSQL database and the reporting, account balance, audit and concurrency paths have been verified together. The deployed composition root does not enable it.

When explicitly enabled for testing, `refund` is the only supported adjustment type. `internal_allocation` fails closed because no balanced destination-ledger entry exists. A requester creates a `pending` refund only for a confirmed payment; a Manager moves it to `approved` or `rejected` (a rejection requires a decision reason); an Accountant alone settles an approved refund. The source payment confirmation is never changed. The write lock order is `sales_orders` → `payment_requests` → `payment_adjustments`.

Only a `refund` with `status='settled'` reduces confirmed receipts. Reporting calculates from `payment_confirmations.decided_at` and subtracts settled refunds by `payment_adjustments.settled_at`; any legacy settled adjustment without a reliable settlement date requires reconciliation.

Apply `20261128073000_payment_adjustment_workflow.sql` only after `20261128053000_payment_revision.sql` and `20261128072000_one_active_allocation_per_order.sql`, after checking that existing `payment_adjustments` rows satisfy the new constraints. This is a forward-only source change; it does not apply any remote database migration.

The migration deliberately stops if legacy rows contain an unknown type/status or any settled adjustment: the old schema cannot supply a trustworthy settlement timestamp. Inventory these rows on a dedicated copy, reconcile them against evidence, and prepare and test an audited migration that preserves the actual settlement date and accountant before enabling this workflow. Do not infer the settlement date from the update timestamp. Duplicate active allocations must likewise be resolved with an audit trail before adding the unique index.

`node --test tests/payments.test.js` exercises services with fake dependencies, not PostgreSQL or concurrent transactions. `tests/payments-postgres.integration.test.js` is opt-in with `RUN_PAYMENTS_DB_TEST=1` and `PAYMENTS_TEST_DATABASE_URL`, uses rollback and requires a dedicated database with the proposed revision migration already applied. It does not test concurrency. Run database and simultaneous-confirmation tests before mounting or deploying.
