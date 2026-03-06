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
gameframework/
  server/          # Rust SpacetimeDB module (game logic)
  client-new/      # Phaser 3 + TypeScript client (Vite)
  shared/          # Shared TypeScript card definitions
  scripts/         # Data ingestion (CSV → generated code)
  data/            # Card and deck CSVs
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

```sh
cd server
cargo test
```

Expected output:
```
running N tests
test tests::... ok
...
test result: ok. N passed; 0 failed
```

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
spacetime publish card-game --server maincloud --clear-database
```

- **Self-hosted**: Deploy SpacetimeDB on a VPS and point the CLI at it.

### Update the client to point at the hosted server

Edit `client-new/src/helpers/SpacetimeHelper.ts`:

```ts
export const SPACETIMEDB_HOST = "wss://your-instance.spacetimedb.com";
export const MODULE_NAME = "card-game";
```

Then rebuild:

```sh
npm run build
```

### Upload to itch.io

1. Zip the contents of `client-new/dist/` (not the folder itself — the `index.html` must be at the root of the zip).
2. On itch.io, create a new project → **HTML** kind.
3. Upload the zip.
4. Tick **"This file will be played in the browser"**.
5. Set the viewport size (the game runs at **800 × 600** by default).
6. Publish.

> **Note:** itch.io serves games over HTTPS. Make sure your SpacetimeDB host URL uses `wss://` (WebSocket Secure), not `ws://`.

---

## Environment Variables (Optional)

You can override the SpacetimeDB host at build time using a `.env` file in `client-new/`:

```
VITE_STDB_HOST=wss://your-instance.spacetimedb.com
VITE_MODULE_NAME=card-game
```

Then update `SpacetimeHelper.ts` to read:
```ts
export const SPACETIMEDB_HOST = import.meta.env.VITE_STDB_HOST ?? "ws://localhost:3000";
export const MODULE_NAME = import.meta.env.VITE_MODULE_NAME ?? "card-game";
```

---

## Quick Reference

| Task | Command |
|---|---|
| Start local DB | `spacetime start` |
| Publish module | `cd server && spacetime publish card-game --clear-database` |
| Dev client | `cd client-new && npm run dev` |
| Run tests | `cd server && cargo test` |
| Regen card data | `cd scripts && npx ts-node ingest.ts` |
| Production build | `cd client-new && npm run build` |

