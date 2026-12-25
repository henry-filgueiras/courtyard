# Architecture

`src/sim` is a pure 120 Hz simulation that runs in Node. `src/random` holds keyed random draws, distributions and the copula. `src/render` draws frames. `src/ui` owns input, panels and time. `src/scenarios` holds encounters and layouts. `src/headless` is the command line around the same simulation. All gameplay constants live in `src/sim/config.ts`.

## One tick

Settle which drag fields are in force, then: spawn, walk, decay threat and turn shields, advance relocations, fly projectiles, run weapons, settle the outcome.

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

## Drag

A Drag Well makes one circle: radius 110, 40% of ordinary speed left inside. Both numbers are in `config.ts`. `src/sim/field.ts` holds the whole calculation, and four stages ask it.

- **Slowed**: marching, plates turning, rounds in flight, barrels turning, and machines being carried. **Not slowed**: recharge, threat fading, setup time, damage and beams.
- Fields are fixed once, at the start of a tick, from the wells standing deployed at that moment. A well that is moving or under construction has none. One that lands during a tick acts from the next.
- The edge belongs to the field. Where fields overlap the strongest counts alone; they never multiply. Equal ones are named together as sources.
- What turns is slowed by the point it turns on. What travels is slowed along its step: the step is cut wherever it crosses an edge, so a fast round pays for exactly the part of the field it crossed and cannot skip it. A slowed round still flies its full distance.
- Relocation is movement like any other. Drag on the way pushes the arrival back by the time lost, and setting up afterward takes as long as ever. The delay is bounded: a trip can take at most 2.5 times as long.
- A gun leads an enemy by the speed it sees, and trusts its own rounds to fly at full speed. Rounds that cross a field therefore arrive late and can miss.
- Enemies have no immunity, machines have no exemption, and the gate knows nothing about wells.

Each body writes down the drag that was applied to it as `motion` (share of speed, angle still to turn, wells responsible). Like event labels, `motion`, `blocker` and `late` are outside the digest and no rule reads them.

## Field Studies

Three encounters that are plain data in `src/scenarios`: waves, a budget, an opening plan and one line of text. They have no rules of their own. Every placement was found by searching the real simulation:

- A barricade in the same cell was the control. An earlier trap looked like drag doing harm, but a barricade there did the same damage by blocking the route. It was dropped.
- **Overstay**: a carrier survives two Lance hits with 10 health left. It walks out with that, on every seed tried, unless a well keeps it in the yard for a third.
- **Close Quarters**: at 14, 8 the well stops 3 of 11, where no well at all, or a barricade there, stops 9. Two cells away it stops 10 or 11.
- **Rush Hour**: random plans mostly lose, but several quite different ones win on eight seeds out of eight, with and without wells. A good Rattler cell is about as good as a good well cell, and there are more of them.
- The first price, 60, made the well a poor buy next to a Rattler at 50, so it costs 50.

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

- **4**: adds the Drag Well and the Field Studies. A battle without a well plays exactly as under version 3, checked by digests recorded before, so version 3 recipes are still accepted and are read as version 4. One that claims to hold a well or a study is refused.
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
