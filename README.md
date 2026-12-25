# Courtyard

A small tower-defense machine whose behavior you learn to read.

**[Play](https://henry-filgueiras.github.io/courtyard/)** (made for an iPad in landscape; works with touch, mouse or keyboard)

Enemies walk north. You arrange machines, and they aim and fire by themselves. Rattlers worry shield carriers, and a worried carrier turns its plate. Lances wait for armor to clear, then fire on that exact tick. No weapon knows any other weapon exists; the tactics are geometry.

## Try this first

Press Start on the default layout. Both Lances charge, show a coral palm, and wait. When the Rattlers open up, the plate swings west, the palm vanishes and a Lance fires. Then:

1. Pick **Same side (a lesson)** from the layout menu. The same four machines lose.
2. Back on **Open flank**, one breach gets through. A single two-cell move fixes it.

## Controls

- Tap a machine in the dock, tap a cell to preview, then tap again or press Place.
- Tap a placed machine to see why it is waiting, or to move, turn or remove it. Dragging works too.
- During combat, a move takes simulated time and the machine is offline until it lands.
- The timeline scrubs the last 20 seconds or so. Step moves one tick (1/120 s).
- **Inspect** explains the selected machine, **Lab** is the probability experiment, and **Run** exports and imports reproducible recipes.

Links accept `?seed=42`, `?preset=flank|sameside|empty` and `?encounter=challenge|sandbox|assault`.

## Development

Needs Node 26 (`.nvmrc`).

```sh
npm ci
npm run dev
npm run check                              # types, lint, unit tests, build
npx playwright install chromium webkit     # once
npm run test:e2e                           # against the last build
```

Every push to `main` runs the checks and browser tests; if all pass, GitHub Actions deploys `dist/` to Pages. Pull requests are checked but never deployed. The build identifier in the Run panel is the deployed commit.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works and its known limits.
