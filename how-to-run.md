# How to Run — Card Game MVP

This guide covers how to run the game locally for development and testing, and how to prepare it for an itch.io release.

---

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| **Node.js** | 18+ | [nodejs.org](https://nodejs.org) |
| **Rust** | stable (1.75+) | [rustup.rs](https://rustup.rs) |
| **SpacetimeDB CLI** | 0.12.x | [spacetimedb.com/install](https://spacetimedb.com/install) |
| **npm** | bundled with Node | — |

Verify your installs:
```sh
node --version
rustc --version
spacetime version
```

---

## Project Structure

```
phaser-2d-multiplayer-2021-update/
  server/                  # Rust SpacetimeDB module (game logic)
    src/lib.rs             #   Reducers and table definitions
    src/card_defs.rs       #   Generated card data (auto-overwritten by ingest)
    simulation-tests/      #   Standalone test crate (no SpacetimeDB ABI needed)
  client-new/              # Phaser 3 + TypeScript client (Vite)
  shared/                  # Shared TypeScript card definitions
  scripts/                 # Data ingestion (CSV → generated code)
  data/                    # Card and deck CSVs
```

---

## 1. Start the SpacetimeDB Local Server

```sh
spacetime start
```

This starts a local SpacetimeDB instance at `ws://localhost:3000`.  
Leave this terminal running in the background.

---

## 2. Publish the Server Module

From the `server/` directory:

```sh
cd server
spacetime publish card-game --clear-database
```

- `card-game` is the module name the client connects to (set in `client-new/src/helpers/SpacetimeHelper.ts`).
- `--clear-database` wipes any previous state. Omit this on subsequent publishes if you want to preserve data.

To verify the module is running:
```sh
spacetime logs card-game
```

---

## 3. Run the Client (Dev Mode)

```sh
cd client-new
npm install
npm run dev
```

Opens the game at **http://localhost:8080** in your browser.

Hot-reload is enabled — any change to `client-new/src/` will refresh automatically.

---

## 4. Test a Full Match (Two Browser Windows)

1. Open **http://localhost:8080** in Window A.
2. Open **http://localhost:8080** in Window B (or a private/incognito window — SpacetimeDB assigns each a unique identity via `localStorage`).
3. In Window A — enter a display name → click **CREATE MATCH**.
4. You will be taken to the lobby and shown a **6-character match code** (e.g. `XQ3KPZ`).
5. In Window B — enter a display name → paste the code → click **JOIN MATCH**.
6. Both players click **Submit Deck** (`P1` or `P2` — both use the same 40-card pool for now).
7. Both players click **Ready Up**.
8. Either player clicks **Start Match**.
9. The match begins!

> **Tip:** Use two different browsers (e.g. Chrome + Firefox) to avoid shared localStorage identity collisions.

---

## 5. Run the Server Tests

The server includes a deterministic simulation test suite that exercises all game-logic rules without requiring a live SpacetimeDB instance.

The tests live in `server/simulation-tests/` — a standalone crate with no SpacetimeDB dependency, which avoids linker errors caused by SpacetimeDB's WASM-only host ABI.

```sh
cd server
cargo test -p simulation-tests
```

Expected output:
```
running 22 tests
test simulation::tests::test_combat_kills_target ... ok
test simulation::tests::test_deck_draw_reduces_deck_count ... ok
...
test result: ok. 22 passed; 0 failed; 0 ignored
```

> **Note:** Do **not** run plain `cargo test` from the `server/` directory — it will fail to link because the SpacetimeDB host ABI functions (`datastore_insert_bsatn`, `console_log`, etc.) only exist inside the WASM runtime. Always use `cargo test -p simulation-tests` for native test runs.

---

## 6. Regenerate Card Data (Optional)

If you modify `data/cards.csv` or `data/decks_p1.csv` / `data/decks_p2.csv`, regenerate the shared code:

```sh
cd scripts
npm install
npx ts-node ingest.ts
```

This overwrites:
- `shared/card_defs.ts` — TypeScript card definitions used by the client
- `server/src/card_defs.rs` — Rust card definitions used by the server

Then re-publish the server module (step 2) and restart the client dev server (step 3).

---

## 7. Production Build (for itch.io)

### Build the client

```sh
cd client-new
npm run build
```

Output lands in `client-new/dist/`. This is a fully static bundle (HTML + JS + assets).

### Deploy the server

For a public release you need a hosted SpacetimeDB instance. Options:

- **SpacetimeDB Maincloud** (recommended): Create an account at [spacetimedb.com](https://spacetimedb.com), then:

```sh
spacetime publish your-unique-module-name --server maincloud --delete-data always
```

> **Important — choose a unique module name.** Module names on maincloud are global. Generic names like `card-game` are already taken and will give you this error on publish:
> ```
> Error: insertion error on table `top_level_domain`: duplicate unique column
> ```
> Pick something specific to you, e.g. `alice-card-game` or `netbattle-2026`. The name must match the regex `^[a-z0-9]+(-[a-z0-9]+)*$` (lowercase letters, numbers, hyphens only).

- **Self-hosted**: Deploy SpacetimeDB on a VPS and point the CLI at it.

### Update the client to point at the hosted server

Edit `client-new/.env.production` (created for you at the root of `client-new/`):

```
VITE_STDB_HOST=wss://maincloud.spacetimedb.com
VITE_MODULE_NAME=your-unique-module-name
```

Replace `your-unique-module-name` with exactly the same name you passed to `spacetime publish`.

The `.env` file (for local dev) stays as-is:
```
VITE_STDB_HOST=ws://localhost:3000
VITE_MODULE_NAME=card-game
```

Vite automatically uses `.env.production` values when you run `npm run build`, so no source code changes are needed.

### Upload to itch.io

1. Zip the contents of `client-new/dist/` (not the folder itself — the `index.html` must be at the root of the zip).
2. On itch.io, create a new project → **HTML** kind.
3. Upload the zip.
4. Tick **"This file will be played in the browser"**.
5. Set the viewport size (the game runs at **800 × 600** by default).
6. Publish.

> **Note:** itch.io serves games over HTTPS. Make sure your SpacetimeDB host URL uses `wss://` (WebSocket Secure), not `ws://`.

---

## Environment Variables

`SpacetimeHelper.ts` already reads host and module name from Vite env vars. Two `.env` files in `client-new/` control this:

**`client-new/.env`** (local dev — committed to source control):
```
VITE_STDB_HOST=ws://localhost:3000
VITE_MODULE_NAME=card-game
```

**`client-new/.env.production`** (maincloud — edit before each production build):
```
VITE_STDB_HOST=wss://maincloud.spacetimedb.com
VITE_MODULE_NAME=your-unique-module-name
```

`npm run dev` uses `.env`. `npm run build` uses `.env.production`. No source code edits needed to switch environments.

---

## Quick Reference

| Task | Command |
|---|---|
| Start local DB | `spacetime start` |
| Publish module | `cd server && spacetime publish card-game --clear-database` |
| Dev client | `cd client-new && npm run dev` |
| Run tests | `cd server && cargo test -p simulation-tests` |
| Regen card data | `cd scripts && npx ts-node ingest.ts` |
| Production build | `cd client-new && npm run build` |

