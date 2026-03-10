/**
 * SpacetimeDB 0.12 connection wrapper — raw WebSocket / manual BSATN implementation.
 *
 * DBConnectionBuilder is codegen-only in SDK 0.12 (requires `spacetime generate`).
 * ServerMessage.deserialize() is not exported by the SDK either.
 *
 * We therefore open a plain WebSocket, speak the SpacetimeDB v1 binary protocol
 * ourselves using BinaryReader/BinaryWriter from the SDK, and apply our own
 * BSATN row deserializers from module_bindings.
 */

import {
  Identity,
  BinaryReader,
  BinaryWriter,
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

export const SPACETIMEDB_HOST = import.meta.env.VITE_STDB_HOST ?? "ws://localhost:3000";
export const MODULE_NAME = import.meta.env.VITE_MODULE_NAME ?? "card-game";

// ─── Singleton state ──────────────────────────────────────────────────────────

let _ws: WebSocket | null = null;
let _identity: Identity | null = null;
let _token: string | null = null;

// ─── In-memory row caches ─────────────────────────────────────────────────────

export const cache = {
  players:       new Map<string, PlayerRow>(),
  matches:       new Map<string, MatchRow>(),
  matchPlayers:  new Map<bigint, MatchPlayerRow>(),
  cardInstances: new Map<string, CardInstanceRow>(),
  turnState:     new Map<string, TurnStateRow>(),
};

// ─── Typed event bus ─────────────────────────────────────────────────────────

type Listener = () => void;
const _listeners = new Map<string, Listener[]>();

export function on(event: string, cb: Listener): void {
  if (!_listeners.has(event)) _listeners.set(event, []);
  _listeners.get(event)!.push(cb);
}

export function off(event: string, cb: Listener): void {
  const list = _listeners.get(event);
  if (list) _listeners.set(event, list.filter((l) => l !== cb));
}

function emit(event: string): void {
  (_listeners.get(event) ?? []).slice().forEach((l) => l());
}

// ─── Connection ───────────────────────────────────────────────────────────────

export type ConnectedCallback = (identity: Identity, token: string) => void;
export type ErrorCallback    = (err: Error) => void;

export function connect(onConnected: ConnectedCallback, onError?: ErrorCallback): void {
  if (_ws) return;

  const savedToken    = localStorage.getItem("stdb_token") ?? undefined;
  const savedIdentity = localStorage.getItem("stdb_identity") ?? undefined;

  const host = SPACETIMEDB_HOST.replace(/^http/, "ws");
  const url  = `${host}/v1/database/subscribe?module_name=${encodeURIComponent(MODULE_NAME)}`;

  _ws = new WebSocket(url, ["v1.bsatn.spacetimedb"]);
  _ws.binaryType = "arraybuffer";

  _ws.onopen = () => {
    // Restore saved identity if present (server will send a fresh IdentityToken anyway)
    if (savedToken && savedIdentity) {
      try {
        _identity = Identity.fromString(savedIdentity);
        _token    = savedToken;
      } catch {
        // stale — server IdentityToken will replace it
      }
    }

    _sendSubscribe([
      "SELECT * FROM player",
      "SELECT * FROM match_",
      "SELECT * FROM match_player",
      "SELECT * FROM card_instance",
      "SELECT * FROM turn_state",
    ]);
  };

  _ws.onmessage = (ev: MessageEvent) => {
    try {
      const bytes  = new Uint8Array(ev.data as ArrayBuffer);
      const reader = new BinaryReader(bytes);
      _handleMessage(reader, onConnected);
    } catch (e) {
      console.error("[SpacetimeHelper] Failed to decode server message:", e);
    }
  };

  _ws.onerror = () => {
    onError?.(new Error("WebSocket error"));
  };

  _ws.onclose = (ev) => {
    console.warn("[SpacetimeHelper] WebSocket closed:", ev.code, ev.reason);
    _ws = null;
  };
}

// ─── Server message decoding (v1 BSATN wire protocol) ────────────────────────
//
// ServerMessage is a BSATN sum type:
//   tag 0 = InitialSubscription  { database_update: DatabaseUpdate, request_id: u32, total_host_execution_duration_micros: u64 }
//   tag 1 = TransactionUpdate    { status: UpdateStatus, timestamp: u64, caller_identity: Identity(32B), caller_address: Address(16B), reducer_call: ReducerCallInfo, energy: EnergyQuanta, host_exec_duration: u64 }
//   tag 2 = IdentityToken        { identity: Identity(32B), token: String, address: Address(16B) }
//   tag 3 = OneOffQueryResponse  (ignored)
//
// DatabaseUpdate = { tables: Vec<TableUpdate> }
// TableUpdate    = { table_id: u32, table_name: String, num_rows: u64, updates: Vec<CompressableQueryUpdate> }
// CompressableQueryUpdate = tag 0 = Uncompressed(QueryUpdate) | tag 1 = Brotli(Vec<u8>)
// QueryUpdate    = { deletes: BsatnRowList, inserts: BsatnRowList }
// BsatnRowList   = { size_hint: RowSizeHint, rows_data: Vec<u8> }
// RowSizeHint    = tag 0 = FixedSize(u64) | tag 1 = RowOffsets(Vec<u64>)
//
// UpdateStatus   = tag 0 = Committed(DatabaseUpdate) | tag 1 = Failed(String) | tag 2 = OutOfEnergy
// ReducerCallInfo= { reducer_name: String, reducer_id: u32, args: Vec<u8>, request_id: u32 }
// EnergyQuanta   = { quanta: u128 }

function _readBsatnRowList(r: BinaryReader): Uint8Array<ArrayBufferLike> {
  // RowSizeHint: tag u8
  const sizeHintTag = r.readU8();
  if (sizeHintTag === 0) {
    // FixedSize(u64) — one u64 value
    r.readU64();
  } else {
    // RowOffsets(Vec<u64>) — length-prefixed array of u64
    const len = r.readU32();
    for (let i = 0; i < len; i++) r.readU64();
  }
  // rows_data: Vec<u8>
  return r.readUInt8Array();
}

function _readQueryUpdate(r: BinaryReader): { deletes: Uint8Array<ArrayBufferLike>; inserts: Uint8Array<ArrayBufferLike> } {
  const deletes = _readBsatnRowList(r);
  const inserts = _readBsatnRowList(r);
  return { deletes, inserts };
}

function _readDatabaseUpdate(r: BinaryReader): Array<{ tableName: string; deletes: Uint8Array<ArrayBufferLike>; inserts: Uint8Array<ArrayBufferLike> }> {
  const tableCount = r.readU32();
  const tables: Array<{ tableName: string; deletes: Uint8Array<ArrayBufferLike>; inserts: Uint8Array<ArrayBufferLike> }> = [];

  for (let t = 0; t < tableCount; t++) {
    r.readU32();                  // table_id
    const tableName = r.readString(); // table_name
    r.readU64();                  // num_rows

    const updateCount = r.readU32(); // updates: Vec<CompressableQueryUpdate>
    // Use ArrayBufferLike-typed arrays to match what readUInt8Array() returns
    let deletes: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    let inserts: Uint8Array<ArrayBufferLike> = new Uint8Array(0);

    for (let u = 0; u < updateCount; u++) {
      const tag = r.readU8();
      if (tag === 0) {
        // Uncompressed(QueryUpdate)
        const qu = _readQueryUpdate(r);
        deletes = qu.deletes;
        inserts = qu.inserts;
      } else {
        // Brotli(Vec<u8>) — skip
        r.readUInt8Array();
      }
    }

    tables.push({ tableName, deletes, inserts });
  }

  return tables;
}

function _handleMessage(r: BinaryReader, onConnected: ConnectedCallback): void {
  const tag = r.readU8(); // ServerMessage variant tag

  if (tag === 2) {
    // IdentityToken
    const identity = new Identity(r.readBytes(32));
    const token    = r.readString();
    r.readBytes(16); // Address (ignored)

    _identity = identity;
    _token    = token;
    localStorage.setItem("stdb_token",    token);
    localStorage.setItem("stdb_identity", identity.toHexString());
    onConnected(identity, token);
    return;
  }

  if (tag === 0) {
    // InitialSubscription
    const tables = _readDatabaseUpdate(r);
    r.readU32(); // request_id
    r.readU64(); // total_host_execution_duration_micros
    for (const { tableName, deletes, inserts } of tables) {
      _processRows(tableName, deletes, "delete");
      _processRows(tableName, inserts, "insert");
    }
    return;
  }

  if (tag === 1) {
    // TransactionUpdate
    const statusTag = r.readU8();
    if (statusTag !== 0) {
      // Failed or OutOfEnergy — skip rest
      return;
    }
    // Committed(DatabaseUpdate)
    const tables = _readDatabaseUpdate(r);
    // remaining fields: timestamp, caller_identity, caller_address, reducer_call, energy, host_exec_duration
    // (not needed — just apply the row updates)
    for (const { tableName, deletes, inserts } of tables) {
      _processRows(tableName, deletes, "delete");
      _processRows(tableName, inserts, "insert");
    }
    return;
  }

  // tag 3 = OneOffQueryResponse — ignore
}

// ─── Row processing ───────────────────────────────────────────────────────────

function _processRows(tableName: string, rowsData: Uint8Array<ArrayBufferLike>, op: "insert" | "delete"): void {
  if (rowsData.length === 0) return;
  const reader = new BinaryReader(rowsData);
  try {
    while (reader.offset < rowsData.length) {
      _applyRow(tableName, reader, op);
    }
  } catch {
    // end of buffer — normal
  }
}

function _applyRow(tableName: string, reader: BinaryReader, op: "insert" | "delete"): void {
  switch (tableName) {
    case "player": {
      const row = deserializePlayer(reader);
      const key = row.playerId.toHexString();
      if (op === "insert") cache.players.set(key, row);
      else cache.players.delete(key);
      emit("players");
      break;
    }
    case "match_": {
      const row = deserializeMatch(reader);
      if (op === "insert") cache.matches.set(row.matchId, row);
      else cache.matches.delete(row.matchId);
      emit("matches");
      break;
    }
    case "match_player": {
      const row = deserializeMatchPlayer(reader);
      if (op === "insert") cache.matchPlayers.set(row.id, row);
      else cache.matchPlayers.delete(row.id);
      emit("matchPlayers");
      break;
    }
    case "card_instance": {
      const row = deserializeCardInstance(reader);
      if (op === "insert") cache.cardInstances.set(row.instanceId, row);
      else cache.cardInstances.delete(row.instanceId);
      emit("cardInstances");
      break;
    }
    case "turn_state": {
      const row = deserializeTurnState(reader);
      if (op === "insert") cache.turnState.set(row.matchId, row);
      else cache.turnState.delete(row.matchId);
      emit("turnState");
      break;
    }
    default:
      throw new Error(`Unknown table: ${tableName}`);
  }
}

// ─── Client → Server messages (v1 BSATN protocol) ────────────────────────────
//
// ClientMessage sum type:
//   tag 0 = CallReducer { reducer: String, args: Vec<u8>, request_id: u32, flags: u8 }
//   tag 1 = Subscribe   { query_strings: Vec<String>, request_id: u32 }
//   tag 2 = OneOffQuery

function _sendSubscribe(queries: string[]): void {
  if (!_ws || _ws.readyState !== WebSocket.OPEN) return;
  const w = new BinaryWriter(512);
  w.writeU8(1);                     // Subscribe tag
  w.writeU32(queries.length);
  for (const q of queries) w.writeString(q);
  w.writeU32(0);                    // request_id
  _ws.send(w.getBuffer());
}

function _sendCallReducer(reducerName: string, args: Uint8Array): void {
  if (!_ws || _ws.readyState !== WebSocket.OPEN) {
    throw new Error("Not connected to SpacetimeDB");
  }
  const w = new BinaryWriter(256 + args.length);
  w.writeU8(0);                     // CallReducer tag
  w.writeString(reducerName);
  w.writeUInt8Array(args);          // args as Vec<u8> (writeUInt8Array writes length-prefixed)
  w.writeU32(0);                    // request_id
  w.writeU8(0);                     // flags
  _ws.send(w.getBuffer());
}

// ─── Identity helpers ─────────────────────────────────────────────────────────

export function getIdentity(): Identity | null { return _identity; }
export function getIdentityHex(): string        { return _identity?.toHexString() ?? ""; }

// ─── Reducer helpers ──────────────────────────────────────────────────────────

function call(reducerName: string, args: Uint8Array): void {
  _sendCallReducer(reducerName, args);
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
    call("action_play_attachment",
      ReducerSerializers.playAttachment(matchId, handInstanceId, hostInstanceId)),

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

  attack: (matchId: string, attackerInstanceId: string, targetInstanceId: string) =>
    call("action_attack",
      ReducerSerializers.attack(matchId, attackerInstanceId, targetInstanceId)),

  advancePhase: (matchId: string) =>
    call("advance_phase", ReducerSerializers.advancePhase(matchId)),

  endTurn: (matchId: string) =>
    call("end_turn", ReducerSerializers.endTurn(matchId)),

  concede: (matchId: string) =>
    call("concede", ReducerSerializers.concede(matchId)),
};
