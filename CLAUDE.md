# Courtyard

Browser tower-defense specimen. Spec: `docs/COURTYARD_BRIEF_v2.md`. Design: `docs/ARCHITECTURE.md`. Diagnostics: `docs/DIAGNOSTICS.md`. Status: `docs/CHECKLIST.md`.

## Commands
- `npm run dev`, `npm run check` (types, lint, unit tests, build), `npm run test:e2e` (needs a build)
- `npm run -s probe -- flank --invariants` runs the simulation headless and prints JSON; `--help` lists the rest. Use it before reaching for screenshots.
- One browser: `npm run test:e2e -- --project=webkit-tablet`
- Test the live site: `COURTYARD_URL=https://henry-filgueiras.github.io/courtyard/ npm run test:e2e`

## Invariants
- `evaluateGate` in `src/sim/world.ts` is the only firing decision; UI reads `unit.gate` and never recomputes it.
- Explanations quote evidence recorded through `Probe` during the decision. Never recompute one afterward, and never let a rule read the probe or an event.
- A `Frame` is a picture. To rebuild a state, replay its recipe from tick 0.
- Match entities between runs by role (`Roster`), never by id: one extra projectile renumbers every later enemy.
- `worldDigest` lists state by hand. Leave labels out of it, or old recipes stop verifying.
- Drag is one calculation, `src/sim/field.ts`. Overlaps take the strongest and never multiply. `motion`, `blocker` and `late` are labels: outside the digest, never read by a rule.
- Before crediting or blaming a well for a result, compare it with a barricade in the same cell. The Field Study claims are tested that way; recheck them when retuning.
- No hidden firing delays. No rule may mention another weapon by name.
- `src/sim` and `src/random` stay free of DOM, clocks and `Math.random` (lint enforces it).
- Random draws use `uniform(...identity)`; decorative draws use a `'decor'` identity.
- The Conspirator changes dependence only. Never touch `BASELINE` marginals per rho.
- Constants live in `src/sim/config.ts`. Bump `SIM_VERSION` when rules change; tuning is hashed automatically.
- Retuning? The combat tests check that the default layout wins *because of* its Rattlers.
- Regenerate everything in `docs/examples` (commands in `docs/DIAGNOSTICS.md`) when rules or tuning change; tests replay it. Leave `tests/fixtures` alone: it holds recordings from older versions.
- `STILL_PLAYED` in `src/sim/recipe.ts` promises that version 3 recipes play the same. Remove it with the first change that breaks that.
- `src/sim` must stay erasable TypeScript (no parameter properties or enums), because the probe runs it directly in Node.
- TypeScript stays on 6.x until typescript-eslint supports 7.

## Deploy
Push to `main`. `.github/workflows/ci.yml` checks, tests and publishes. Confirm the build id in the Run panel matches the commit.
