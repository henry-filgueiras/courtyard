# Courtyard

Browser tower-defense specimen. Spec: `docs/COURTYARD_BRIEF_v2.md`. Design: `docs/ARCHITECTURE.md`. Status: `docs/CHECKLIST.md`.

## Commands
- `npm run dev`, `npm run check` (types, lint, unit tests, build), `npm run test:e2e` (needs a build)
- One browser: `npm run test:e2e -- --project=webkit-tablet`
- Test the live site: `COURTYARD_URL=https://henry-filgueiras.github.io/courtyard/ npm run test:e2e`

## Invariants
- `evaluateGate` in `src/sim/world.ts` is the only firing decision; UI reads `unit.gate` and never recomputes it.
- No hidden firing delays. No rule may mention another weapon by name.
- `src/sim` and `src/random` stay free of DOM, clocks and `Math.random` (lint enforces it).
- Random draws use `uniform(...identity)`; decorative draws use a `'decor'` identity.
- The Conspirator changes dependence only. Never touch `BASELINE` marginals per rho.
- Constants live in `src/sim/config.ts`. Bump `SIM_VERSION` when rules change; tuning is hashed automatically.
- Retuning? The combat tests check that the default layout wins *because of* its Rattlers.
- TypeScript stays on 6.x until typescript-eslint supports 7.

## Deploy
Push to `main`. `.github/workflows/ci.yml` checks, tests and publishes. Confirm the build id in the Run panel matches the commit.
