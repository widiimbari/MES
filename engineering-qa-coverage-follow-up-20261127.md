# QA coverage follow-up - Engineering

Date: 2026-11-27
Scope: local/private fixtures only. No source, migration, operational DB, PIMS, device, or deploy changed.

## Matrix

| Area | Status | Evidence | Boundary / finding |
|---|---|---|---|
| Desktop/simulator audit | PASS | `desktop-simulator-qa-no-browser.log`; `tests/e2e/artifacts/20261127-184223-74841f/` | Installer, STS allocation/Luhn, conflict, REFUSED, offline queue/restart, replay, PASS/NG gate, origin guard, uninstall all passed. This is not MES-web acceptance. |
| Command preview / opening 454 follow-up | PASS (simulator) | `engineering-command-preview-qa.log`; `tests/e2e/engineering-command-preview.py` | Private `planqa` replay passed 25-command IEC and 3-command DLMS encrypted cases; unsupported protocol, invalid execution-way, adapter mismatch, stop/failure paths were exercised. No physical device. |
| Browser portal in installed simulator | PARTIAL | `desktop-simulator-qa.log`; `tests/e2e/artifacts/20261127-184050-c578de/` | Installer placement passed; portal fixture timed out waiting for `#mes-language`. Browser/portal portion not accepted. |
| Fresh PostgreSQL core regression | BLOCKED | `core-postgres-qa.log`; transient `tests/e2e/artifacts/core-*` | Fixture stopped at `0035_production_order_drafts.sql` because seeded rows violate the new draft-shape constraint; no product conclusion. |
| Existing Function Plan metadata PG fixture | PASS (prior private evidence) | `tests/e2e/artifacts/function-plan-p2-20261127-134803/runner.log` | Metadata inheritance, repeated command IDs, raw WAITTIME `0025`, and new-row defaults passed. |
| Unified Chromium -> API -> PostgreSQL trace | PARTIAL/BLOCKED | `tests/e2e/artifacts/function-plan-p2-20261127-134803/qa-restart.log`; `mes-core-restart.err.log` | Cluster contains `planqa` and historical rows, but latest binary refused startup: migration history checksum differs. Therefore no single fresh end-to-end trace can be claimed. |

## Limits

- No physical station, PLC, scanner, PIMS, operational DB, or deployment tested.
- `tests/e2e/function-plan-wo.py` was not used as web acceptance; it was not run.
- The browser fixture failure and PostgreSQL fixture blockers need environment/fixture repair before unified acceptance can be rerun.
