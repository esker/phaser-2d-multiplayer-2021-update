/**
 * SpacetimeDB 0.12 connection wrapper.
 * Uses DBConnectionBuilder (not the old SpacetimeDBClient).
 * All reducer calls go through callReducer() with BSATN-serialised args.
 * Row updates come through connection.clientCache.getTable(name).onInsert/onUpdate/onDelete.
 */

import {
  DBConnectionBuilder,
  DBConnectionImpl,
  Identity,
  BinaryReader,
} from "@clockworklabs/spacetimedb-sdk";

import {
  type PlayerRow,
  type MatchRow,
  type MatchPlayerRow,
  type CardInstanceRow,
  type TurnStateRow,
  deserializePlayer,
  deserializeMatch,
  deserializeMatchPlayer,
  deserializeCardInstance,
  deserializeTurnState,
  ReducerSerializers,
} from "../module_bindings/index";

// ─── Re-export row types for scenes ──────────────────────────────────────────
export type { PlayerRow, MatchRow, MatchPlayerRow, CardInstanceRow, TurnStateRow };

// ─── Config ───────────────────────────────────────────────────────────────────

export const SPACETIMEDB_HOST = "ws://localhost:3000";
export const MODULE_NAME = "card-game";

// ─── Singleton connection ─────────────────────────────────────────────────────

let _conn: DBConnectionImpl | null = null;
let _identity: Identity | null = null;

// ─── In-memory row caches ─────────────────────────────────────────────────────

export const cache = {
  players: new Map<string, PlayerRow>(),
  matches: new Map<string, MatchRow>(),
  matchPlayers: new Map<bigint, MatchPlayerRow>(),
  cardInstances: new Map<string, CardInstanceRow>(),
  turnState: new Map<string, TurnStateRow>(),
};

// ─── Typed event bus ─────────────────────────────────────────────────────────

type Listener = () => void;
const _listeners: Map<string, Listener[]> = new Map();

export function on(event: string, cb: Listener): void {
  if (!_listeners.has(event)) _listeners.set(event, []);
  _listeners.get(event)!.push(cb);
}

export function off(event: string, cb: Listener): void {
  const list = _listeners.get(event);
  if (list) _listeners.set(event, list.filter((l) => l !== cb));
}

function emit(event: string): void {
  (_listeners.get(event) ?? []).forEach((l) => l());
}

// ─── Connection ───────────────────────────────────────────────────────────────

export type ConnectedCallback = (identity: Identity, token: string) => void;
export type ErrorCallback = (err: Error) => void;

export function connect(onConnected: ConnectedCallback, onError?: ErrorCallback): void {
  if (_conn) return;

  const savedToken = localStorage.getItem("stdb_token");
  const savedIdentity = localStorage.getItem("stdb_identity");

  let builder = new DBConnectionBuilder()
    .withUri(SPACETIMEDB_HOST)
    .withModuleName(MODULE_NAME)
    .onConnect((conn: DBConnectionImpl, identity: Identity, token: string) => {
      _identity = identity;
      localStorage.setItem("stdb_token", token);
      localStorage.setItem("stdb_identity", identity.toHexString());

      // Subscribe to all tables we care about
      conn.subscriptionBuilder().subscribe([
        "SELECT * FROM Player",
        "SELECT * FROM Match",
        "SELECT * FROM MatchPlayer",
        "SELECT * FROM CardInstance",
        "SELECT * FROM TurnState",
      ]);

      // Register row callbacks after connection
      _registerTableCallbacks(conn);

      onConnected(identity, token);
    })
    .onConnectError((_conn: DBConnectionImpl, err: Error) => {
      onError?.(err);
    });

  // Restore credentials if available
  if (savedToken && savedIdentity) {
    try {
      builder = builder.withCredentials([Identity.fromString(savedIdentity), savedToken]);
    } catch {
      // ignore invalid saved credentials
    }
  }

  _conn = builder.build();
}

function _registerTableCallbacks(conn: DBConnectionImpl): void {
  const cache_ = conn.clientCache;

  // ── Player ─────────────────────────────────────────────────────────────────
  const playerTable = cache_.getTable("Player");
  if (playerTable) {
    playerTable.onInsert((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializePlayer(new BinaryReader(rawRow));
      cache.players.set(row.playerId.toHexString(), row);
      emit("players");
    });
    playerTable.onUpdate((_ctx: unknown, _old: Uint8Array, rawRow: Uint8Array) => {
      const row = deserializePlayer(new BinaryReader(rawRow));
      cache.players.set(row.playerId.toHexString(), row);
      emit("players");
    });
    playerTable.onDelete((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializePlayer(new BinaryReader(rawRow));
      cache.players.delete(row.playerId.toHexString());
      emit("players");
    });
  }

  // ── Match ──────────────────────────────────────────────────────────────────
  const matchTable = cache_.getTable("Match");
  if (matchTable) {
    matchTable.onInsert((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializeMatch(new BinaryReader(rawRow));
      cache.matches.set(row.matchId, row);
      emit("matches");
    });
    matchTable.onUpdate((_ctx: unknown, _old: Uint8Array, rawRow: Uint8Array) => {
      const row = deserializeMatch(new BinaryReader(rawRow));
      cache.matches.set(row.matchId, row);
      emit("matches");
    });
  }

  // ── MatchPlayer ────────────────────────────────────────────────────────────
  const mpTable = cache_.getTable("MatchPlayer");
  if (mpTable) {
    mpTable.onInsert((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializeMatchPlayer(new BinaryReader(rawRow));
      cache.matchPlayers.set(row.id, row);
      emit("matchPlayers");
    });
    mpTable.onUpdate((_ctx: unknown, _old: Uint8Array, rawRow: Uint8Array) => {
      const row = deserializeMatchPlayer(new BinaryReader(rawRow));
      cache.matchPlayers.set(row.id, row);
      emit("matchPlayers");
    });
  }

  // ── CardInstance ───────────────────────────────────────────────────────────
  const ciTable = cache_.getTable("CardInstance");
  if (ciTable) {
    ciTable.onInsert((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializeCardInstance(new BinaryReader(rawRow));
      cache.cardInstances.set(row.instanceId, row);
      emit("cardInstances");
    });
    ciTable.onUpdate((_ctx: unknown, _old: Uint8Array, rawRow: Uint8Array) => {
      const row = deserializeCardInstance(new BinaryReader(rawRow));
      cache.cardInstances.set(row.instanceId, row);
      emit("cardInstances");
    });
    ciTable.onDelete((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializeCardInstance(new BinaryReader(rawRow));
      cache.cardInstances.delete(row.instanceId);
      emit("cardInstances");
    });
  }

  // ── TurnState ──────────────────────────────────────────────────────────────
  const tsTable = cache_.getTable("TurnState");
  if (tsTable) {
    tsTable.onInsert((_ctx: unknown, rawRow: Uint8Array) => {
      const row = deserializeTurnState(new BinaryReader(rawRow));
      cache.turnState.set(row.matchId, row);
      emit("turnState");
    });
    tsTable.onUpdate((_ctx: unknown, _old: Uint8Array, rawRow: Uint8Array) => {
      const row = deserializeTurnState(new BinaryReader(rawRow));
      cache.turnState.set(row.matchId, row);
      emit("turnState");
    });
  }
}

// ─── Identity helpers ─────────────────────────────────────────────────────────

export function getIdentity(): Identity | null {
  return _identity;
}

export function getIdentityHex(): string {
  return _identity?.toHexString() ?? "";
}

// ─── Reducer helpers ──────────────────────────────────────────────────────────

function call(reducerName: string, args: Uint8Array): void {
  if (!_conn) throw new Error("Not connected to SpacetimeDB");
  _conn.callReducer(reducerName, args);
}

export const Reducers = {
  createMatch: (displayName: string) =>
    call("create_match", ReducerSerializers.createMatch(displayName)),

  joinMatch: (matchCode: string, displayName: string) =>
    call("join_match", ReducerSerializers.joinMatch(matchCode, displayName)),

  submitDeck: (matchId: string, deckId: "p1" | "p2") =>
    call("submit_deck", ReducerSerializers.submitDeck(matchId, deckId)),

  readyUp: (matchId: string) =>
    call("ready_up", ReducerSerializers.readyUp(matchId)),

  startMatch: (matchId: string) =>
    call("start_match", ReducerSerializers.startMatch(matchId)),

  playMonster: (matchId: string, handInstanceId: string) =>
    call("action_play_monster", ReducerSerializers.playMonster(matchId, handInstanceId)),

  playAttachment: (matchId: string, handInstanceId: string, hostInstanceId: string) =>
    call("action_play_attachment", ReducerSerializers.playAttachment(matchId, handInstanceId, hostInstanceId)),

  siphon: (matchId: string, instanceId: string, amount: number) =>
    call("action_siphon", ReducerSerializers.siphon(matchId, instanceId, amount)),

  activateAbility: (
    matchId: string,
    instanceId: string,
    abilityIndex: number,
    targetInstanceId: string | null,
  ) =>
    call("action_activate_ability",
      ReducerSerializers.activateAbility(matchId, instanceId, abilityIndex, targetInstanceId)),

  attack: (
    matchId: string,
    attackerInstanceId: string,
    targetInstanceId: string,
  ) =>
    call("action_attack", ReducerSerializers.attack(matchId, attackerInstanceId, targetInstanceId)),

  advancePhase: (matchId: string) =>
    call("advance_phase", ReducerSerializers.advancePhase(matchId)),

  endTurn: (matchId: string) =>
    call("end_turn", ReducerSerializers.endTurn(matchId)),

  concede: (matchId: string) =>
    call("concede", ReducerSerializers.concede(matchId)),
};
