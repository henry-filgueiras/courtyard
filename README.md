# Courtyard

A small tower-defense machine whose behavior you learn to read.

**[Play](https://henry-filgueiras.github.io/courtyard/)** (made for an iPad in landscape; works with touch, mouse or keyboard)

Enemies walk north. You arrange machines, and they aim and fire by themselves. Rattlers worry shield carriers, and a worried carrier turns its plate. Lances wait for armor to clear, then fire on that exact tick. No weapon knows any other weapon exists; the tactics are geometry.

A Drag Well slows everything that moves or turns inside its circle, yours included. Put it in the right place and a carrier stays for one more shot. Put it in the wrong place and your Lance spends five seconds turning around.

## Try this first

Press Start on the default layout. Both Lances charge, show a coral palm, and wait. When the Rattlers open up, the plate swings west, the palm vanishes and a Lance fires. Then:

1. Pick **Same side (a lesson)** from the layout menu. The same four machines lose.
2. Press **Ghost** there. Tap the upper Lance, tap the cell three to the right of the top right pillar, and run both. The ghost holds. **Use this arrangement** makes it your plan, and Undo takes it back.
3. Back on **Open flank**, one breach gets through. A single two-cell move fixes it.

## Field Studies

Press **Field Studies** for three short encounters about the Drag Well, in any order. Each keeps its own plan.

1. **Overstay**: two Lances, and carriers that leave one shot too soon.
2. **Close Quarters**: a sensible plan that falls. Move one thing.
3. **Rush Hour**: a full wave and a small budget. Several answers work.

## Controls

- Tap a machine in the dock, tap a cell to preview, then tap again or press Place.
- A ticked circle is a well's reach. A ticked arc is how far a slowed barrel or plate still has to turn.
- Tap a placed machine to see why it is waiting, or to move, turn or remove it. Dragging works too.
- During combat, a move takes simulated time and the machine is offline until it lands.
- The timeline scrubs the last 20 seconds or so. Step moves one tick (1/120 s).
- **Inspect** explains the selected machine, with a timeline of what a Lance was waiting for. **Ghost** replays your run with one machine starting somewhere else, **Lab** is the probability experiment, and **Run** exports and imports reproducible recipes and diagnostic bundles.

Links accept `?seed=42`, `?preset=flank|sameside|empty`, `?encounter=challenge|sandbox|assault` (or `study-1`, `study-2`, `study-3`) and `?debug=1`.

## Development

Needs Node 26 (`.nvmrc`).

```sh
npm ci
npm run dev
npm run check                              # types, lint, unit tests, build
npx playwright install chromium webkit     # once
npm run test:e2e                           # against the last build
```

To question a run without a browser:

```sh
npm run -s probe -- flank --explain 4@1100 # why machine 4 waited, as JSON
npm run -s probe -- sameside --move 3:21,4 # the same battle with one Lance elsewhere
```

[docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md) covers this, the `window.courtyardDebug` interface and the export formats.

Every push to `main` runs the checks and browser tests; if all pass, GitHub Actions deploys `dist/` to Pages. Pull requests are checked but never deployed. The build identifier in the Run panel is the deployed commit.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works and its known limits.
