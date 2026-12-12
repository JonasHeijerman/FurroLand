# Furroland — Plan

A top-down, tile-based puzzle walk in the spirit of **Eggerland** (HAL Laboratory, 1985 MSX /
1987 Famicom Disk System, released in the West as *The Adventures of Lolo*). You steer a small
spherical furry creature across a square grid from a start tile to a finish tile, routing around
water, lava, rocks and creatures. Every map is a small hand-editable JSON file, so anyone can make
their own level.

Working title: **Furroland**. The creature is a **Pom**. Both are placeholders — say the word and
they change.

---

## 1. References

| Source | What it gives us |
| --- | --- |
| [Wikipedia — Eggerland](https://en.wikipedia.org/wiki/Eggerland) | 11×11 tile rooms, Magic Shots, Emerald Framers (push, not pull), water/lava, one-way arrows, grass vs sand terrain, warp holes |
| [Wikipedia — Eggerland 2](https://en.wikipedia.org/wiki/Eggerland_2) | The MSX original; grid layout and monster roster |
| [StrategyWiki — Eggerland Meikyuu no Fukkatsu / Enemies](https://strategywiki.org/wiki/Eggerland_Meikyuu_no_Fukkatsu/Enemies) | Precise per-monster behaviour: Snakey, Skull, Alma, Rocky, Leeper, Gol, Medusa, Don Medusa |
| [HAL Laboratory works page](https://www.hallab.co.jp/works/detail/000777) | Canonical title, date, platform |
| [Eggerland Mystery MSX manual (PDF)](https://msxrepository.file-hunter.com/Eggerland_Mystery/Eggerland_Mystery-Manual.pdf) | Original rules text, incl. a **FIELD editor mode** where the player places tiles with a cursor — the model for our map editor |
| [Wikibooks — Eggerland](https://en.wikibooks.org/wiki/Eggerland) | Series-wide mechanics summary |

Two things worth stealing from the original beyond the basics:

- **Push-only blocks.** The signature Eggerland puzzle verb. You can shove a crate into water to
  make a stepping stone, but you can never pull it back — which is exactly how you get into
  unwinnable states, and why the game needs an undo/restart.
- **Monsters that wake up.** Several Eggerland monsters are inert until a condition fires, so the
  puzzle is partly *sequencing*: get everything you need before the room turns hostile.

What we deliberately **drop** from the original: Magic Shots, turning monsters into eggs, riding
eggs across currents, the 10×10 overworld of interconnected rooms, and password saves. They are
charming but they are a second game bolted on. We keep the walk, the hazards, the creatures and the
pushable blocks.

---

## 2. What the game is

- **View:** top-down, whole board on screen at once. No scrolling, no camera.
- **Board:** rectangular grid, `cols × rows`, both configurable. **Default 12×12.**
- **Movement:** 4-directional, one tile per step, no diagonals. Horizontal or vertical only.
- **Goal:** reach the finish tile.
- **Hazards:** lava (kills), water (drowns), rocks (block), creatures (hurt/kill).
- **Maps:** plain JSON files, small enough to author in a text editor, loadable in-game, and
  shareable as a URL.

### The Pom

A sphere in a configurable colour (**default blue**), with large white eyes and small dark pupils.
Drawn **procedurally on canvas** — arcs, radial gradient, and a ring of short fur strokes — rather
than from a sprite sheet. That is the single most important rendering decision, because it makes
"configurable colour" a one-line change: the body is filled from a CSS-ish hex string in the config
(`player.color`), and the fur, shading and eye highlights are derived from it. A sprite sheet would
mean re-authoring art for every colour.

Eyes track facing, and the pupils shift toward the direction of travel, so the Pom reads as alive
and you can tell which way it is pointed.

---

## 3. Tech stack

**Vanilla ES modules + Canvas 2D. No framework, no bundler, no build step, no dependencies.**

Rationale: this is a 12×12 grid of flat tiles. Canvas 2D draws that in well under a millisecond, and
the whole game loop is a `requestAnimationFrame` tick. A game framework buys physics, tweens, sprite
atlases and scene graphs we would not use, and costs a CDN dependency and a build mental model.
The existing Phaser project in this workspace is a different genre — a continuous-physics sim — where
Phaser earns its keep. Here it does not.

Supporting choices:

- **HTML/CSS** for the shell, HUD and editor palette. Canvas only for the board.
- **`localStorage`** for best times, last-edited map, mute preference.
- **Web Audio API**, procedurally synthesised SFX (no audio assets) — same approach as the existing
  project, so the `Audio.js` pattern carries over.
- Served as static files. `python -m http.server` / `npx serve` / any static host. Opening
  `index.html` directly via `file://` will *not* work for ES modules or `fetch`, so a local server
  is required — noted in the README.

---

## 4. Architecture

The one structural decision that matters: **the rules engine is pure and DOM-free.**

```
core/        no canvas, no DOM, no timers — deterministic simulation
render/      reads core state, draws it. Owns nothing the rules depend on.
```

`core/` takes a state object and an input, returns a new state. That buys us:

- **Unit tests that run headless** in Node, no browser, no screenshots.
- **Deterministic replays** — a run is just a list of inputs, so "undo" and "replay my best run"
  are free.
- **A solvability checker** — BFS over `core/` proves a map is winnable before it is published.
- Later, a **ghost/replay mode** or a Web Worker, without touching the rules.

### Folder structure

```
furroland/
  index.html                 one page, five screens: title, levels, play, editor, help
  styles.css
  serve.ps1                  a static server on :8137, because ES modules need a real origin
  PLAN.md
  src/
    main.js                  boot, wiring, the rAF loop, level list, legend, share links
    config/
      defaults.js            grid size, tile px, timings, Pom colour
      tiles.js               tile registry: id, char, colour, flags (solid/liquid/hazard)
      creatures.js           creature registry: id, sprite draw fn, brain, speed
      powers.js              power framer registry (bridge, emerald, flip, blast, shots)
    core/                    pure and DOM-free: the whole game is testable without a browser
      Board.js               grid creation, get/set, bounds, iteration
      Rules.js               the step function: move, push, hazard, death, win
      Path.js                BFS and slide routing, line-of-sight, the optimistic solvability check
      Solver.js              search over configurations: crates, ice, gate, key, board changes
      Sim.js                 advances creature clocks, currents and projectiles, owns the tick order
      creatures/
        brains.js            one pure function per creature behaviour
    render/                  reads state, never writes it
      Renderer.js            draws board, entities, Pom, effects
      Pom.js                 the furry sphere, parameterised by colour
      Sprites.js             procedural drawing for rocks, water, lava, creatures
      Palette.js             colour derivation (shade, tint, fur highlight)
      Effects.js             ripples, lava bubbles, death poof, screen shake
    game/
      GameController.js      input -> core intents, state machine (title/playing/dead/won)
      Input.js               keyboard + touch + swipe + tap, key repeat handling
      Hud.js                 lives, timer, moves, level name, toasts, overlays
      Audio.js               Web Audio blips, all synthesised
    editor/
      EditorController.js    paint/place/erase, palette, validation panel, prove-it-solvable
    io/
      MapLoader.js           fetch maps/*.json, drag-and-drop, paste, URL hash
      MapSerializer.js       tiles <-> compact ASCII rows, JSON in/out, the validator
      Share.js               #m=<base64url(JSON)> encode/decode
      Store.js               defensive localStorage wrapper
  maps/
    index.json               the roster: file, name, author, size, tags
    01-first-steps.json … 15-the-hollow-wood.json
  tests/
    index.html               the unit suite, sets window.TEST_RESULTS
    run.js                   134 headless checks against core/
    integration.js           the browser bot, sets window.SELFTEST at index.html#selftest
```

---

## 5. The map file format

Optimised for a human typing it in a text editor. The board is an array of **ASCII rows** — one
character per tile — so a 12×12 map is 12 readable lines. Anything that needs parameters (a
creature's facing, a patrol route) goes in a separate `entities` array.

```json
{
  "name": "Lava Crossing",
  "author": "jonas",
  "version": 1,
  "size": { "cols": 12, "rows": 12 },
  "pom": { "color": "#3b82f6" },
  "start":  { "x": 1,  "y": 10 },
  "finish": { "x": 10, "y": 1 },
  "tiles": [
    "..##......F.",
    "..##........",
    "....~~..##..",
    ".LL..~~.....",
    ".LL....WW...",
    ".....W.WW...",
    "..E..WWW....",
    "..E.........",
    "....>>..##..",
    "S...>>..##..",
    "............",
    "............"
  ],
  "entities": [
    { "kind": "rocky",  "x": 6, "y": 8, "facing": "up" },
    { "kind": "gol",    "x": 2, "y": 4, "facing": "right" },
    { "kind": "medusa", "x": 9, "y": 2, "facing": "left" }
  ]
}
```

### Tile legend

| Char | Tile | Behaviour |
| --- | --- | --- |
| `.` | floor | walkable |
| `#` | rock | blocks Pom and creatures; blocks shots/line-of-sight |
| `W` | water | **drowns** the Pom; blocks creatures; crossable by pushing a crate in |
| `L` | lava | **kills** the Pom; blocks creatures; crossable only by bridge |
| `B` | bridge | walkable over water/lava |
| `~` | sand | walkable, Pom steps at half speed, creatures unaffected |
| `=` | ice | **no footing**: the Pom slides on in the same direction until rock, an arrow, a creature, an object or the edge stops it |
| `,` | grass | walkable; creatures refuse to enter it |
| `T` | tree | blocks the Pom and creatures, but **not** line-of-sight |
| `*` | spike | costs a life, does not end the run |
| `>` `<` `^` `v` | one-way arrow | Pom may not enter against the arrow; creatures ignore arrows |
| `o` | warp hole | a knocked-out monster reappears here if its home tile is covered |
| `1` `2` `3` `4` | current | water with a flow (up/down/left/right); nudges eggs, monster balls and a riding Pom once per tick |
| `S` / `F` | start / finish | sugar for the `start`/`finish` fields, for hand-authoring |
| `H` | heart | collectible; optional objective (see §7) |
| `?` | shot framer | a heart that grants two magic shots; never counts toward the gate |
| `E` | emerald crate | **pushable**, one at a time, never pullable; sinks into water and becomes a footing |
| `C` | jewel box | yields a key once every heart is taken; the key clears the exit |
| `K` | loose key | a key without the box |
| `P` | power framer | grants the next entry of `powers`: `bridge`, `emerald`, `flip`, `blast`, `shots` |
| `G` | egg | a floating shell: push it onto a current, then ride it |

Objects may also be listed in `entities` so they sit on top of a ground tile — a heart on ice, a
crate on a bridge, an egg on water. `start` and `finish` can be written as `def.start`/`def.finish`
fields when they land on a tile that has its own character.

The legend lives in `config/tiles.js` as data, not `if`-chains: each entry declares its character,
colour and flags (`solid`, `liquid`, `hazard`, `pushable`, `blocksSight`). Adding a new tile type is
one registry entry plus one draw function.

### Validation on load

Reject with a clear message, pointing at the offending line:

- rows are ragged, or length ≠ `cols`
- `start`/`finish` missing, out of bounds, or on a solid tile
- no path from start to finish (BFS over `core/Path.js`) → warn "this map may be unsolvable"
- no route once crates, ice, the gate and the key are taken seriously (`core/Solver.js`) → warn
  "no route exists", which is a proof rather than a hunch
- unknown character → report it, don't silently treat it as floor
- `entities` on a solid or out-of-bounds tile

---

## 6. Movement and timing

**Real-time, tile-stepped.** The Pom occupies one tile; a step is a ~110 ms tween between tiles.
Input during a step is buffered one move deep, so holding a key glides smoothly and never feels
sloppy. This keeps the Eggerland feel — you are always *on* a tile, but monsters are always moving.

Tick order, fixed and documented, because creature AI bugs are almost always ordering bugs:

1. consume buffered player input → attempt move/push
2. resolve hazards on the Pom's new tile (water, lava, spike)
3. advance creature clocks; each creature whose clock elapsed picks and applies a move
4. resolve creature/Pom overlap → damage
5. resolve win (Pom on finish)

**Turn-based mode as a map flag.** `"mode": "turn"` makes creatures move exactly once per Pom step.
It is cheap to implement given the fixed tick order, it makes hard puzzles authorable, and it is far
easier to reason about when writing tests. Default is `"realtime"`.

Death: lose a life, brief pause, Pom respawns at `start`, board state resets to the round's initial
configuration (pushed crates back where they were). Out of lives → game over. Undo (`U`) rewinds one
player step from the input log; `R` restarts the map.

---

## 7. Objective variants

The brief says the goal is simply to reach the finish square. That is the default and stays the
default. Two optional layers, both off unless the map asks for them:

- **`collectAll: true`** — hearts must all be collected before the finish tile activates. This is the
  actual Eggerland loop, and it is what makes the "monsters wake up when the last heart is taken"
  trick possible.
- **`timeLimit`** — a countdown, for score attack.

Score for a completed map: `base + timeBonus + livesBonus − movesPenalty`, best per map in
`localStorage`.

---

## 8. Creatures

Each creature is a registry entry: a **brain** (pure function: state → intended move) plus a draw
function. Brains are small and individually testable.

| Creature | Behaviour | Danger | Homage to |
| --- | --- | --- | --- |
| **Boulder** | static, never moves | blocks the path only | Snakey |
| **Hopper** | wanders, bounces off walls; stops and sleeps if you touch it | harmless once asleep, but it blocks you forever | Leeper |
| **Charger** | walks toward you; if aligned on a row/column it rolls in a straight line until it hits something | lethal on contact | Alma |
| **Heave** | slow patrol; when aligned with you it charges and **shoves** you — it does not kill, it pushes you into lava | lethal by relocation | Rocky |
| **Skull** | inert until the last heart is collected, then hunts you (`brain: sleeper`) | lethal on contact | Skull |
| **Spitter** | stationary, faces one way; breathes fire along its row/column when you enter its sight line; blocked by rock and crates, passes through trees | lethal projectile | Gol |
| **Gazer** | stationary; a lethal stare along its row/column, blocked by rock and crates, not by trees | lethal line-of-sight | Medusa |
| **Warden** | paces one axis, hurls a sword down its line of sight; immune to magic shots and to the blast | lethal on contact and at range | Don Medusa |

Line-of-sight and charging both come from `core/Path.js` + a shared `raycast()` helper, so the
projectile and stare creatures are the same code with different consequences. One rule runs through
all of them: **a crate blocks sight**, so a crate shoved along an open lane is a shield. That is the
only answer to a Warden, and *The Hollow Wood* is built around it.

---

## 9. Map editor

Non-negotiable, because "everyone can make their own map" is the brief. The original MSX game
shipped a FIELD construction mode, so this is faithful, not a bonus.

- Click/drag to paint tiles from a palette; a second tab for placing creatures.
- Live validation panel: ragged rows, missing start/finish, **unsolvable** (runs BFS on every edit).
- **Prove it solvable** — the harder search (`core/Solver.js`) runs uncapped and answers in words:
  a route in presses, a proof that no route exists, or an honest "this map uses shells and
  currents, which I do not model". The cheap version of the same question runs on every edit, so a
  crate that can never reach the water is caught while you are still painting it.
- **Playtest** button — jump straight into the map you are editing, then return to the editor.
- Export: download `.json`, copy to clipboard, or copy a shareable URL (`index.html#m=<base64>`).
- Import: drag a `.json` onto the window, paste the text, or paste a share URL.
- The ASCII rows are shown in a textarea beside the grid, kept in sync both ways, so a map can be
  edited by typing or by clicking.

### Two questions about solvability

`Path.unsolvableWhy` is the cheap one: can the Pom *probably* get to the exit, the hearts and the
key, treating water as crossable because crates exist and creatures as things that move. It runs on
every keystroke and catches the common walled-off finish.

`Solver.solveStatic` is the expensive one, and it is the reason the editor can promise anything. It
searches **configurations** — where the Pom is, where every crate and every egg shell is, whether it
is afloat, which hearts are gone, whether the key is in hand, and what the board has become after a
Framer sank or a Flip Framer turned an arrow. So it can say the thing the flood fill cannot:

- *a crate on the far side of the river is not a bridge* — the Pom can never get behind it;
- *that ice lane ends in the water* — you cannot stop halfway down it, so the map is dead;
- *one bridge power is enough, two would be needed for that lava*;
- *that shell is beached on the wrong bank* — shoving it into the drink here launches the Pom into a
  current that carries it past the landing it needed.

Two answers are trustworthy in different directions. Beasts with legs are assumed to step aside and
powers are assumed to be in hand, so **`unsolvable` is a proof** — if no route exists even with those
freedoms, none exists. `solved` is a route the *terrain* allows; whether the creatures allow it is
what the browser bot is for.

Currents are the one mechanic with a clock in them, so they get read twice. The **strict** reading
gives the water a turn after every two presses — slower than a Pom can step, so a route found that
way is one a player can really walk, and it is the route the editor draws. The **free** reading lets
the Pom hold the tide still, which no player can do, and only that search can prove a current map
impossible. A verdict carries `certain: false` when the free reading is the one that answered: the
terrain allows the route, but the search could not show the clock can be beaten.

The frontier is bucketed by presses-plus-distance rather than plain breadth-first: one crate on a
12×12 board is already 20 000 configurations, and a naive search dies on *Crate River*. The distance
is a flood fill over the static terrain to whichever thing is still owed — hearts, then the key, and
only then the exit — and shoving a crate or a shell is charged extra in the *ordering*, never in the
answer, because furniture can be nudged around a board in thousands of ways that change nothing. All
fifteen shipped maps come back `solved` in about 600 ms together, and every proof is walked back
tile by tile through the real rules in the unit suite.

---

## 10. Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Step | Arrows / WASD | swipe on the board, or hold a direction pad |
| Magic shot | `Space` / `X` / `J` | tap the board, or the Shot button |
| Use a power | `E` / `Z` | the Power button |
| Undo / Restart | `U` / `R` | HUD buttons |
| Pause | `P` / `Esc` | HUD button |
| Mute | `M` | HUD button |
| Editor, levels, help | menu | menu |
| Take the highlighted button on a card | `Enter` | tap it |

Touch is a first-class target: the board is one screen, so a swipe-to-step scheme plus an optional
on-screen D-pad covers phones without any on-board clutter. A swipe is one step, and holding a pad
button is a stream of them, exactly like holding an arrow key. Both are driven through the real
input path by the browser suite (`touch › a swipe across the board walks the Pom that way`).

**The card at the end of a run.** Every way a level stops — cleared, out of lives, the last map of
the set, a playtest — puts up a card whose buttons are read by their labels, not by habit: a win
offers *Next level / Replay / Level select*, the end of the set tallies the run and offers
*Level select / Replay ⟨last⟩ / Editor*, a death offers *Restart / Level select*, and a playtest win
goes *Back to the editor*. The mapping lives in one place (`OVERLAY_SLOTS` and `overlayActions()` in
`main.js`) so a label and its action can never drift apart, and pausing a run that is already over is
a no-op rather than a fourth card. `Enter` takes the highlighted button, so a run can be walked to
its end without finding the mouse.

---

## 11. Milestones

Each one ends with something runnable. I'd build in this order.

1. **Walking skeleton** — `index.html`, canvas, a hard-coded 12×12 board, arrow keys move the Pom
   tile to tile, rocks block. *Done.*
2. **The Pom** — procedural furry sphere, configurable colour, eyes that track facing, walk squash
   and idle bob. *Done: one hex value in the map file recolours it.*
3. **Core rules, headless** — `Board`, `Rules`, `Path` with tests in `tests/`. No rendering. *Done.*
4. **Map loading** — JSON format, ASCII rows, tile legend, validation errors that name the line.
   *Done.*
5. **Hazards** — water drowns, lava kills, spikes cost a life, lives + respawn + undo/restart. *Done.*
6. **Pushable crates** — push-not-pull, one crate per push, crate fills water, crate blocks sight.
   *Done.*
7. **Creatures** — Boulder, Hopper, Charger, then Spitter, Gazer, Heave, Skull, Warden. *Done:
   eight kinds, each with its own brain and an `homage` note.*
8. **HUD + polish** — lives, timer, moves, level name, death/win effects, procedural audio, pause.
   *Done.*
9. **Editor** — paint, validate, playtest, export/import. *Done, including a turn/realtime switch.*
10. **Sharing + persistence** — URL hash maps, best scores, a map list screen. *Done.*

Then the parts the plan only hinted at, each shipped with tests:

- **Hearts gate the exit**, jewel box + key clear the rest, shot framers grant ammunition without
  counting toward the gate.
- **Warp holes**, one-way arrows and the `flip` power.
- **Currents and eggs** — water with a flow, rideable shells, paddling sideways, beaching.
- **Turn mode** — `mode: "turn"` gives the world exactly one step per Pom step, while timers stay
  on the real clock.
- **Ice** — a slick tile the Pom cannot stop on. Routing, solvability checks and the test bot all
  had to learn to think in *landings* rather than tiles (`Path.stepLanding`, `bfsSlide`).
- **Overlay objects** — any object may be listed in `entities` so it sits on a tile that already
  has its own character: a heart on ice, a crate on a bridge, an egg on water.
- **Fifteen shipped maps**, each re-validated (size, reachability, solvability) by the unit suite and
  driven end to end by the browser bot. Between them they use every tile, every creature and every
  power in the registry. *The Ice Mill* puts two crossing tricks in one room: crates that sink into a
  current and stand there as a bridge, and a shell to ride instead. *The Hollow Wood* turns the crate
  around: a crate also blocks a gunner's line of sight, so shoving one along a grass lane in front of
  you is the only way past a Warden, which cannot be shot or blasted.

---

## 12. Testing

Two suites, both self-reporting: `tests/index.html` sets `window.TEST_RESULTS`, `index.html#selftest`
sets `window.SELFTEST`.

- **Unit (139 checks, no DOM):** `Rules` — every move, push, hazard, death and win transition;
  `Path` — BFS and slide routing; `Solver` — the configuration search; `brains` — each creature's
  intended move on a hand-drawn board; `MapSerializer` — tiles ↔ ASCII round trips and the
  validator's errors; `Sim` — respawn, currents, turn mode.
- **Golden maps:** every shipped map is re-validated (rows, entities, creatures on ground they can
  actually stand on) and flood-filled for reachability and solvability, so a rules change that
  breaks a level fails the build. Each one also has to survive a trip through a share link.
- **Proof, then replay:** all fifteen shipped maps are searched to a route, and each route is then
  walked back through the real `Rules` and `Sim` — pushes, sinks, ice slides, currents, powers, gate
  and key included — landing on the tile the proof named at every step and ending in a win. The
  solver and the game agree on every map, which is the check that keeps the editor's promise honest.
- **Fuzzing:** a seeded random walk over all shipped maps plus twelve generated ones presses keys,
  fires shots, spends powers and undoes for 900 ticks, checking a list of invariants after every
  tick — nothing off the board, nothing inside rock, two bodies never on one tile, no beast resting
  on grass or open water, every timer finite. A second pass replays the same presses and demands an
  identical board. This is what found a warden parked on grass in *The Whistle Fields*, and the
  rule hole where a monster could step onto grass to eat you if you were standing there.
- **Integration (66 checks, real browser):** the shipped levels driven end to end through the real
  input path by a small bot — walking, pushing, riding currents, sliding on ice, shielding a sword
  with a crate, turn mode, the editor and its solver verdicts, share links, level progression, the
  cards at the end of a run (win, death, end of set, playtest: every button doing what its label
  says), tab-switch pausing and touch.
- **Manual:** a short checklist per milestone, in the same style as the existing project's
  `game-plan.md` "Verified" section.

---

## 13. Tuning knobs

Everything gameplay-relevant in `src/config/`:

- `defaults.js` — `grid.cols/rows` (12/12), `tilePx`, `stepMs`, `player.color`
- `tiles.js` — per-tile colour and flags
- `creatures.js` — per-creature `tickMs`, `sightRange`, `lethal`, `pushable`

---

## 14. Open decisions

1. **Real-time or turn-based?** Plan is real-time with a per-map `turn` flag. If you want a pure
   puzzle game, turn-based-only is simpler and I'd cut the creature clocks entirely.
2. **Do we want hearts/collectibles at all**, or is "reach the finish tile" the whole game? The
   brief says the latter; hearts are what make the trickier Eggerland puzzles possible.
3. **Pushable crates — in or out?** They are the deepest mechanic in the original and the only way
   to cross water. They also make unwinnable states possible, hence undo.
4. **Multiple maps per session** (a level list / progression) or one map at a time?
5. **Name.** Furroland and Pom are placeholders.
