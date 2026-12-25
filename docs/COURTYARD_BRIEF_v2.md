# COURTYARD v2 — build, play, and publish

## Opening brief

Build a beautiful, playable browser prototype of an experimental tower-defense game. The pleasure is arranging locally competent machinery, then recognizing how its behavior combines into tactics. The player should discover useful arrangements we did not explicitly encode.

The battlefield is a dark, crisp vector instrument: a futuristic damage-control terminal that happens to be a game. Light exposes real operation. A fully charged cannon waits because armor obstructs its shot; the shield rotates; the obstruction indicator clears and the cannon fires immediately. Watching should teach the player how the machinery works.

You have creative ownership of composition, interaction, procedural animation, and tuning. Be ambitious about the quality of this small experience. Keep its causal rules exact and inspectable. We want an enjoyable executable specimen, not a slide deck, framework, or collection of disconnected features.

This is the complete v2 brief and supersedes the earlier brief and kickoff. Implement, create the public GitHub repository, and deploy a working GitHub Pages site. Repository creation, commits, pushes, Pages configuration, and site publication are explicitly authorized. Deliver a verified playable URL for iPad, not merely instructions for a future deployment.

Implement in stages, leaving the app runnable after each. Continue without stopping for routine implementation or publication approvals within this scope. If a genuine authentication or account-ownership blocker requires the user, state the exact blocker and continue independent local work. Preserve any existing project instructions and unrelated work.

## 0. Repository, toolchain, and working agreement

### Authorized destination

Use `gh auth status` and `gh api user` to identify the authenticated personal account. Create a PUBLIC repository named `courtyard` under that account using `gh`, in a dedicated local project directory. Do not infer account ownership from a remembered username. If that repository already exists, inspect it: resume it if it is this project; stop only the conflicting repository operation if it is unrelated. Do not overwrite another project, change existing visibility, force-push, or delete remote history.

Commit meaningful working milestones. Enable GitHub Pages with GitHub Actions as its publishing source; use `gh api` where supported. No paid hosting, external backend, or custom domain is needed. The repository and deployed app should both be publicly accessible without sign-in. Check authentication and account identity early so setup problems do not arrive at the end.

### Default stack

For a new repository, use Vite + strict TypeScript + SVG, with ordinary HTML/CSS controls. Prefer a small direct DOM/SVG implementation; a UI framework is optional only if it reduces complexity. Keep the simulation framework-independent and runnable in Node for tests.

Use npm with a committed lockfile. Select a currently supported Node LTS version compatible with the chosen dependencies, record it in `.nvmrc` and `package.json` engines, and use the same version in CI. Choose stable compatible package versions at setup rather than copying stale version numbers from this document.

Suggested development tools: Vitest for headless simulation/math tests and Playwright for a few browser interaction smoke tests. Avoid introducing a plugin system, ECS framework, monorepo, custom bundler, or code generation pipeline.

Provide scripts with these roles:

| Script | Purpose |
| --- | --- |
| `npm run dev` | Local development |
| `npm run typecheck` | Strict TypeScript check |
| `npm run lint` | Small useful lint configuration |
| `npm test` | Non-watching deterministic unit tests |
| `npm run build` | Production static output in dist/ |
| `npm run preview` | Serve the built output for local checks |
| `npm run test:e2e` | Focused browser smoke tests against the build |
| `npm run check` | Typecheck, lint, unit tests, and production build |

Install browser test binaries explicitly in CI. Use `npm ci` in reproducible clean builds. Keep test output concise; expand failure details when needed.

### Small, legible structure

Suggested boundaries; combine tiny modules instead of manufacturing boilerplate:

| Location | Responsibility |
| --- | --- |
| `src/sim/` | Fixed-step world, geometry, weapons, threat, commands, events |
| `src/random/` | Stable random identities, distributions, copula sampling |
| `src/render/` | SVG objects, event effects, interpolation, visual vocabulary |
| `src/ui/` | Controls, touch input, inspector, lab and replay panels |
| `src/scenarios/` | Typed configuration, default layouts, challenge presets |
| `tests/` | Deterministic scenarios and focused browser checks |
| `docs/` | This brief, concise architecture and known limits |

Separate authoritative state, derived firing eligibility, presentation state, and user commands. Use one source of truth for gameplay constants. Keep geometry tests independent of DOM layout. Use serializable data for configurations and command logs; don't turn the whole application into an event-sourcing framework.

Create a short root `CLAUDE.md` with exact commands, core invariants, deployment steps, and where to resume. Keep it compact. Maintain a short implementation checklist with honest status; don't rewrite lengthy plans every turn. Debug overlays belong behind an inspector toggle.

## 0A. iPad ergonomics and fast feedback

Design for a landscape tablet viewport around 1024 x 768 CSS pixels as well as larger desktops. Portrait must remain usable with rearranged controls; it may recommend landscape without trapping the user behind an orientation gate. Respect safe-area insets and changing browser chrome. The battlefield should get most of the screen.

Use Pointer Events and pointer capture for gestures; handle pointer cancellation. Convert input coordinates through the actual rendered board transform so resize, letterboxing, and browser scaling do not misplace buildings. Essential controls should have approximately 44 CSS-pixel touch targets even if their visible glyphs are smaller.

Tap to select, then tap a destination is a first-class placement/relocation path; dragging can be optional. Show a ghost, price, and valid/invalid placement reason before spending. Selection alone never spends or moves. Put cancel and rotate controls in reach; no right-click, keyboard, or hover is required. Limit touch-action restrictions to the interaction surface, not the entire document. Panels should scroll normally.

Use real HTML buttons with accessible names and visible focus. Keep keyboard shortcuts discoverable in a compact help panel, ignore them while typing in inputs, and route keyboard and touch actions through the same command functions. Do not build a full visual keyboard for v1.

A small onboarding strip can explain: arrange, start, inspect. Start with a working arrangement and offer a one-tap reset to that layout. In planning mode provide undo/redo for layout edits. Live actions remain tick-stamped operations, not free undo of combat.

Version and autosave preferences and the last planned layout in local storage. Handle unavailable storage and malformed or old saved data gracefully; keep a visible restore-default-layout option. Resetting the battle should not silently destroy the player's saved design.

On tab backgrounding or device sleep, automatically pause and clear accumulated wall-time debt. Returning must not fast-forward through a lost battle; show an explicit Resume action. Separate UI time from simulated time. Pause and slow motion remain truthful.

Bound replay history, effects, and diagnostic batch sizes. Reuse SVG nodes; avoid rebuilding the entire DOM or expensive filter stacks each frame. Reduce cosmetic effects before changing simulation semantics. Aim for smooth 60 Hz presentation at the default encounter, but measure and report the actual test environment rather than promising hardware performance you cannot verify.

Add a compact build identifier and a 'Copy run details' action: seed, layout/config version, current tick, personality setting, and reproduction recipe. Offer JSON download/import plus a selectable-text fallback when clipboard or file APIs are unavailable. Validate imported size, schema, finite values, counts, and version before use; never execute imported text.

Use a query parameter for a seed or named preset if helpful; keep arbitrary user layouts in explicit exports initially. No account system, analytics, service worker, offline-install flow, or external font request is needed for v1. Avoid a service worker's stale-build complications while iterating rapidly.

## 1. Experience and scope

Working title: COURTYARD. A temporary name is fine; don't spend time on branding.

The first screen should contain a functioning, attractive courtyard defense, already arranged to demonstrate a real flank opportunity. One action starts combat. Offer reset, pause, single-step, slow motion, and a concise way to edit the layout. Make mouse and touch interactions work; iPad landscape is an important target. No hover-only essential controls.

The player defends a northern exit against enemies entering from the south. A compact budget buys Rattlers, Lances, and low barricades. Start with a good example layout, then let the player rearrange it. Include a repeatable short challenge with clear victory/loss conditions and a sandbox preset. Budget, health, wave size, and prices are tunable design choices, not sacred numbers.

During combat, relocation is possible but takes visible simulation time; the unit is unavailable while moving. Pausing allows planning, not instantaneous teleportation. Queued placement or relocation previews must distinguish current from future positions. Do not reward manual target clicking or repeated ability activation. Routine targeting is autonomous.

Keep the initial map small. Choose a simple, explicit movement/placement model. Walls block sight and fire. For the first version, maintain at least one enemy route and visibly reject placements that would seal it; a general siege/path-demolition system is not required. Barricades can make protected positions and change routes. Do not add an economy tree, terrain simulation, campaign, online multiplayer, or logistics network yet.

## 2. Combat from general rules

### Shared capabilities

Weapons use generic properties: range, traverse speed, damage, firing cadence, charge/reload, shot geometry, and target scoring. Shared collision and visibility routines determine what can be hit. A weapon does not inspect the class name of a neighboring weapon to unlock a tactic.

### Rattler

A short-to-medium-range automatic weapon that sustains modest fire. Repeated incoming fire creates enemy threat/attention even when a shield absorbs the damage. Its ammunition/feed animation follows actual firing cadence. Use real moving projectiles or a clearly documented immediate-hit representation; if projectiles travel, collision must account for movement between ticks.

### Lance

A powerful slow-recharging precision weapon. Use an immediate ray-based hit for this prototype, so the first opening has an unambiguous firing time. The visible beam is the aftermath of that resolved shot, not a delayed second damage event.

The Lance tracks worthwhile targets, charges, and fires as soon as all constraints are satisfied: alive and deployed, charged, in range, sufficiently aligned, and a sufficiently damaging unobstructed shot. Armor can make a shot unworthy. It may choose another exposed target rather than fixate on one shield.

Do not add a secret anticipation delay. If you choose a visible windup mechanic later, implement it as an explicit state and justify why it improves play. The default has none beyond aiming and charging.

### Shield carrier

An enemy body with a directional shield of finite angular width and physical turning speed. Draw its blocking footprint faithfully. The front plate absorbs or strongly mitigates shots that actually intersect it; other approaches expose the body.

Maintain recent threat by attacker or direction. Contributions decay over simulation time. The carrier chooses a threatening direction using a modest switching threshold to avoid jitter, then rotates physically toward it. Damage, blocked impacts, and weapon pressure may have tunable generic weights. Do not encode 'turn toward Rattler so Lance can shoot.'

Bodies continue toward the protected exit. Shield rotation is independent of walking direction. Make travel, aiming, and shield turning readable.

### Required emergence

With suitable tuning, a sustained weapon on the west can attract the shield, exposing the east side to a precision weapon. Moving both weapons to the same side should remove that geometric advantage. Both outcomes must follow from the same rules.

Allow additional arrangements to work. An enemy passing a corner, an already-aimed cannon, or two independent firing lanes may create opportunities. Do not make one reference composition the only valid solution.

## 3. Temporal truth

Use a deterministic simulation with a fixed step; 120 Hz is a reasonable starting choice if performance permits. Keep rendering separate. Document update order, including movement, shield orientation, threat updates, aiming, firing, collision, and event emission. Handle same-tick conflicts consistently.

Authoritative firing eligibility and the HUD's explanation must come from the same predicate/results, not duplicate approximations. A charged, aligned Lance fires on the first simulation tick at which its shot clears the shield. The red hold marker clears on that tick. There is no extra 'opening acknowledged' beat.

If the shield clears while the barrel is still turning, the shield marker clears but the visible aiming motion continues until alignment permits fire. If the gun is empty, its charge gauge explains that independently.

Interpolate visuals carefully: never display a future shield pose alongside an old obstruction marker. Keep critical geometry, shot events, and eligibility indicators on a coherent visual timeline. Cosmetic recoil must not secretly move authoritative aim.

Pause freezes simulation-driven animation; slow motion slows it consistently. Reset with the same seed and tick-stamped commands reproduces outcomes in the supported runtime. Do not promise cross-platform bit-for-bit determinism without verifying it. Record a simulation/configuration version with replays.

## 4. Art and procedural motion

Use a flat, top-down orthographic courtyard with a subtle construction grid. Near-black navy ground; ice-cyan friendly machinery and information; amber enemies and active fire; coral red reserved for a small localized obstruction signal. Use shape and motion as well as color.

Prefer SVG for this scale: crisp paths, reusable symbols, masks, and economical procedural effects. A high-DPI Canvas implementation is acceptable if it materially improves performance and preserves the look. Do not build two renderers. Avoid a heavy engine unless the repository already depends on one.

Draw everything procedurally. No raster screenshot as the battlefield, generated GIF as gameplay, external art dependency, or baked animation sequence. Use simulation state, deterministic events, and simulation time to drive the visuals. Separate decorative random streams from gameplay.

Visual vocabulary:

| State or event | Expression |
| --- | --- |
| Charge stored | Filled segments integrated into a capacitor; full is unambiguously full |
| Charging | Energy packets move toward storage; fill tracks actual progress |
| Aiming | Actual barrel traverse and a restrained target guide |
| Shield blocks a selected shot | Small upright coral open-palm icon at the blocking point, not a red wash over the gun |
| Shield ceases blocking | Hand disappears immediately; no stale warning |
| Shot fires | Brief sharp emission, actual path/impact, immediate capacitor drain, restrained recoil |
| Reloading | Empty-to-full progress with no misleading 'ready' glow |
| Threat draws shield attention | Localized emphasis and visible armor rotation |
| Relocating | Explicit unavailable state and destination preview |

The hand means a local temporary hold, not an alarm demanding repair. Keep it steady or gently modulated; do not aggressively blink yellow/red. Its automatic disappearance and the ensuing shot should teach its meaning. Avoid a global pause glyph on a locally waiting gun unless testing shows it helps.

Distinguish faint aim guides from actual projectiles and beams. Don't pulse everything idly. Draw charge and feed motion from quantities and events, not independent decorative loops. Use a few line-weight tiers, restrained glow, strong negative space, and clear silhouettes. Walls and grid should not outshine the decision being made.

Functional battlefield reading should work without text labels. Controls, optional inspection, onboarding, and accessibility may use plain language. In inspector mode expose why a selected weapon is not firing. Essential interactions must not require recognizing an unfamiliar icon unaided. Provide reduced-motion treatment; no full-screen flashes. Keep this first build silent.

## 5. Conspirator: a separate experiment within the same app

After combat works, add a compact Probability Lab or experimental mode. This is a real dependence experiment, not a difficulty slider or an AI director secretly choosing failures.

At assault initialization sample a fixed tuple of parameters, even if some go unused in combat:

1. Power-supply recharge duration used for that assault.
2. Enemy formation marching speed.
3. Enemy count.

Example baseline distributions: a normal recharge duration with mean 2 s and standard deviation 0.3 s, explicitly truncated to [1, 3] s; uniform marching speed on a suitable positive interval; Poisson count with mean 4. Truncation is part of the declared baseline, not an after-the-fact clamp. Preserve the zero-enemy Poisson outcome or explicitly declare a different baseline; do not silently force at least one. The normal gameplay challenge may use separate fixed encounter counts.

For each assault draw H ~ Normal(0,1). For each tuple entry draw independent epsilon_i ~ Normal(0,1), then:

    z_i = sqrt(rho) * H + sqrt(1-rho) * epsilon_i
    u_i = standardNormalCDF(z_i)
    x_i = requestedDistributionQuantile(u_i)

rho=0 means independent; rho=1 means a shared percentile; intermediate settings give softer dependence. Each z_i remains standard normal, so each u_i is uniform and each x_i preserves its declared marginal distribution. For discrete quantiles use the generalized inverse CDF. rho describes latent Gaussian dependence, not necessarily Pearson correlation between final values or game difficulty.

Do not condition on player health, inspect another sampled outcome, reroll until a dramatic result occurs, or use outcome-specific branches. The systems share an encounter influence, not knowledge of the desired story. High values may help one side and hurt another; the personality has no inherent knowledge of luck.

Use stable seed/request identities: run seed, assault index, purpose, and entity or fixed tuple slot. Adding an unrelated cosmetic draw must not reshuffle combat. Keep underlying H and epsilon values paired when comparing rho settings. Apply personality changes at reset or the next assault, not by rewriting attributes halfway through a fight.

The lab shows the same layout under independent and conspiring conditions, selectable rather than necessarily simultaneous. Include a compact batch diagnostic (for example 5,000 fixed assault tuples): comparable marginal histograms, a recharge-versus-speed scatterplot, and joint upper-tail frequencies. Generated SVG or canvas charts are fine. Matching distributions means statistical agreement, not identical finite histograms.

Keep statistical sampling independent of combat survival, early termination, and how many reloads happened. Otherwise selection and unequal request counts can distort the observed marginals. This prototype establishes the fixed-tuple case; continuous probability weather is future work.

Reference for the construction: https://www.tensorflow.org/probability/examples/Gaussian_Copula . No TensorFlow dependency is required.

## 6. Replay and inspection

Provide a bounded recent-combat replay or scrubber, with pause and tick stepping. For a small world, a short ring buffer of snapshots plus events is acceptable; don't invent a general time-travel framework.

Show the actual shield footprint, aim, charge, selected target, and current gating reason when inspecting. A shot event should record its source, target, tick, and impact. Read-only replay is sufficient: no branching replay editor required.

Support export/import of a small scenario or run recipe with seed, configuration version, initial layout, personality, and tick-stamped player actions. Report version incompatibility clearly. This lets Henry bring back concrete specimens instead of vague failure reports.

## 7. Build order and checks

1. Deterministic combat core and an attractive runnable default scene. Establish real flanking and the first-clear-tick shot.
2. Editing, budget/challenge loop, touch controls, relocation, and meaningful procedural animation.
3. Replay/inspection and the Conspirator lab. Polish the integrated result.

These are internal milestones, not permission gates. Keep each stage runnable and prioritize finishing the core over speculative additions. If constrained, leave an excellent playable core and explicitly identify unfinished secondary features.

Meaningful checks:

- Same seed/config/actions reproduce the supported simulation result; rendering frequency does not affect it.
- An unrelated decorative random request does not change gameplay draws.
- Fully charged and aligned: blocked at tick t, clear at t+1 -> fire at t+1, exactly once; marker clears with it.
- Clear shot but unfinished traverse -> no premature shot; obstruction marker is absent while aiming remains visible.
- Actual shield intersections block; an exposed flank can be hit. Geometry tests include boundary angles and moving projectiles if used.
- Same-side and opposite-side layouts produce a genuine tactical difference under the same generic rules.
- Conspirator endpoints and representative intermediate strength preserve marginals within sensible deterministic sample tolerances; joint tails change. Check quantiles against known values and avoid fragile random p-value gates.
- Pause, slow motion, reset, touch editing, and replay retain truthful visual states.

Run the required checks and a production build. Exercise Chromium and WebKit browser smoke tests where available, including a touch-sized viewport. Browser emulation is useful evidence, not proof of physical iPad Safari behavior. Inspect the actual browser experience at desktop and tablet sizes when tools permit; do not claim visual verification you did not perform. Check legibility at ordinary scale, not only while zoomed in. Avoid a test suite consisting of checks that merely restate implementation details.

## 8. Creative freedom and delivery

You may improve silhouettes, framing, input ergonomics, attack effects, map layout, and balance. Surface tensions you discover instead of blindly satisfying a bad assumption. After the baseline works, you may add one small optional mechanic if it composes with existing rules and creates another discoverable arrangement. Keep it removable and explain what it adds. Do not let the extra mechanic displace the core acceptance cases.

Do not build the spotter yet. Independent sensing lets us verify that cooperation genuinely comes from geometry and local behavior. A later spotter can add shared information and a bounded number of connections as a separate spatial-design experiment.

Deliver the deployed playable app and its public repository, concise run/build instructions, tests and their results, a brief architecture note, and a short list of remaining limits. Include one good initial layout and one layout whose failure teaches something. Explain any unplanned tactic you observed, without claiming exhaustive emergence testing.

The central creative test: can the player watch the machinery, infer why it acted, and improve the arrangement without becoming its babysitter? The statistical test: can individually ordinary outcomes feel eerily coordinated without hidden changes to their individual probabilities?

## 9. GitHub Pages delivery: part of completion

Configure Vite's base path for the actual project site: normally `/courtyard/`, or the verified repository name if it differs. Use base-aware asset URLs; do not hardcode assets at the domain root. Avoid history-based client routes that fail on direct refresh; this app can use in-page panels, queries, or hash state.

Use GitHub Actions to validate, build, and publish `dist/`. Run CI on pull requests and pushes; deployment is restricted to the default branch and permitted manual dispatches. A pull request must not deploy over the public app. Use the official Pages configure/upload/deploy actions with compatible current releases, the `github-pages` environment, and an explicit dependency from deployment to successful validation/build. Use read-only contents permission and grant `pages: write` plus `id-token: write` only where needed. Serialize production deployments.

The required CI path includes `npm ci`, `npm run check`, and the focused browser smoke tests. Test the built project with its real subpath, not just the dev server at /. Preserve the last working deployment if validation fails. Commit source, lockfile, and workflow; upload build output as an artifact rather than maintaining a hand-built deployment branch.

Configure Pages through the authenticated GitHub tooling, then push and monitor the actual workflow to completion. Inspect failed job logs and fix routine build, permission-configuration, or asset-path mistakes within the authorized scope. Do not disable required tests to make deployment green. If credentials or account policy block a setting, identify the precise action the user must take; don't claim publication succeeded.

After a successful deployment, retrieve its actual URL from GitHub. Open the published URL when browser tools are available and check: app loads, asset requests succeed, start/pause/reset work, a Lance can fire, and reload at the project URL succeeds. Check that the displayed build identifier matches the intended deployed commit. If browser tools are unavailable, verify what you can through HTTP and state the interaction-testing limit.

Keep a README with the live Play link near the top, local commands, brief controls, and deployment instructions. Finish by reporting:
- Verified playable URL and repository URL.
- What is implemented, with no placeholder features described as complete.
- Checks actually run, including browser engines/viewports and any physical-device testing limit.
- The deployed build/commit identifier.
- A short recommended first experiment and a concise list of known limitations.

Do not stop after writing a workflow or predicting a Pages URL. Publication is finished when the deployment succeeds and the published result has been checked to the extent available.

Official implementation references, checked when this brief was prepared:
- Vite static deployment and project base paths: https://vite.dev/guide/static-deploy
- GitHub Pages custom workflows: https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages
- GitHub Pages publishing source: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site

Use current official action/tool documentation when implementing; version examples on different documentation pages may lag each other. This document specifies behavior rather than freezing dependency versions.
