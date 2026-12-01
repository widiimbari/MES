# QA MES Frontend - latest patch

Date: 2026-11-27
Scope: private fixture only; no PIMS, operational DB, deploy, or physical device.

## Result
PASS - `npm.cmd run build`
PASS - `node tests/e2e/engineering-control-and-ux.mjs`

## Acceptance coverage
- Control 3 and 4: legacy values render unsupported/read-only; no active selection; Control 0/1/2 remain active.
- Control 3 save/release: blocked; zero route POST; invalid state focuses the control; release confirmation disabled.
- Control 4: read-only route and work-order views show unsupported status.
- Meter detail `#engineering/models/meter-types?revision=4`: section/card borders, metadata/status, route card/routing, BOM keyboard focus, identity-series rendering path, i18n en/id/zh-CN, dark mode, and 390px no-overflow.
- Build checked 1,956 translation pairs and TypeScript.

## Evidence
- `engineering-control-and-ux-qa.log`
- `tests/e2e/engineering-control-and-ux.mjs`
- `apps/portal/src/workflows/EngineeringModel.tsx`
- `apps/portal/src/workflows/engineering-model.css`

Warnings: Vite reports existing `use client` module-directive and chunk-size warnings; build still succeeds. Screen reader, real device, and operational deployment were not tested.
