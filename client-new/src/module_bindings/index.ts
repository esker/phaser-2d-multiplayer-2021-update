/**
 * SpacetimeDB 0.12 module bindings.
 * Hand-written to match the server schema in /server/src/lib.rs.
 * These mirror the generated output that `spacetime generate` would produce.
 *
 * The SDK 0.12 is codegen-oriented. We use DBConnectionImpl directly
 * with AlgebraicType descriptors to receive typed row updates.
 */

import {
  Identity,
  BinaryWriter,
  BinaryReader,
} from "@clockworklabs/spacetimedb-sdk";

// ─── Row types (match Rust table structs) ─────────────────────────────────────

export interface PlayerRow {
  playerId: Identity;
  displayName: string;
  matchId: string | null;
  isConnected: boolean;
}

export interface MatchRow {
  matchId: string;
  matchCode: string;
  status: "Lobby" | "InProgress" | "Finished";
  winnerPlayerId: Identity | null;
  seed: bigint;
}

export interface MatchPlayerRow {
  id: bigint;
  matchId: string;
  playerId: Identity;
  isPlayerA: boolean;
  deckSubmitted: boolean;
  isReady: boolean;
  monsterPlayedThisTurn: boolean;
}

export interface CardInstanceRow {
  instanceId: string;
  matchId: string;
  cardId: string;
  ownerId: Identity;
  zone: "Deck" | "Hand" | "Board" | "Graveyard";
  currentSide: "A" | "B";
  currentLife: number;
  currentForce: number;
  isReady: boolean;
  hostInstanceId: string | null;
  boardOrder: number;
}

export interface TurnStateRow {
  matchId: string;
  activePlayerId: Identity;
  phase: "Start" | "Main" | "Combat" | "End";
  turnNumber: number;
}

// ─── Deserializers (BSATN binary → typed row) ─────────────────────────────────

function decodeStatus(n: number): MatchRow["status"] {
  return (["Lobby", "InProgress", "Finished"] as const)[n] ?? "Lobby";
}
function decodeZone(n: number): CardInstanceRow["zone"] {
  return (["Deck", "Hand", "Board", "Graveyard"] as const)[n] ?? "Deck";
}
function decodeSide(n: number): "A" | "B" {
  return n === 0 ? "A" : "B";
}
function decodePhase(n: number): TurnStateRow["phase"] {
  return (["Start", "Main", "Combat", "End"] as const)[n] ?? "Main";
}
function readOptIdentity(r: BinaryReader): Identity | null {
  return r.readU8() === 0 ? new Identity(r.readBytes(32)) : null;
}
function readOptString(r: BinaryReader): string | null {
  return r.readU8() === 0 ? r.readString() : null;
}

export function deserializePlayer(r: BinaryReader): PlayerRow {
  return {
    playerId: new Identity(r.readBytes(32)),
    displayName: r.readString(),
    matchId: readOptString(r),
    isConnected: r.readBool(),
  };
}

export function deserializeMatch(r: BinaryReader): MatchRow {
  return {
    matchId: r.readString(),
    matchCode: r.readString(),
    status: decodeStatus(r.readU8()),
    winnerPlayerId: readOptIdentity(r),
    seed: r.readU64(),
  };
}

export function deserializeMatchPlayer(r: BinaryReader): MatchPlayerRow {
  return {
    id: r.readU64(),
    matchId: r.readString(),
    playerId: new Identity(r.readBytes(32)),
    isPlayerA: r.readBool(),
    deckSubmitted: r.readBool(),
    isReady: r.readBool(),
    monsterPlayedThisTurn: r.readBool(),
  };
}

export function deserializeCardInstance(r: BinaryReader): CardInstanceRow {
  return {
    instanceId: r.readString(),
    matchId: r.readString(),
    cardId: r.readString(),
    ownerId: new Identity(r.readBytes(32)),
    zone: decodeZone(r.readU8()),
    currentSide: decodeSide(r.readU8()),
    currentLife: r.readI32(),
    currentForce: r.readI32(),
    isReady: r.readBool(),
    hostInstanceId: readOptString(r),
    boardOrder: r.readI32(),
  };
}

export function deserializeTurnState(r: BinaryReader): TurnStateRow {
  return {
    matchId: r.readString(),
    activePlayerId: new Identity(r.readBytes(32)),
    phase: decodePhase(r.readU8()),
    turnNumber: r.readI32(),
  };
}

// ─── Reducer arg serializers (BSATN binary) ───────────────────────────────────

function writeOptString(w: BinaryWriter, s: string | null): void {
  if (s !== null) { w.writeU8(0); w.writeString(s); }
  else { w.writeU8(1); }
}

export const ReducerSerializers = {
  createMatch: (displayName: string): Uint8Array => {
    const w = new BinaryWriter(128); w.writeString(displayName); return w.getBuffer();
  },
  joinMatch: (matchCode: string, displayName: string): Uint8Array => {
    const w = new BinaryWriter(256); w.writeString(matchCode); w.writeString(displayName); return w.getBuffer();
  },
  submitDeck: (matchId: string, deckId: string): Uint8Array => {
    const w = new BinaryWriter(256); w.writeString(matchId); w.writeString(deckId); return w.getBuffer();
  },
  readyUp: (matchId: string): Uint8Array => {
    const w = new BinaryWriter(128); w.writeString(matchId); return w.getBuffer();
  },
  startMatch: (matchId: string): Uint8Array => {
    const w = new BinaryWriter(128); w.writeString(matchId); return w.getBuffer();
  },
  playMonster: (matchId: string, handInstanceId: string): Uint8Array => {
    const w = new BinaryWriter(256); w.writeString(matchId); w.writeString(handInstanceId); return w.getBuffer();
  },
  playAttachment: (matchId: string, handInstanceId: string, hostInstanceId: string): Uint8Array => {
    const w = new BinaryWriter(384); w.writeString(matchId); w.writeString(handInstanceId); w.writeString(hostInstanceId); return w.getBuffer();
  },
  siphon: (matchId: string, instanceId: string, amount: number): Uint8Array => {
    const w = new BinaryWriter(256); w.writeString(matchId); w.writeString(instanceId); w.writeI32(amount); return w.getBuffer();
  },
  activateAbility: (
    matchId: string, instanceId: string, abilityIndex: number,
    targetInstanceId: string | null,
  ): Uint8Array => {
    const w = new BinaryWriter(512);
    w.writeString(matchId); w.writeString(instanceId); w.writeU32(abilityIndex);
    writeOptString(w, targetInstanceId);
    return w.getBuffer();
  },
  attack: (matchId: string, attackerInstanceId: string, targetInstanceId: string): Uint8Array => {
    const w = new BinaryWriter(384);
    w.writeString(matchId); w.writeString(attackerInstanceId); w.writeString(targetInstanceId);
    return w.getBuffer();
  },
  advancePhase: (matchId: string): Uint8Array => {
    const w = new BinaryWriter(128); w.writeString(matchId); return w.getBuffer();
  },
  endTurn: (matchId: string): Uint8Array => {
    const w = new BinaryWriter(128); w.writeString(matchId); return w.getBuffer();
  },
  concede: (matchId: string): Uint8Array => {
    const w = new BinaryWriter(128); w.writeString(matchId); return w.getBuffer();
  },
};
