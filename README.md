# Card Game MVP

A 1v1 online digital card game built with:
- **Client**: Phaser 3 + TypeScript + Vite
- **Backend**: SpacetimeDB (Rust module, authoritative server)
- **Card data**: CSV files in `/data/` (exported from your XLSX)

---

## Repository Structure

```
/client-new      Phaser 3 TypeScript client
/server          SpacetimeDB Rust module
/shared          Auto-generated card definitions (shared by client + server)
/data            cards.csv, decks_p1.csv, decks_p2.csv (your CSV exports)
/scripts         CSV ingestion, validation, and codegen
```

---

## Prerequisites

| Tool | Version | Install |
|------|---------|---------|
| Node.js | ≥ 18 | https://nodejs.org |
| Rust | stable | https://rustup.rs |
| SpacetimeDB CLI | 0.12 | https://spacetimedb.com/install |

Install SpacetimeDB CLI:
```bash
curl -sSf https://install.spacetimedb.com | sh
```

---

## 1. Place Your CSVs in /data

The game reads card definitions exclusively from CSV files.
**Do not hand-edit `/shared/card_defs.ts` or `/server/src/card_defs.rs`** — they are generated.

### cards.csv

Export your card spreadsheet to `/data/cards.csv`.
Required columns (names configurable in `/scripts/schema.json`):

| Column | Description |
|--------|-------------|
| `card_id` | Unique identifier e.g. `CARD_001` |
| `display_name` | Name shown in game |
| `type` | `Monster` or `Attachment` |
| `side` | `A` or `B` (double-sided cards have two rows) |
| `life_max` | Maximum life |
| `force_cap` | Maximum force |
| `attack_damage` | Damage dealt when attacking |
| `ability1_name` … `ability3_name` | Ability names (optional) |
| `ability1_force_cost` … | Force cost |
| `ability1_extra_life_cost` … | Extra life cost (paid after force) |
| `ability1_effect_type` … | One of: `DamageTarget HealSelf GainForce DrawCards FlipSide Detach` |
| `ability1_effect_amount` … | Numeric amount |
| `ability1_target` … | One of: `EnemyMonster EnemyPlayer FriendlyMonster Self Any` |
| `ability1_consumes_readiness` … | `true` or `false` |
| `other_side_card_id` | card_id of the B-side card (optional) |

### decks_p1.csv / decks_p2.csv

| Column | Description |
|--------|-------------|
| `card_id` | Must match a card in cards.csv |
| `count` | Number of copies |

Total must equal 40 (configurable via `schema.json → decks.deckSize`).

### Editing schema.json

`/scripts/schema.json` is the single place to change expected column names:

```json
{
  "cards": {
    "required": ["card_id", "display_name", "type", "side", "life_max", "force_cap", "attack_damage"],
    ...
  },
  "decks": {
    "required": ["card_id", "count"],
    "deckSize": 40
  }
}
```

If your CSV uses different column names, update `schema.json` and re-run codegen.

---

## 2. Run Codegen (CSV → TypeScript + Rust)

```bash
cd scripts
npm install
npx ts-node --esm ingest.ts
```

On success you will see:
```
✅ Ingested 10 cards from cards.csv
✅ Validated decks_p1.csv: 40 cards
✅ Validated decks_p2.csv: 40 cards
✅ Generated /shared/card_defs.ts
✅ Generated /server/src/card_defs.rs
✨ Codegen complete!
```

On error you will see a clear message:
```
❌ INGESTION ERROR: Missing required columns in cards.csv:
  - force_cap
  - attack_damage

Found columns: card_id, display_name, type, side, life, cap, atk
Edit /scripts/schema.json to match your CSV column names.
```

---

## 3. Run the SpacetimeDB Module

```bash
# Start local SpacetimeDB server
spacetime start

# In a new terminal, publish the module
cd server
spacetime publish card-game --skip-clippy

# Verify it's running
spacetime logs card-game
```

The server listens on `ws://localhost:3000` by default.

> **Note:** If your SpacetimeDB host differs, edit `SPACETIMEDB_HOST` in  
> `/client-new/src/helpers/SpacetimeHelper.ts`

---

## 4. Run the Client

```bash
cd client-new
npm install
npm run dev
```

Open http://localhost:8080 in your browser.

---

## 5. Run Server Tests

The simulation harness runs deterministic rule tests without a live database:

```bash
cd server
cargo test
```

Expected output:
```
running 16 tests
test tests::test_deck_draw_reduces_deck_count ... ok
test tests::test_deck_out_returns_error ... ok
test tests::test_siphon_converts_life_to_force ... ok
...
test result: ok. 16 passed; 0 failed
```

---

## 6. How to Play (Two Browser Windows)

### Setup
1. Open **Window A** → http://localhost:8080
2. Open **Window B** → http://localhost:8080 (different browser or Incognito)

### Lobby
1. **Window A**: Enter name → click **CREATE MATCH**
2. **Window A**: Copy the 6-character match code shown in the lobby
3. **Window B**: Enter name → paste code → click **JOIN MATCH**
4. Both windows: Click **Submit Deck P1** or **Submit Deck P2**
5. Both windows: Click **READY UP**
6. Either window: Click **START MATCH** (appears when both are ready)

### Playing
The active player's window shows **YOUR TURN** in the phase bar.

**Phases** (cycle each turn):
1. **Start** — Auto: draw 1 card, ready all your cards
2. **Main** — Play cards, siphon, activate abilities
3. **Combat** — Attack with ready monsters
4. **End** — Click **End Turn ⏎**

**Playing a Monster** (Main phase):
- Click a Monster card in your hand → it moves to the board
- One Monster per turn maximum

**Playing an Attachment** (Main phase):
- Click an Attachment card in hand → message prompts you to pick a host
- Click a friendly Monster on board to attach it

**Siphoning** (Main phase):
- Click a board card → click **Siphon** in the action panel
- Converts 2 Life → 2 Force (server validates limits)

**Using Abilities** (Main phase):
- Click a board card → click ability button in the action panel
- If the ability needs a target, click the target card/player

**Attacking** (Combat phase):
- Click **Next Phase ▶** to enter Combat
- Click your Monster → click **Attack**
- Click an enemy Monster (or enemy player if they have no Monsters)

**Winning**:
- Reduce opponent Life to 0
- Opponent clicks **Concede ✕**
- Opponent's deck empties and they must draw

**Rules Reference**:
- Click **Rules ?** at any time for the full in-game rules panel

---

## Architecture Notes

```
CSV files (/data/)
     │
     ▼
/scripts/ingest.ts          (validation + codegen)
     │              │
     ▼              ▼
/shared/            /server/src/
card_defs.ts        card_defs.rs
     │                   │
     ▼                   ▼
Phaser client       SpacetimeDB module
(read-only defs)    (authoritative rules)
     │                   ▲
     └── reducers ───────┘
         (all state changes go through server)
```

- **Client is never authoritative.** All game logic runs in the Rust module.
- Clients call reducers and subscribe to table updates.
- Card definitions are identical on both sides (generated from same CSV).

---

## Customising Card Column Names

If your XLSX/CSV uses different column headers (e.g. `HP` instead of `life_max`):

1. Edit `/scripts/schema.json`:
   ```json
   "required": ["card_id", "display_name", "type", "side", "HP", "force_cap", "attack_damage"]
   ```
2. The validation error message will tell you exactly which columns are missing vs found.
3. Re-run codegen after editing.

> The codegen script reads column names from `schema.json`, so you never need  
> to edit the ingestion code itself.

