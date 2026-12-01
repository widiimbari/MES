# MES parity slice trace follow-up

Date: 2026-11-27
Scope: private/synthetic fixtures only. No PIMS live, operational DB, device, secret, or deploy.

| Slice | Status | Evidence | Trace boundary |
|---|---|---|---|
| 3800 picker + copy snapshot | PASS | `function-plan-3800-preview-qa.log`; `tests/e2e/function-plan-3800-preview.mjs` | Chromium -> portal fixture/API mock; 117-code picker, read-only preview, unsupported notice, copy warning, responsive dialog. Not Rust/PG connected. |
| Metadata 0039 inheritance | PASS (prior private PG) | `tests/e2e/artifacts/function-plan-p2-20261127-134803/runner.log`; `function-plan-runtime-metadata.py/.sql` | Rust/API + PostgreSQL evidence for metadata inheritance, repeated IDs, raw WAITTIME 0025, new-row defaults. Browser is not connected in this artifact. |
| source_item_id + group/index ordering | PASS | `engineering-control-and-ux-0040-qa.log`; `engineering-control-and-ux.mjs` | Chromium -> portal fixture/API mock; numeric row_id ordering while displaying distinct source_id/source_item_id and 0040 round-trip. Not Rust/PG connected. |
| 409 retry | PASS | `engineering-control-and-ux-0040-qa.log`; `engineering-control-and-ux.mjs` | Chromium -> portal fixture/API mock; GET-only recovery, draft preservation, retry save. Not Rust/PG connected. |
| pinned WO authority | PASS | `engineering-control-and-ux-0040-qa.log`; `engineering-control-and-ux.mjs` | Chromium -> portal fixture/API mock; route_version_id/model_revision_id primary, unallocated state, explicit register fallback. Not Rust/PG connected. |
| One unified browser -> portal -> Rust -> PostgreSQL trace | PARTIAL/BLOCKED | `engineering-qa-coverage-follow-up-20261127.md`; `tests/e2e/artifacts/function-plan-p2-20261127-134803/mes-core-restart.err.log` | Existing planqa cluster was rejected by current binary due migration-history/checksum mismatch; fresh core PG fixture has no demo engineering seed. No single-chain claim. |

## Commands

- `node --test tests/e2e/function-plan-3800-preview.mjs`
- `node tests/e2e/engineering-control-and-ux.mjs`
- `python tests/e2e/core-postgres.py services/runtime/target/release/mes-core.exe --postgres-bin "C:/Program Files/PostgreSQL/18/bin"`
- Prior private metadata command: `python tests/e2e/function-plan-runtime-metadata.py <writer-origin>`

## Unblock

Prepare a fresh planning-to-delivery PostgreSQL fixture seeded through migration 0040, start matching `mes-core` writer/read-only origins, then rerun the browser contract fixture against those origins and capture one combined request/DB evidence bundle.
