# Interrogating the machine

Three ways in, one source of truth. The page, the command line and the Ghost Trials all run `src/sim` and read what it recorded while deciding. Nothing recomputes a decision afterward.

Units: ticks (120 per second), board units (a cell is 40), radians (0 = east, growing clockwise). Machines, enemies and projectiles share one id space. Placed layout items get ids 1, 2, 3… in order.

## In the page: `window.courtyardDebug`

Open [`?debug=1`](https://henry-filgueiras.github.io/courtyard/?debug=1). The object exists only once it is usable; `ready` is there to wait for, and a `courtyard-debug-ready` event fires on `window`.

```js
await page.waitForFunction(() => window.courtyardDebug?.ready);   // Playwright
const d = window.courtyardDebug;

d.snapshot()                    // what is on screen
d.snapshot('live')              // the newest simulated tick, whatever is on screen
d.explain(3)                    // why machine 3 did what it did, on the displayed tick
d.explain(3, { tick: 1011 })    // ...or on another tick still in memory
d.events({ types: ['shot', 'kill'], entityIds: [3], fromTick: 900, limit: 20 })
d.events({ shots: ['3#1'] })    // one shot, from trigger to results
d.exportRun()                   // the diagnostic bundle, as an object
d.comparison()                  // the last Ghost Trial, or null
```

Every answer is a detached, JSON-safe copy with the same header: `ok`, `api` (interface version, now 1), `build`, `simulation`, `config`, and `clock`. A bad question returns `{ ok: false, error }` and never throws. (`exportRun()` returns a bundle, which has `format` in place of `ok`.)

`clock` keeps the world and the screen apart:

| Field | Meaning |
| --- | --- |
| `mode` | `plan`, `live` (showing the newest tick) or `replay` (showing an earlier one) |
| `liveTick`, `displayedTick` | how far the world has run; which tick is on screen |
| `playing`, `speed`, `outcome` | playback and result |
| `history` | first and last tick that can still be shown or explained |
| `trialOpen` | Ghost Trials is covering this run, without changing it |

A snapshot of a past tick has `historical: true` and `digest: null`. A frame is a picture, not a state; only a recipe rebuilds a run.

### Reading an explanation

- `gates` holds all five conditions at once; `waitingOn` lists the false ones. `null` means not evaluated, because there was no target to measure against. `reason` is the single one the HUD shows.
- `decision.selections[].candidates[]`: every enemy, with either `excluded` (`outside`, `range`, `wall`) or the five weighted `terms`, which add up to `score`. `chosen` is the highest score.
- `decision.evaluations[]`: each time the gate was read this tick. There can be several: when a shot hurts something, waiting guns look again. The last one is what the trigger obeyed, repeated as `final` (`aim`, `aimError`, `delivered`, `required`) and `blocker` (`kind`, `enemy`, `x`, `y`).
- `delivered` is a straight ray traced at that instant. For a Lance it is what the shot does. For a Rattler it is a forecast, because the plate can move while the round flies.
- `charge` and the picture are from the end of the tick, so a gun that fired shows an empty charge and `gates.charged: true`.
- `decision.status` is `unavailable` when nobody was recording. Detail is kept for every machine with `?debug=1`, otherwise only for the selected machine from the moment it is selected.
- Asking about an enemy returns its focus, remembered threats and the switching rule.
- `motion` is on every machine, enemy and round: `move` and `turn` are the shares of ordinary speed the rules used on that tick (`null` = it does not move that way), `owed` is the angle left to turn, and `sources` lists the wells responsible. `traverse`, `march` and `plateTurn` give the same as speeds, `full` and `now`.
- Asking about a well returns its `field`: whether it is in force, its size, and what it was `holding`.
- `lastDragChange` is the event with which a well last took hold of it or let go.

### Events

Each has `seq` (order across the run), `tick`, and `phase`, in tick order: `spawn`, `walk`, `shields`, `transit`, `projectiles`, `weapons`, `outcome`; then `orders`, which apply between ticks.

| Type | Says |
| --- | --- |
| `target` | a gun changed target, `from` → `to` |
| `gate` | one of a gun's conditions changed; carries all of them, and the `blocker` |
| `focus` | a plate began following another attacker, with the remembered threat of each |
| `drag` | wells took hold of a machine or an enemy, changed, or let go: `was` → `sources`, and the `speed` share left. Never repeated while nothing changes |
| `shot` | `shot` label, target, `expected` damage |
| `impact`, `wall`, `spent`, `kill` | results, under the label of the shot that caused them. `late` is the number of ticks a round lost to drag on the way |
| `spawn`, `leak`, `order`, `deployed`, `outcome` | the rest |

`3#1` is the first shot of machine 3. Leftover Lance damage keeps its label, with `carried: true`. Events are facts in order. A focus change after an impact is evidence of influence, not proof that the impact mattered to the result.

Limits: 20,000 events, 40,000 candidate rows, 2,000 events per answer. `truncated` and `nextSeq` continue a long answer (`afterSeq`), `missing` names a requested range that has been discarded, and `available` says what is left.

## For people: the diagnostic bundle

**Run → Export diagnostic bundle**, or the same button under **Inspect**. It holds the recipe, versions, the moment on screen, up to 1,200 events around it, the selected machine's explanation, and a `limitations` list in plain words. The text can also be copied or selected. Paste or open a bundle in the Run panel to load its run.

## Without a browser: `npm run probe`

```sh
npm run -s probe -- flank                                   # a preset, to the end
npm run -s probe -- run.json --invariants                   # a recipe or bundle, checked every tick
npm run -s probe -- sameside --explain 3@1011               # the evidence behind one decision
npm run -s probe -- flank --events shot,impact --shots 3#1
npm run -s probe -- flank --seed 9 --ticks 3000 --compact
npm run -s probe -- study-1 --add well:12,7                 # a Field Study, with one machine added to its plan
npm run -s probe -- study-2 --explain 2@2740                # a Lance turning at 40% speed
npm run -s probe -- --help
```

JSON goes to stdout and nothing else does; notes go to stderr. `-s` silences npm's own banner (or run `node bin/probe.mjs` directly). Exit codes: 0 fine, 1 bad input, 2 a check failed.

`reproduced` says whether the run matched the digest in its recipe: `true`, `false`, or `null` if there was none to match.

**Exports from another browser.** Engines round some arithmetic differently, so a recipe saved on an iPad and replayed in Node usually has `reproduced: false` although the battle is the same. For a diagnostic bundle, `recording.agrees` settles it: it compares every listed event with the replay (who, what, when) and `firstDifference` shows where they part, if they do. For a comparison file, `verified.matches` is about behavior and `verified.exact` also asks for equal digests. Only a difference in behavior sets exit code 2.

In `summary.guns[]`:

- `waiting.byGate` counts ticks each condition was false. These overlap.
- `waiting.together` counts ticks by the exact set of false conditions, such as `charged+path`. These do not. `none` means it fired.
- `waiting.byReason` counts the one reason the HUD showed.
- `targets.forced` counts switches made because the old target was gone.
- `drag` counts ticks in a field, ticks `aiming` (charged, clear, and turning slowly), ticks `behindPlate` (charged, and stopped by a plate that was itself slowed) and `lateRounds`. These are things that happened together. Some of that turning would have been needed anyway; ask a Ghost Trial what a well was worth.
- `first` holds the first tick with a target, ready with one, held by armor, with a clear line, firing, and doing damage.

`summary.wells[]` says how long each field was in force and how many different enemies it slowed.

`--invariants` looks for guns that were eligible but did not fire, shots without eligibility, and obstruction markers that disagree with the shot. It also asks `evaluateGate` again about each finished tick.

## Ghost Trials

A trial replays a recipe from tick 0 twice, the second time with one machine starting in another cell or facing another way. Same encounter, same seed, same rules for placement and budget. It is a different starting arrangement, not a move made in combat.

```sh
npm run -s probe -- sameside --move 3:21,4 > trial.json     # item 3 to column 21, row 4
npm run -s probe -- flank --turn 3:0                        # item 3 to facing 0 (eighths of a turn, 0 = east)
npm run -s probe -- trial.json                              # replay it and check its claims
```

The file holds both recipes, both summaries, and:

- `common`: totals for both runs up to `tick`, the last one that both of them played. `original.summary` and `ghost.summary` cover each run to its own end, so their totals also reflect how long it went on. `endedFirst` names the shorter run, or is `null`.
- `bookmarks`: the first lasting difference of each kind (`target`, `focus`, `drag`, `shot`, `impact`, `fate`). Differences shorter than a quarter second are ignored. An `impact` bookmark is the same shot, at the same enemy and time, meeting something else.
- `exact`: the first tick of each kind on which the runs disagree at all, with nothing filtered. `lasted` is the number of ticks until they agreed again, or `null`. It adds a kind, `gate`: a different set of conditions a machine was waiting on, in the words of `waiting.together`. A shot reads `<number>@<tick> <target>`, an impact `<number>@<tick> <what it met>`, a fate `<result>@<tick> <by>`. In the page, **Exact tick** lists these and compares every recorded value on the tick on screen.
- `fates`: enemies that arrived in both runs and ended differently. `later: true` means it was still standing when the shorter run ended, so only the longer run saw what became of it.
- `correspondence`: who is who. One extra shot renumbers every later enemy, so runs are matched by role: `start-3` is the third layout item, `order-1` what the first order built, `enemy-7` the seventh to arrive.
- `ghost.refusedOrders`: later orders that no longer fit, for example onto a cell the ghost occupies.
- `compatible`: `false` when the recipe came from other rules or tuning. (Version 3 recipes count as this version's: see [simulation versions](ARCHITECTURE.md#simulation-versions).) Then neither side reproduces the recording, and `reproduced` stays `null`.

Both sides play on without orders after the recorded tick, until the assault ends or 120 seconds have passed (`--ticks` changes that).

### Worked example

[`examples/one-lance-east.json`](examples/one-lance-east.json) takes the losing "Same side" lesson and starts Lance 3 at column 21, row 4 instead of column 6, row 7.

| | Original | Ghost |
| --- | --- | --- |
| Result | exit fell at 35.36 s | held |
| Whole run: stopped / through | 2 / 3 | 26 / 1 |
| First 35.36 s: stopped / through | 2 / 3 | 5 / 0 |
| First 35.36 s: shots / damage | 386 / 190 | 259 / 720 |
| Lance 3's first shot | 21.56 s, at a runner | 8.43 s, at the first carrier |

At 8.43 s the Rattlers have drawn the first carrier's plate west in both runs. In the original both Lances stand behind that plate, charged and held. In the ghost one of them is looking at its back. The ghost does nearly four times the damage in the same time with fewer shots; its larger whole-run totals mostly show that it lasted longer.

### Two with wells

[`examples/close-quarters.json`](examples/close-quarters.json) is the second Field Study with its well at column 12, row 7 instead of column 14, row 8 (`study-2 --move 3:12,7`).

| | Original | Ghost |
| --- | --- | --- |
| Result | exit fell at 40.76 s | no breach |
| First 40.76 s: stopped / through | 3 / 2 | 7 / 0 |
| Lance, charged and clear but turning slowly | 5.1 s | none |
| Lance damage in the first 40.76 s | 1175 | 1030 |
| Rattler damage, whole run | 210 | 745 |

The well stops holding the Lance, but the Lance is not what gains: it does slightly less damage in the shared time. The Rattler gains, because carriers now linger where it can reach them.

[`examples/overstay.json`](examples/overstay.json) is the first study with a well at column 12, row 7 instead of column 17, row 7, where it touches nobody (`study-1 --add well:17,7 --move 3:12,7`). In the 24.76 seconds both runs share, both fire six shots for 600 damage. In one, two carriers have walked out by then. In the other they are still in the yard, and are stopped.
