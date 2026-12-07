# Clinical persistence preview

Branch: `codex/clinical-persistence-hardening`. Production is unchanged.

## Requested behavior

- Existing custom visit sections save, reload, edit and register against the same visit using the existing editors and API.
- Proposal approvals, addenda and corrections record the verified doctor user ID. The workspace remains the ownership scope. Historical audit rows are not rewritten.
- Patient creation binds a persistent operation UUID to a normalized payload within the verified workspace. Lost acknowledgements, refreshes and concurrent retries return the same patient; changed payloads return a conflict. Legitimate namesakes remain possible through the existing review.
- Demographic recovery still expires after 24 hours. An unresolved operation UUID (without demographics) survives until acknowledged success or explicit discard. Successful submissions stay locked during navigation.

## Isolated hosted preview

The new Supabase project `hphxfviibhvdpkogpebw` was provisioned on the confirmed $0 plan. Only this project received the exact main schema and hardening migration. Primary NOIMA Auth is used solely for verified user identity and membership; no clinical data is copied from production.

Branch-scoped Vercel variables route clinical access to an expiring capability gateway in this project. The gateway is fixture infrastructure, not a production authentication design. Its definition in `docs/sql/preview-clinical-gateway.sql` is never a production migration. Raw capability values must not enter source, logs, browser bundles or API responses. The configured capability expires after 14 days.

Unsupported preview APIs are denied before handlers run, including primary-database writes, AI, email, calendar writes and public booking. The existing sign-in and read-only identity checks remain available. No UI markup, styles or content are changed.

## Verification

GitHub Actions runs exact migration and ownership fixtures, a real PostgreSQL service with overlapping requests (including 20 concurrent attempts for one creation), and Greek browser flows using the actual patient form. No local application execution is required. `docs/sql/backend-contract-preflight.sql` checks the required database contracts read-only.

## Later production rollout

Not authorized by this change. A later rollout must first reconcile the production catalog with the existing custom-section migration `20261020141737_custom_visit_sections.sql`, then apply `20261207104654_clinical_backend_hardening.sql` and `20261207152509_coordinated_patient_loading.sql` and rerun the contract preflight before deploying the client. Never replay the full isolated foundation or install the preview capability gateway in production. No automatic migration or production deploy is configured here.

Hosted verification on the isolated project also returned `PASS_ROLLED_BACK` for retry identity, changed-payload conflict, custom save/read/register and all three audit actors. The transaction left no fixture user, patient, workspace or receipt behind. Script: `docs/sql/clinical-preview-smoke.sql`.

## Coordinated patient loading

The patient workspace makes one initial chart request instead of a competing shell and full read. Tab changes and Back/Forward apply after the existing pending-save guard; they do not wait for another chart fetch. An in-flight passive read is reused, explicit mutation refreshes supersede older reads, and unmounted or wrong-patient responses are discarded. Successful full reads have a bounded 30-second freshness window, so returning to a non-record tab can revalidate in the background.

The new owner-checked `demo_patient_bundle_get` RPC returns the same core chart contract in one database round trip. Four independent sources (core chart, prior course, intake list and summary cache) start in parallel. Summary, patient history and previous clinical course use that verified snapshot rather than duplicating passive API calls. Prior-course edits retain recovery/version guards; confirmed saves refresh the shared chart, while cancellation does not trigger a redundant read. Manual summary generation remains explicit, retains the existing prompt, and is not restarted by a parent snapshot update. The runtime validates patient/workspace identity before applying a read.

The account shell retains its first identity gate, reuses verified UI identity for at most 30 seconds during navigation, and rechecks on account hints and browser lifecycle events. Changed-account recovery clearing and reload remain. Every clinical API still independently verifies Auth and workspace membership; the browser cookie never grants access.

The isolated gateway no longer takes the actor provisioning lock on every existing-identity read. Filters, ordering and projections run as native scoped SQL before JSON conversion. Only first-time provisioning coordinates on the actor lock. The preview dashboard is allowed as a read-only isolated operation; other unsupported routes remain denied.

Branch configuration places Vercel functions in Frankfurt alongside the isolated database. Numeric request-local `Server-Timing` reports Auth, membership, handler and database totals without patient content, identities or tokens. No shared clinical response cache is introduced.

## Performance regression coverage

All checks execute in GitHub, using Greek components and disposable fixtures:
- Actual patient workspace under a three-second delayed API: tab presentation under 200 ms, one initial chart request, no competing shell or passive read, stale/history revalidation, wrong-patient cancellation and no clinical writes.
- Actual account boundary: first-load gate, twelve short route transitions sharing one account read, bounded revalidation, and changed-account recovery clearing after a real document reload.
- Actual summary/history components: no duplicate passive reads on focus/polling, one manual generation during a snapshot update, and patient-switch cleanup.
- Real PostgreSQL: overlapping first provisioning, fourteen existing-identity reads while another transaction is open, batch/legacy equivalence, isolation and projection rejection, and a 501-visit chart preserving all 501 custom sections.
- Hosted isolated smoke: same-visit custom save/reload/register, retry identity, all three audit actors, batch chart and read-only dashboard. The whole fixture rolls back.

Synthetic timing budgets are regression guards, not measurements of the user's network. The signed-in Greek hosted preview walkthrough verified registration, all four patient tabs, note acknowledgement, refresh, custom-section refresh and registration into the same completed visit. It used only the isolated fictional patient `c322fe86-5909-430d-8817-35a9a7425f16` and visit `0e8f885e-c294-4c5b-acb2-e7be91e5e941`; a hosted query confirmed one patient, one visit and one custom section. Precise browser performance entries were unavailable through the browser inspection interface, so no live millisecond claim is made.
