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

Not authorized by this change. A later rollout must first reconcile the production catalog with the existing custom-section migration `20261020141737_custom_visit_sections.sql`, then apply `20261207104654_clinical_backend_hardening.sql` and rerun the contract preflight before deploying the client. Never replay the full isolated foundation or install the preview capability gateway in production. No automatic migration or production deploy is configured here.

Hosted verification on the isolated project also returned `PASS_ROLLED_BACK` for retry identity, changed-payload conflict, custom save/read/register and all three audit actors. The transaction left no fixture user, patient, workspace or receipt behind. Script: `docs/sql/clinical-preview-smoke.sql`.
