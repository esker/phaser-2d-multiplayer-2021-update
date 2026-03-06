#!/usr/bin/env node
/**
 * CSV ingestion + validation + codegen
 * Reads /data/cards.csv and /data/decks_*.csv
 * Outputs /shared/card_defs.ts and /server/src/card_defs.rs
 *
 * Column names are configured in /scripts/schema.json — edit that file
 * to match your CSV exports. Do NOT edit the generated output files.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs   = require("fs")   as typeof import("fs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require("path") as typeof import("path");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parse } = require("csv-parse/sync") as typeof import("csv-parse/sync");

const ROOT          = path.resolve(__dirname, "..");
const DATA_DIR      = path.join(ROOT, "data");
const SHARED_DIR    = path.join(ROOT, "shared");
const SERVER_SRC    = path.join(ROOT, "server", "src");
const SCHEMA_PATH   = path.join(__dirname, "schema.json");

// ─── Types ────────────────────────────────────────────────────────────────────

interface Schema {
  cards: {
    required: string[];
    optional: string[];
    validTypes: string[];
    validSides: string[];
    validEffectTypes: string[];
    validTargets: string[];
  };
  decks: { required: string[]; deckSize: number; };
}

interface AbilityDef {
  name: string; forceCost: number; extraLifeCost: number;
  effectType: string; effectAmount: number; target: string; consumesReadiness: boolean;
}

interface SideDef {
  lifeMax: number; forceCap: number; attackDamage: number; abilities: AbilityDef[];
}

interface CardDef {
  cardId: string; displayName: string; type: "Monster" | "Attachment";
  sideA: SideDef; sideB: SideDef | null; otherSideCardId: string | null;
}

// ─── Utilities ────────────────────────────────────────────────────────────────

function fail(msg: string): never {
  console.error(`\n❌ INGESTION ERROR: ${msg}\n`);
  process.exit(1);
}

function warn(msg: string): void { console.warn(`⚠️  WARNING: ${msg}`); }

function loadSchema(): Schema {
  if (!fs.existsSync(SCHEMA_PATH)) fail(`schema.json not found at ${SCHEMA_PATH}`);
  return JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8")) as Schema;
}

function readCsv(filePath: string): Record<string, string>[] {
  if (!fs.existsSync(filePath)) fail(`CSV file not found: ${filePath}`);
  return parse(fs.readFileSync(filePath, "utf8"), {
    columns: true, skip_empty_lines: true, trim: true,
    relax_column_count: true,
  }) as Record<string, string>[];
}

function validateColumns(rows: Record<string, string>[], required: string[], filePath: string): void {
  if (rows.length === 0) fail(`CSV file is empty: ${filePath}`);
  const actual  = Object.keys(rows[0]);
  const missing = required.filter((c) => !actual.includes(c));
  if (missing.length > 0) {
    fail(
      `Missing required columns in ${path.basename(filePath)}:\n` +
      missing.map((c) => `  - ${c}`).join("\n") +
      `\n\nFound columns: ${actual.join(", ")}\n` +
      `\nEdit /scripts/schema.json to match your CSV column names.`
    );
  }
}

function toInt(val: string, field: string, cardId: string): number {
  const n = parseInt(val ?? "0", 10);
  if (isNaN(n)) fail(`Card ${cardId}: field "${field}" must be an integer, got "${val}"`);
  return n;
}

function toBool(val: string): boolean { return val?.toLowerCase() === "true"; }

// ─── Parsing ──────────────────────────────────────────────────────────────────

function parseAbility(
  prefix: string, row: Record<string, string>, schema: Schema, cardId: string
): AbilityDef | null {
  const name = row[`${prefix}_name`]?.trim();
  if (!name) return null;

  const effectType = row[`${prefix}_effect_type`]?.trim();
  if (!schema.cards.validEffectTypes.includes(effectType)) {
    fail(`Card ${cardId}: ability "${name}" has invalid effect_type "${effectType}". Valid: ${schema.cards.validEffectTypes.join(", ")}`);
  }
  const target = row[`${prefix}_target`]?.trim();
  if (!schema.cards.validTargets.includes(target)) {
    fail(`Card ${cardId}: ability "${name}" has invalid target "${target}". Valid: ${schema.cards.validTargets.join(", ")}`);
  }
  return {
    name,
    forceCost:         toInt(row[`${prefix}_force_cost`],       `${prefix}_force_cost`,       cardId),
    extraLifeCost:     toInt(row[`${prefix}_extra_life_cost`],   `${prefix}_extra_life_cost`,  cardId),
    effectType,
    effectAmount:      toInt(row[`${prefix}_effect_amount`],     `${prefix}_effect_amount`,    cardId),
    target,
    consumesReadiness: toBool(row[`${prefix}_consumes_readiness`]),
  };
}

function parseSide(row: Record<string, string>, schema: Schema, cardId: string): SideDef {
  const abilities: AbilityDef[] = [];
  for (const p of ["ability1", "ability2", "ability3"]) {
    const ab = parseAbility(p, row, schema, cardId);
    if (ab) abilities.push(ab);
  }
  return {
    lifeMax:      toInt(row["life_max"],      "life_max",      cardId),
    forceCap:     toInt(row["force_cap"],     "force_cap",     cardId),
    attackDamage: toInt(row["attack_damage"], "attack_damage", cardId),
    abilities,
  };
}

function ingestCards(schema: Schema): Map<string, CardDef> {
  const filePath = path.join(DATA_DIR, "cards.csv");
  const rows = readCsv(filePath);
  validateColumns(rows, schema.cards.required, filePath);

  const byId = new Map<string, Record<string, string>[]>();
  for (const row of rows) {
    const id = row["card_id"]?.trim();
    if (!id) fail(`Row missing card_id: ${JSON.stringify(row)}`);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id)!.push(row);
  }

  const cards = new Map<string, CardDef>();
  for (const [cardId, cardRows] of byId) {
    const sideARow = cardRows.find((r) => r["side"]?.trim().toUpperCase() === "A");
    const sideBRow = cardRows.find((r) => r["side"]?.trim().toUpperCase() === "B");
    if (!sideARow) fail(`Card ${cardId} has no Side A row`);

    const type = sideARow["type"]?.trim() as "Monster" | "Attachment";
    if (!schema.cards.validTypes.includes(type)) {
      fail(`Card ${cardId}: invalid type "${type}". Valid: ${schema.cards.validTypes.join(", ")}`);
    }
    const displayName = sideARow["display_name"]?.trim();
    if (!displayName) fail(`Card ${cardId}: missing display_name`);

    const sideA = parseSide(sideARow, schema, cardId);
    const sideB = sideBRow ? parseSide(sideBRow, schema, cardId) : null;
    const otherSideCardId = sideARow["other_side_card_id"]?.trim() || null;

    if (sideA.lifeMax <= 0) warn(`Card ${cardId}: life_max is ${sideA.lifeMax}`);
    cards.set(cardId, { cardId, displayName, type, sideA, sideB, otherSideCardId });
  }

  console.log(`✅ Ingested ${cards.size} cards from cards.csv`);
  return cards;
}

function ingestDeck(filePath: string, schema: Schema, cards: Map<string, CardDef>): void {
  const rows = readCsv(filePath);
  validateColumns(rows, schema.decks.required, filePath);
  let total = 0;
  for (const row of rows) {
    const cardId = row["card_id"]?.trim();
    const count  = toInt(row["count"], "count", cardId ?? "?");
    if (!cards.has(cardId)) fail(`Deck ${path.basename(filePath)}: card_id "${cardId}" not found in cards.csv`);
    total += count;
  }
  if (total !== schema.decks.deckSize) {
    fail(`Deck ${path.basename(filePath)}: total ${total} cards, expected ${schema.decks.deckSize}. Edit /scripts/schema.json to change deckSize.`);
  }
  console.log(`✅ Validated ${path.basename(filePath)}: ${total} cards`);
}

// ─── TypeScript codegen ───────────────────────────────────────────────────────

function genAbilityTs(ab: AbilityDef): string {
  return `{
      name: ${JSON.stringify(ab.name)},
      forceCost: ${ab.forceCost},
      extraLifeCost: ${ab.extraLifeCost},
      effectType: ${JSON.stringify(ab.effectType)} as EffectType,
      effectAmount: ${ab.effectAmount},
      target: ${JSON.stringify(ab.target)} as TargetRule,
      consumesReadiness: ${ab.consumesReadiness},
    }`;
}

function genSideTs(side: SideDef): string {
  return `{
    lifeMax: ${side.lifeMax},
    forceCap: ${side.forceCap},
    attackDamage: ${side.attackDamage},
    abilities: [${side.abilities.map(genAbilityTs).join(", ")}],
  }`;
}

function generateTs(cards: Map<string, CardDef>): string {
  const entries = [...cards.values()].map((c) =>
    `  ${JSON.stringify(c.cardId)}: {
    cardId: ${JSON.stringify(c.cardId)},
    displayName: ${JSON.stringify(c.displayName)},
    type: ${JSON.stringify(c.type)} as CardType,
    sideA: ${genSideTs(c.sideA)},
    sideB: ${c.sideB ? genSideTs(c.sideB) : "null"},
    otherSideCardId: ${c.otherSideCardId ? JSON.stringify(c.otherSideCardId) : "null"},
  }`
  ).join(",\n");

  return `// AUTO-GENERATED by /scripts/ingest.ts — DO NOT EDIT MANUALLY
// Re-run: cd scripts && npm install && npx ts-node ingest.ts

export type CardType = "Monster" | "Attachment";
export type EffectType = "DamageTarget" | "HealSelf" | "GainForce" | "DrawCards" | "FlipSide" | "Detach";
export type TargetRule = "EnemyMonster" | "EnemyPlayer" | "FriendlyMonster" | "Self" | "Any";

export interface AbilityDef {
  name: string; forceCost: number; extraLifeCost: number;
  effectType: EffectType; effectAmount: number; target: TargetRule; consumesReadiness: boolean;
}
export interface SideDef {
  lifeMax: number; forceCap: number; attackDamage: number; abilities: AbilityDef[];
}
export interface CardDef {
  cardId: string; displayName: string; type: CardType;
  sideA: SideDef; sideB: SideDef | null; otherSideCardId: string | null;
}

export const CARD_DEFS: Record<string, CardDef> = {
${entries}
} as const;

export function getCard(id: string): CardDef {
  const c = CARD_DEFS[id];
  if (!c) throw new Error(\`Unknown card id: \${id}\`);
  return c;
}
`;
}

// ─── Rust codegen ─────────────────────────────────────────────────────────────

function esc(s: string): string { return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"'); }

function genAbilityRs(ab: AbilityDef): string {
  const tgt = ab.target === "Self" ? "Self_" : ab.target;
  return `AbilityDef { name: "${esc(ab.name)}", force_cost: ${ab.forceCost}, extra_life_cost: ${ab.extraLifeCost}, effect_type: EffectType::${ab.effectType}, effect_amount: ${ab.effectAmount}, target: TargetRule::${tgt}, consumes_readiness: ${ab.consumesReadiness} }`;
}

function genSideRs(side: SideDef): string {
  const abs = side.abilities.length === 0 ? "vec![]" : `vec![${side.abilities.map(genAbilityRs).join(", ")}]`;
  return `SideDef { life_max: ${side.lifeMax}, force_cap: ${side.forceCap}, attack_damage: ${side.attackDamage}, abilities: ${abs} }`;
}

function generateRs(cards: Map<string, CardDef>): string {
  const arms = [...cards.values()].map((c) => {
    const sideBExpr = c.sideB ? `Some(${genSideRs(c.sideB)})` : "None";
    const other     = c.otherSideCardId ? `Some("${esc(c.otherSideCardId)}")` : "None";
    return `        "${esc(c.cardId)}" => Some(CardDef { card_id: "${esc(c.cardId)}", display_name: "${esc(c.displayName)}", card_type: CardType::${c.type}, side_a: ${genSideRs(c.sideA)}, side_b: ${sideBExpr}, other_side_card_id: ${other} })`;
  }).join(",\n");

  const ids = [...cards.keys()].map((id) => `        "${esc(id)}"`).join(",\n");

  return `// AUTO-GENERATED by /scripts/ingest.ts — DO NOT EDIT MANUALLY
#[derive(Clone,Debug,PartialEq)] pub enum CardType { Monster, Attachment }
#[derive(Clone,Debug,PartialEq)] pub enum EffectType { DamageTarget, HealSelf, GainForce, DrawCards, FlipSide, Detach }
#[derive(Clone,Debug,PartialEq)] pub enum TargetRule { EnemyMonster, EnemyPlayer, FriendlyMonster, Self_, Any }
#[derive(Clone,Debug)] pub struct AbilityDef { pub name: &'static str, pub force_cost: i32, pub extra_life_cost: i32, pub effect_type: EffectType, pub effect_amount: i32, pub target: TargetRule, pub consumes_readiness: bool }
#[derive(Clone,Debug)] pub struct SideDef { pub life_max: i32, pub force_cap: i32, pub attack_damage: i32, pub abilities: Vec<AbilityDef> }
#[derive(Clone,Debug)] pub struct CardDef { pub card_id: &'static str, pub display_name: &'static str, pub card_type: CardType, pub side_a: SideDef, pub side_b: Option<SideDef>, pub other_side_card_id: Option<&'static str> }

pub fn get_card_def(card_id: &str) -> Option<CardDef> {
    match card_id {
${arms},
        _ => None,
    }
}

pub fn all_card_ids() -> Vec<&'static str> {
    vec![
${ids}
    ]
}
`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function main(): void {
  console.log("🃏 Card Game CSV Ingestion + Codegen\n");
  const schema = loadSchema();
  const cards  = ingestCards(schema);

  const deckFiles = fs.readdirSync(DATA_DIR).filter((f: string) => f.startsWith("decks_") && f.endsWith(".csv"));
  if (deckFiles.length === 0) warn("No deck files found matching decks_*.csv in /data");
  for (const f of deckFiles) ingestDeck(path.join(DATA_DIR, f), schema, cards);

  fs.mkdirSync(SHARED_DIR, { recursive: true });
  const tsOut = path.join(SHARED_DIR, "card_defs.ts");
  fs.writeFileSync(tsOut, generateTs(cards), "utf8");
  console.log(`✅ Generated ${tsOut}`);

  fs.mkdirSync(SERVER_SRC, { recursive: true });
  const rsOut = path.join(SERVER_SRC, "card_defs.rs");
  fs.writeFileSync(rsOut, generateRs(cards), "utf8");
  console.log(`✅ Generated ${rsOut}`);

  console.log("\n✨ Codegen complete!\n");
}

main();
