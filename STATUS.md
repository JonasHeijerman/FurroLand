# Furroland — working status

Paused on request. This file is a hand-off note, not part of the game. Delete it when it is stale.

## Suites, as measured at this pause

| Suite | Result | How |
| --- | --- | --- |
| Unit (`furroland/tests/index.html` → `window.TEST_RESULTS`) | **139 / 139** | reload, wait ~35 s |
| Integration (`http://localhost:8137/#selftest` → `window.SELFTEST`) | **67 / 67** | reload, wait ~110 s |

Static server: `furroland/serve.ps1`, port 8137. The repo lives at `furroland/.git` and tracks
`origin/main` on GitHub (`JonasHeijerman/FurroLand`, public); `git` is at
`C:\Users\jonas\AppData\Local\Programs\Git\cmd\git.exe` and the portable `gh` at
`C:\Users\jonas\AppData\Local\Temp\opencode\gh\bin\gh.exe` (authenticated). Push with the gh
credential helper — never a bare `git credential fill`, GCM hangs on interactive prompts here.
`README.md` now says how to run it, which matters: the game will not start from a
double-clicked `index.html` (ES modules and `fetch` are refused on `file://`), and the page says so
in a red panel instead of sitting there blank.

## The dead card buttons, root cause (fixed)

`Input.attach` called `setPointerCapture` on `#stage` for every pointerdown, so a real click on an
overlay button was retargeted to the board and the button never saw it. `Input` now ignores presses
that start on `button, a, input, textarea, select, label, .overlay-card` and tracks `input.armed`
for the test hooks. The integration suite pins it: *"a real press on a card button is not claimed
by the board"*. Verified live with a real browser click — win card → Level select → the screen
switches.

## Five more maps (16–20)

| # | Name | Teaches |
| --- | --- | --- |
| 16 | The Thorn Garden | spikes cost a life but are walkable; the ends of a thorn hedge are free |
| 17 | Gallery of Gazers | a stare lights the row it faces; a crate parked in the light makes shadow past it |
| 18 | Heavy Lifting | a Heave shoves rather than bites; line up and be walked down a row |
| 19 | Night Shift | turn mode; three hearts open the gate and wake the Skull |
| 20 | The Long Way Home | hearts gate the chest, the chest gives the key, the Spitter wakes on the last heart |

All five are in `maps/index.json`, in the unit suite's `SHIPPED` list, and were proved with
`solveStatic` (18/17/18/23/27 presses) — then replayed through the real `Rules`/`Sim` the way the
cross-check test does, so the gazer and spitter beams cannot cross a proof path unnoticed. Map 17
was re-walked by hand in the browser: the proof path survives the lit row because the crate stops
the stare short of it. Map 20's second crate was removed during design — a crate can be shoved onto
the finish tile, which the solver would "win" and the real rules cannot.

## The graphics overhaul

Every sprite is now a bitmap. `src/render/PixelArt.js` is the factory: character grids (or small
raster recipes for circles) are painted once into offscreen canvases at device resolution, grain
with seeded noise, carved with an edge bevel (warm light top-left, cool shadow bottom-right), and
cached by key — `Sprites.validateGrids()` is a dev-time check that every grid is rectangular and
every character resolves. `Renderer.fit` calls `setPixelScale(dpr)` and clears the cache whenever
the backing size changes, and draws with smoothing off, so pixels stay crisp at 22–64 px tiles on
any DPR.

- Tiles: masonry floor with grout and cracks, dressed stone, crawling ripples, a lava crust whose
  cracks cycle through three heats, plank bridge, stippled sand, sheened ice, grass blades, tree
  canopy, metal spikes on a slab, a rune-ringed warp hole, water with marching chevrons for currents,
  gold arrows on floor.
- Items and beasts: crates with bolts, speckled eggs, pulsing hearts, jewel boxes, keys, power orbs,
  and a full roster redrawn as pixel art — the Skull's sockets smoulder when it wakes.
- The Pom is a 24×24 raster per (colour, facing, expression): fur fringe with per-sector strand
  jitter, a top-left key light, big white eyes with pupils that lean where it looks, plus blink and
  X-eye states. Colour is still one config value; the whole coat derives from it.
- The exit is a lantern-gold doorway when unlocked and barred stone when not, and a new ambient
  pass lays a torch-glow over the board with drifting dust motes — the Indy note the whole set was
  asked for.

## The cards at the end of a run

Reported by the user: after a level finished, *Restart*, *Level select* and friends did nothing.
Three separate causes, all fixed:

- **The end-of-set card was a win card with nowhere to go.** `nextLevel()` used to call
  `hud.showOverlay(...)` directly and hand-patch `hud.status`, so the toolbar buttons kept answering
  for `won` and the primary button was reassigned by a second handler that then fired on every later
  win. It is now a status of its own: `GameController.markFinished()` → `Hud.setStatus('finished')`,
  with the tally ("N of M cleared · P points across the set") built in `main.js`.
- **Buttons were wired by position, and one position was wired to the wrong thing.** The card's
  actions now come from `OVERLAY_SLOTS` (which slot means what per status) plus `overlayActions()`
  (what each name does), so a label can't drift from its action. A win is
  *Next level / Replay / Level select*; the end of the set is *Level select / Replay ⟨last⟩ / Editor*;
  death is *Restart / Level select*; pause is *Resume / Restart*; a playtest win is
  *Back to the editor*, because `EditorController.playtest()` sets `hud.nextLabel` and
  `hud.playtestReturn` through `playtestNote`.
- **The win card quoted an empty score** (`" points · 9 moves · 0:00"`): it read `#hudScore` before
  the frame had painted it, and the time came from `lastElapsed`, which nothing ever set. `setStatus`
  now repaints from `lastState` first and reads `state.elapsedMs`.

Also: `Hud.hideOverlay()` resets `hud.status` to `playing` so a hidden card cannot answer a click;
pausing a run that is already over is a no-op; `Enter` presses the highlighted button
(`Input` already had an `enter` hook, `main.js` now uses it, guarded on the card being visible).

Nine new integration checks in the `end of run` group. Two gotchas worth keeping: the Pom stands on
the gate a few frames before the `win` event lands, so a test must wait for the card
(`settleCard()`), and `playIndex` is async, so anything pressing a button that loads a level needs an
`await settle()` before it looks at the screen.

## The egg/current solver work, now finished

`src/core/Solver.js` models every mechanic in the game. `solverGaps()` returns `[]` and is kept only
as the place a future mechanic gets refused instead of guessed at.

**Configurations** gained:
- `eggs` — the tiles the shells occupy, kept sorted. Shells are interchangeable, so this collapses
  every permutation (four shells = 24 copies of one position). `moveEgg()` maintains it.
- `ride` — the tile of the shell under the Pom's feet, or `-1`. Part of the key, so "afloat on tile
  37" and "standing on 37" are different places.
- `since` — presses taken since the current last had its turn. Only in the key under the strict tide.

**`walk()`** boards a shell standing in the water, takes the ridden shell along, dismounts ashore
(the rule fixed earlier in `Rules.movePom`), shoves a beached shell like a Framer, and treats
shoving a shell into floatable water as a launch: the Pom lands on the water riding it. Drowning is
`drowns && ride < 0`; lava (`kills`) takes anybody, riding or not.

**`drift()`** is the water's own successor: one nudge per shell on a flow, and its rider with it.
Chained and free of charge, which over-states what the clock gives a player — the direction that
keeps `unsolvable` a proof.

**Two readings of the tide.** A current is the only mechanic with a clock in it, and one search
cannot both promise a walkable route and prove a dead end:
- *strict* (`TIDE.strict = 2`): after two presses the water must have its turn. Two presses are
  230 ms and a tick is 320 ms, so a real Pom can keep that pace and wait for the tide. A route found
  this way is one a player can walk — it is what the editor draws.
- *free* (`tide: 0`): the Pom may hold the water still. No player can, so exhausting this search is
  the proof that no route exists.
`solveStatic` runs strict first, then free, and stamps the verdict `certain: true|false`. `opts.tide`
forces one reading (used by the tests). Maps without a current run one search, `certain: true`.

**Ordering, which is what made the last two maps provable:**
- `h(n)` is now a multi-source BFS over the static terrain to whichever thing is still owed — hearts,
  then the chest/key, and the exit only once nothing is owed. Manhattan distance was far weaker in a
  walled board.
- `PENALTY` (`opts.pushPenalty`, default **20**) charges a shove extra in the *ordering* only, never
  in the reported press count. A Framer or a shell can be nudged around a 12×12 board in thousands of
  ways that change nothing, and trying them first is what buried the search.

**`trace()` output:** `{ moves, path }`. `path` is every tile of the walk, drift steps included and
flagged `drift`; a drift that moved nothing (an unridden shell going down the river) is folded into
`ticks` on the step before it, so the walk stays a list of places the Pom stood while a replay still
knows when to let the water have its say.

**Measured over the fifteen shipped maps** (default options, `maxNodes: 400000`): **15 / 15 solved**,
201 718 configurations, **636 ms** total. Presses/nodes: 01 10/30, 02 35/888, 03 32/3466, 04 34/378,
05 23/622, 06 37/1325, 07 17/1858, 08 34/662, 09 35/432, 10 38/16538, 11 22/727, 12 43/1385,
13 35/157045, 14 38/13441, 15 58/2921. Map 13 is the only one over the editor's cheap 20 000 cap, so
its cheap pass says nothing and its `prove` button says 35 presses.

## Tests added or rewritten this round

- `The static solver › rides a shell across a current, and refuses the same water on foot` — a flow
  with nothing afloat is `unsolvable`; a shell on it is crossed in two presses with two tide-carried
  tiles; a shell on the bank is shoved into the drink and ridden; a shell beached under the Pom's own
  feet is no use to it.
- `The static solver › says which reading of the tide a route was found under` — `tide: 0` paddles in
  three presses and comes back `certain: false`; the default waits for the water, gets there in two
  and is `certain: true`; a cap is still only a cap.
- `Shipped maps › the solver proves every shipped map, and the real rules agree with the proof` —
  every map is searched, then the proof is walked through the real `Rules`/`Sim` **tile by tile**:
  presses settle at 16 ms granularity (so the Pom steps at its real 115 ms), a `drift` step is waited
  for, and `ticks` extra turns are given to the water. All fifteen land on the tile the proof named
  at every step and end `won`. This is the check that keeps the editor's promise honest.
- The old `leaves the mechanics it cannot model unjudged` test is gone, replaced by
  `judges a map with shells and currents in it now`.

## Editor

- `rebuild()` runs the cheap pass (`maxNodes: 20000`) on every keystroke; `prove()` (`#edProve`) runs
  400 000 and prints the verdict plus the press list; `randomise()` re-rolls up to 8 boards until one
  is provable.
- The panel now distinguishes the readings: `solvable in N presses, crates and ice and the current
  included` when the tide was beaten, `a route in N presses, but only by holding the current still`
  when it was not. Verified on a 7×3 flow board: 2 presses, walk `1,1 3,1 4,1~ 5,1~ 6,1`, rebuild 1 ms.
- The proven route is drawn on the editor canvas (`paintRoute()`): dotted amber walk, ring on a shove,
  lettered cyan circle on a power press. Cleared by every `rebuild()`.

## Earlier work in this stretch, still green

- **Map 15 "The Hollow Wood"** — the crate-shield capstone (3993 points / 78 moves).
- **Rule hole found and fixed (egg riding)**: stepping ashore onto a tile holding *another* shell left
  `pom.egg` set on dry land, so the next step into open water did not drown the Pom and a distant
  shell teleported under its feet. Fixed in `Rules.movePom` and in `Rules.shovePom` (a Heave that
  shoves a rider ashore leaves the shell behind; shoved deeper, it follows). Pinned by two unit tests
  and by a `checkInvariants` rule: a riding Pom's shell is on the board, under its feet, on liquid.

## Next actions, if work resumes

1. Nothing is broken; the obvious gap is breadth, not correctness. Underused pieces: warp holes
   (`o`) on 3 maps, one-way arrows on 2, `shotHeart` (`?`) on 1. A map built around a warp pair, or
   a shot-heart run, would exercise the rest of the model.
2. The strict tide is a fixed 2 presses per turn; the real ratio is 320/115 ≈ 2.78. A route that
   needs three presses between pushes is currently missed (`unsolvable` stays a proof, `solved` stays
   walkable, so this only costs routes). Fixing it means a phase in the key — 64 values — probably not
   worth it.
3. Optional: mention shells and currents in the author-facing legend copy.
4. Optional: mobile d-pad polish.

## Things worth remembering

- `browser.evaluate` keeps edited modules cached: import with a fresh `?v=` cache-buster, or reload
  the tab. A module that threw once keeps rethrowing the stale error.
- `requestAnimationFrame` is throttled in an occluded tab, so the editor canvas only repaints when
  `ed.renderer.draw(...)` / `ed.paintRoute(t)` are called by hand from a probe.
- `tests/integration.js` `check()` is synchronous: `await playLevel(i)` / `await F.playIndex(i)` must
  precede it. The editor is driven through `F.editor.def = …; F.editor.rebuild()`.
- `state.creatures/hearts/powers/crates/eggs` carry ids from a module-global counter, so cross-run
  comparisons must strip ids.
- Tile chars: `.` floor, `#` rock, `W` water, `L` lava, `B` bridge, `~` sand, `=` ice, `,` grass,
  `T` tree, `*` spike, `^ v < >` arrows, `o` warp, `1 2 3 4` currents up/down/left/right. Entities
  `S F E H ? C K P G`; entity chars paint floor under themselves, so objects on ice/water/grass must
  go in the `entities` array. `E` is the crate (Emerald Framer), `G` the egg shell.
- The root Phaser "Orbital Rocket Duel" project (`src/`, `game-plan.md`) must stay untouched.
