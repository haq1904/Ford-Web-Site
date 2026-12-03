# API tests against the deployed website

These tests call the configured **remote HTTPS production origin** directly; they never start a local web app or database. They are separate from the repository's ordinary `npm test`. No production request is made during import or by default. The live suite runs only when `PMF_RUN_API=1`.

## Setup

1. Confirm the deployed website's actual HTTPS origin, deployed version, target database and permissions. Ensure test identities are dedicated to test data. Do not assume that a workspace commit is deployed.
2. Prepare a JSON file outside Git for this run. Use distinct dedicated test vehicles for each scenario. Their `note` field must already include the **exact runId**, status must be `available`, and variant/color must match; the suite reads each vehicle before it takes a hold. Example:

   ```json
   {
     "runId": "TEST-20261201-API01",
     "variantId": "00000000-0000-4000-8000-000000000001",
     "colorId": "00000000-0000-4000-8000-000000000002",
     "availableVehicleId": "00000000-0000-4000-8000-000000000003",
     "refundVehicleId": "00000000-0000-4000-8000-000000000004",
     "queueVehicleId": "00000000-0000-4000-8000-000000000005",
     "loanVehicleId": "00000000-0000-4000-8000-000000000006",
     "approvedLoanVehicleId": "00000000-0000-4000-8000-000000000007",
     "timeoutVehicleId": "00000000-0000-4000-8000-000000000008",
     "rejectAccountantVehicleId": "00000000-0000-4000-8000-000000000009",
     "rejectAdminVehicleId": "00000000-0000-4000-8000-00000000000a",
     "rejectManagerVehicleId": "00000000-0000-4000-8000-00000000000b",
     "queueDedicated": true
   }
   ```

   Replace all UUIDs. Never use a real customer's vehicle or a shared/live order. `queueDedicated=true` is an explicit declaration that this variant and color are reserved exclusively for testing; a queue preflight also requires zero existing orders before creating test orders and exactly the two new test orders before proposing. That does not eliminate another writer arriving after the preflight; do not run the queue case unless the configuration is dedicated for the full run. Separate vehicle IDs are enforced. IDs absent from the JSON skip the matching scenario; their status is **SKIP**, not PASS.
3. Set in the shell/secret manager: `PMF_BASE_URL`, `PMF_FIXTURES_PATH`, and `PMF_SALE_USERNAME/PASSWORD`, `PMF_ACCOUNTANT_USERNAME/PASSWORD`, `PMF_ADMIN_USERNAME/PASSWORD`, `PMF_MANAGER_USERNAME/PASSWORD`. Optional `PMF_SALE_B_USERNAME/PASSWORD` enables the two-Sale hold check. `PMF_REGISTRATION_USERNAME/PASSWORD` is needed before the full available-vehicle/handover case starts; `PMF_REGISTRATION_B_USERNAME/PASSWORD` enables the additional unassigned-user scope check. Accounts must be distinct and have the expected role. Do not commit credentials, cookies, response bodies or auth state.
4. Use Node.js 24–26. Set `PMF_RUN_API=1`. By default the suite only logs in, checks the session and unauthenticated access, then logs out. This still creates and revokes authentication sessions on production; it does not create business records. To allow test business records set `PMF_ALLOW_WRITES=1`. To additionally simulate confirmed payments, invoices, refunds and handover records set `PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1`. Those operations **write financial and business states in the real production database** but do not initiate real bank transfers. Only use explicit TEST fixtures and images/PDFs containing no real customer or signature. Separate HTTP sessions isolate roles.

PowerShell example after setting the environment variables and creating the fixture file:

```powershell
$env:PMF_RUN_API='1'
node --test tests-production/api/production.test.js
```

The cases requiring writes and simulated financial state are skipped until their corresponding flags are set. To include the 30-minute deadline case also set `PMF_RUN_30_MINUTE_TEST=1`; it waits real time based on server time. Reading the hold can itself expire it, so this case **does not prove an unattended worker is running**. Logout revokes only sessions created by this test; there is no cleanup/reset/deletion of created business records. IDs of test records are printed with the runId for an operator to inventory. Re-runs need a fresh runId and fresh TEST fixtures.

## Coverage and limitations

- Read-only: login and current session; unauthenticated orders access.
- If `raceVehicleId` and a distinct `SALE_B` are supplied, two sessions issue simultaneous hold requests to the same tagged vehicle; check the resulting active claim with MCP DB separately.
- Refusal of a bank loan is confirmed by the accountant; a Sale attempt must be denied. For registration, only the assigned registration user may update the result; Sale and a second, unassigned registration user are checked separately when configured. Obtain each role's own ETag before its write.
- Available vehicle: hold, optional second Sale denial, signed test scan and template, approval order, edit lock, single confirmed deposit, invoice and, if configured, registration + signed handover + lock.
- Four contract combinations; independent soft deletion + director approval + refund; FIFO and allocation exception; loan rejection; loan notice versus actual disbursement; accountant/admin/director rejection with required reason, vehicle release and idempotent replay; optional 30-minute expiry after read.
- The waiting-queue case additionally covers procurement approval independently of the customer order and rejection of a normal proposal with FIFO preserved. The B04/B05 subtest optionally accepts `importXlsxPath`, `importVariantId`, `importColorId` and `importQueueDedicated: true` in the fixture JSON. The variant/color must be exclusively reserved for this subtest and differ from the general `variantId`/`colorId`. Prepare an XLSX workbook with exactly one `Sẵn` row, a unique operator-supplied authorized test VIN, and both internal code and note containing the exact run ID. The workbook is provided as an input on the client, not uploaded until the isolated queue and unused VIN/code preflight passes. The test uploads it, verifies preview does not add stock, tests an invalid Excel preview and blocked commit, creates two waiting orders, commits, verifies duplicate import and idempotent replay, then checks FIFO automatic proposal, vehicle lock, admin allocation and separate manager order approval. Both write flags are required. These actions create test orders, files, finance confirmations, vehicle, proposal and allocation in the deployed database. Missing input is SKIP, not PASS. Do not generate a fake VIN or include real customer data; ensure the supplied workbook is authorized for this purpose and not committed.
- The optional B09 partial subtest also needs `changeVariantId`, `changeColorId` and `changeQueueDedicated: true` in the fixture JSON. It verifies an order that is still waiting after **only step 1 approval**, soft-deletion, refund, creation of a different configuration and a new queue position. The changed pair must have its own empty, exclusively reserved queue. This does not establish the Word scenario where a waiting order has all three approvals; the current step-2 hook requires an allocation, so that separate scenario remains unresolved.
- B09 also has a separate attempt against the three-step requirement. Supply `threeStepVariantId`, `threeStepColorId`, `threeStepQueueDedicated: true` for a separate empty queue; a 422 blocking the prerequisite is reported as BLOCKED/SKIP, not a successful three-step case. B02's other-color isolation uses `otherColorId` and `otherColorQueueDedicated: true` for a second empty test queue on the same variant. The complete available-vehicle scenario also checks C02 fees, A03 draft/hold ownership, CSRF and ETag conflicts; that scenario needs the REGISTRATION account as well as the dedicated vehicle and both write flags.
- A04 compares the generated contract snapshot with the order/customer and tests that the API rejects attempts to replace clauses and snapshots. E03 validates recipient, event and refusal reason, with UI deep-link cases in the Playwright suite. These checks do not substitute for a deployed run or verify real-world signatures or payments.
- The financed-order test includes C08: after simulated disbursement and issuance, a manager-approved deletion leads to a refund containing deposit, customer equity and disbursement; accountant settlement is simulated. The refund case C05 checks the full sum of deposit plus an extra payment. Actual external transfers remain outside automation.
- The scripts do not transfer money, issue real external bank/Ford transactions, or send messages to third parties. They **do** create financial confirmations and other production records marked TEST. No real signatures, customer data, or bank documents should be used.
- Not fully automated: multi-connection SQL races and timeout/approval race, all notification/audit verification, responsive UI, unknown business rules and unattended worker behavior. `SKIP` and failures must be included in the report; an API PASS does not prove the UI works or production races are safe. Rejection cases intentionally leave cancelled TEST orders with simulated confirmed receipts; request a separate test refund if needed, never claim real funds were returned.
- The current API paths and template codes come from workspace code, which may differ from deployed production. The suite intentionally fails when expected functionality is missing instead of claiming success based on local code.

For this task, do not run application or database tests locally; test only the configured deployed HTTPS site and the Supabase project requested by the owner. Trace only status/error codes and test IDs; never include cookies, passwords, CSRF values, customer details or file contents in logs.

## Additional submitted-order and handover gate scenarios

`edge-cases.test.js` is a separate live suite. For A05/E08, `PMF_API_EDIT_SUBMITTED_ORDER_ID` must identify a TEST-tagged order belonging to the configured Sale, already submitted with all three steps pending. The test edits its note and tests a stale ETag; use a new isolated order on each run.

For D05, prepare JSON outside Git using `tests-production/handover-gates.example.json`, set `PMF_API_HANDOVER_GATES_PATH` to its path and match the JSON `runId` with `PMF_RUN_ID`. Each named case must use a different tagged TEST order and corresponding handover. The named condition is the one deliberately missing, with all other prerequisites prepared and verified by MCP. `unpaid`, `surcharge`, `inspection`, `plate`, and `registrationFile` also require a signed TEST handover document belonging to that order; `signedDocument` must have no signed handover document. Sale must own each order. Both flags `PMF_RUN_API=1` and `PMF_ALLOW_WRITES=1` are required: these cases attempt the real completion API and must only run on isolated fixtures with no competing writer. Readiness and recorded order state are checked, but some readiness categories group several conditions: use MCP evidence to verify the specific missing plate/file or fee. Missing fixture cases SKIP and are not PASS.

Run on the configured deployed HTTPS target only:

```powershell
node --env-file=.env.production-test --test tests-production/api/edge-cases.test.js
```
