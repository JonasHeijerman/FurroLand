# Furroland

A small web game about a spherical furry creature called the Pom, walking a tile board in real time
past hazards and creatures. Modelled on Eggerland (*The Adventures of Lolo*, HAL Laboratory, 1985).

No build step, no dependencies, no bundler: plain ES modules, Canvas 2D, and every piece of art and
sound generated in code.

The look is chunky 8-bit with painterly detail: every tile, item and creature is a hand-drawn pixel
grid turned into a cached bitmap — grain, bevels and a warm torch-lit vignette over the board — so
nothing is a flat vector and nothing is a downloaded image either. See `src/render/PixelArt.js`.

## Running it

**The game needs a web address, not a double-click.** `index.html` loads one ES module
(`src/main.js`), and that module fetches the map files. Browsers refuse both of those on a `file://`
page, so opening the file directly gives a blank board with dead buttons — the page will say so if
you do.

Start the little server that lives beside it:

```
cd furroland
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

then open **http://localhost:8137/** in Chrome, Firefox or Edge. `Ctrl+C` stops it; `-Port 8138` if
8137 is taken. Any other static server works just as well, from this folder:

```
python -m http.server 8137
npx http-server -p 8137
```

To share a level, use the editor's **Copy link** or **Download** — a whole map is a few hundred bytes
of JSON, and the Levels tab loads it back by paste, file drop or link.

## Running it with Docker

The whole site goes into a small nginx image listening on port 8000, on an external `web` network,
ready for a reverse proxy:

```
docker compose up -d --build
```

The `web` network must exist (`docker network create web`). From Caddy, on the same network:

```
furroland.example.com {
    reverse_proxy furroland:8000
}
```

Scores and settings live in the browser's `localStorage`, so there is nothing to persist on the
server — no volumes, no database.

## Tests

Both suites report themselves to a window global, so they run in any browser:

- **Unit** — open <http://localhost:8137/tests/index.html>, then read `window.TEST_RESULTS` in the
  console. 139 checks over the rules, pathfinding, the solver, the creature brains, the map format
  and the simulation, plus every shipped map re-validated and re-proved.
- **Integration** — open <http://localhost:8137/#selftest> and wait about 100 seconds. A bot plays
  the shipped levels through the real input path and checks the editor, share links, progression and
  the cards at the end of a run. 67 checks. `window.SELFTEST` has the result.

## Making a map

The editor's **Help** tab, or `PLAN.md`, which also explains the mechanics, the map format and what
the solver will and will not promise about a board.
