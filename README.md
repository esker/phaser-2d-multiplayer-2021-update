# Phaser 2D Multiplayer Card Game

This repository contains a 1v1 online card game prototype.

Primary stack:
- Client: Phaser 3 + TypeScript + Vite (`client-new/`)
- Authoritative server: SpacetimeDB module in Rust (`server/`)
- Shared generated card definitions (`shared/`)
- CSV ingestion/codegen scripts (`scripts/`)

Also included:
- Legacy Socket.IO prototype server (`server.js`, root `package.json`)

## Repository Layout

```text
client-new/   Modern Phaser + TS client
server/       Rust SpacetimeDB module
shared/       Generated shared definitions
scripts/      CSV validation + codegen (TypeScript)
data/         cards.csv and deck CSVs
client/       Older client (legacy)
server.js     Older Node/Socket.IO server (legacy)
```

## Prerequisites

Install these tools first:
- Node.js 18+
- npm 9+
- Rust stable
- SpacetimeDB CLI 0.12.x

Verify:

```bash
node --version
npm --version
rustc --version
spacetime version
```

## Quick Start (Recommended Path)

Run these in separate terminals.

1. Start local SpacetimeDB:

```bash
spacetime start
```

2. Publish the game module:

```bash
cd server
spacetime publish card-game --clear-database
```

3. Start the client:

```bash
cd client-new
npm install
npm run dev
```

4. Open the game:
- <http://localhost:8080>

## Play a Local 2-Player Match

1. Open `http://localhost:8080` in two browser windows (or normal + incognito).
2. Window A: enter name, click **CREATE MATCH**, copy match code.
3. Window B: enter name, paste code, click **JOIN MATCH**.
4. Both players submit a deck (`p1`/`p2`) and click ready.
5. Start the match.

## Regenerate Card Data (When CSVs Change)

If you edit files in `data/`, regenerate definitions:

```bash
cd scripts
npm install
npm run ingest
```

This updates:
- `shared/card_defs.ts`
- `server/src/card_defs.rs`

After regenerating, re-publish server module:

```bash
cd server
spacetime publish card-game --clear-database
```

## Run Tests

Server tests:

```bash
cd server
cargo test
```

## Configuration

Client connection defaults are set in:
- `client-new/src/helpers/SpacetimeHelper.ts`

Current defaults:
- `SPACETIMEDB_HOST = "ws://localhost:3000"`
- `MODULE_NAME = "card-game"`

If you deploy remotely, update these values and use `wss://`.

## Legacy Prototype (Optional)

This repo also includes an older Node/Socket.IO prototype server at root:

```bash
npm install
npm start
```

Use this only if you specifically want the legacy path. The actively maintained setup in this repo is `client-new/ + server/`.

## Troubleshooting

- `spacetime: command not found`
  - Reinstall SpacetimeDB CLI and restart shell.

- Client loads but cannot connect
  - Confirm `spacetime start` is running.
  - Confirm module published as `card-game`.
  - Confirm host/module constants in `client-new/src/helpers/SpacetimeHelper.ts`.

- Reducers or card behavior do not match CSV edits
  - Re-run `npm run ingest` in `scripts/`.
  - Re-publish module from `server/`.
