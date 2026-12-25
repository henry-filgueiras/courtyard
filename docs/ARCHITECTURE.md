# Architecture

`src/sim` is a pure 120 Hz simulation that runs in Node. `src/random` holds keyed random draws, distributions and the copula. `src/render` draws frames. `src/ui` owns input, panels and time. `src/scenarios` holds encounters and layouts. `src/headless` is the command line around the same simulation. All gameplay constants live in `src/sim/config.ts`.

## One tick

Spawn, walk, decay threat and turn shields, advance relocations, fly projectiles, run weapons, settle the outcome.

Weapons go last so that each gate describes the finished tick. Each gun recharges and turns once, then all waiting guns are evaluated in build order. If a shot hurts something, the remaining guns are evaluated again: a dead body may have been in their way, and a wound changes both what another shot would deliver and how little is worth firing for. The tick ends when a full round of evaluations hurts nothing. Targets are chosen once per tick; only a gun whose target died chooses again.

Player orders apply between ticks and are stamped with the tick they follow.

## Causal contracts

- `evaluateGate` is the only firing decision. The trigger, the palm, the status line and the inspector all read its result.
- `traceShot` is the only answer to "what would this shot do?" Target scoring, gating and firing all use it.
- Guns turn until they are exactly on the bearing, so "aligned" is an equality, and the gated ray is the fired ray.
- `evaluateGate` returns its reading together with the numbers behind it, and `chooseTarget` scores enemies through one `appraise`. A `Probe` passed to `step` receives both as they are made. Explanations quote these; nothing recomputes them later.
- Events are emitted at the moment of the decision, in order, and carry the shot they came from. Transitions are recorded, not states: replaying them gives back every gate, target and shield focus.
- Every tick is captured as an immutable `Frame`. Live play and replay use the same frames and the same renderer. Between ticks, poses ease forward while markers and events wait for their own tick.
- A hold marker sits on the line of the shot it is about, from the gun to the armor in `gate.block`. `render/hands.ts` places the hands from one frame alone, so a scrubbed picture and a live one agree.
- Every effect is a function of an event and the displayed time, so pausing, slowing and scrubbing cannot desynchronize it.

## Rules worth knowing

- Threat is remembered per attacker. Impacts add to it even when blocked, and it fades over about 1.6 s. A shield changes focus only when a rival exceeds the current one by 30%.
- With no threat, a shield faces the way its carrier walks.
- Bullets are swept in the target's moving frame against the shield's pose at the end of the tick, an error of under one degree.
- Walls stop sight and fire. Machines and barricades are low: they stop walkers only.
- Optional mechanic: damage left after a Lance kill continues along the ray. It rewards firing down a column. Set `overpenetration: false` to remove it.

## The Conspirator

For each assault, `z = sqrt(rho) * H + sqrt(1 - rho) * e` for three slots, then `u = Phi(z)`, then the declared quantile. `H` and `e` are keyed by seed, assault and slot, and never by rho, so personalities are compared on the same underlying luck. The tuple is drawn in full before combat and cannot depend on it. Zero carriers is a legitimate draw.

Random numbers are hashes of what they are for, not positions in a stream, so an extra decorative draw cannot disturb gameplay.

## Diagnostics and Ghost Trials

`Recorder` keeps bounded events and candidate detail, `Tally` adds up a run, `checkTick` tests the firing invariants, and `trial.ts` replays a recipe twice and compares the results by role. All four only read the world. A test plays a battle with everything recorded beside one with nothing recorded and compares digests along the way; another checks digests taken before any of this existed. `divergence.ts` finds where two runs disagree, to the tick; bookmarks keep only what lasts a quarter second. Formats and limits are in [DIAGNOSTICS.md](DIAGNOSTICS.md).

Two runs rarely last equally long, so a comparison holds two sets of totals: each run to its own end, and both up to the last tick they share. Nothing after that tick counts as a difference between them.

A Lance's timeline folds the gates recorded in the frames. It does not evaluate anything.

A plan is where machines start, and orders belong to a run. Adopting a ghost therefore takes its layout, says how many orders were left behind, and puts the old plan in undo.

The trial overlay draws the ghost with the ordinary `Board`, after removing whatever matches the original, so what is visible is the difference.

## Simulation versions

- **3**: waiting guns look again after a wound, not only after a kill. Under version 2 a reading could be one tick old: 18 times in 20.5 million ticks over 1,980 random layouts, and not once under version 3. Both preset layouts play out identically under either version (50 seeds each). Recipes from version 2 are refused by name.
- **2**: the first published rules.

## Known limits

- A Ghost Trial covers two minutes at most in the page. Longer Sandbox runs need the command line.
- Bookmarks show where two runs first differ. They do not establish what caused the result.
- Not tested on a physical iPad. WebKit tests use an emulated touch viewport.
- Recipes store a state digest and reproduce exactly in the same engine. `Math.sin` and friends may differ between browser engines, so exact cross-browser reproduction is not promised; the game says so when a digest differs.
- Enemies do not collide with each other and never attack machines.
- Balance was tuned by headless runs of a few dozen layouts, not by broad playtesting.
- Replay keeps about 20 to 25 seconds, and candidate detail for less in a crowded debug session. A recipe rebuilds the whole run.
