// AUTO-GENERATED card_defs will be included via mod card_defs;
// This file is the SpacetimeDB module entry point.

use spacetimedb::{Identity, ReducerContext, SpacetimeType, Table};
use rand::prelude::*;
use rand::rngs::SmallRng;

mod card_defs;
use card_defs::*;

// ─── Enums ────────────────────────────────────────────────────────────────────

#[derive(SpacetimeType, Clone, Debug, PartialEq)]
pub enum MatchStatus {
    Lobby,
    InProgress,
    Finished,
}

#[derive(SpacetimeType, Clone, Debug, PartialEq)]
pub enum Phase {
    Start,
    Main,
    Combat,
    End,
}

#[derive(SpacetimeType, Clone, Debug, PartialEq)]
pub enum Zone {
    Deck,
    Hand,
    Board,
    Graveyard,
}

#[derive(SpacetimeType, Clone, Debug, PartialEq)]
pub enum CardSide {
    A,
    B,
}

// ─── Tables ───────────────────────────────────────────────────────────────────

#[spacetimedb::table(accessor = player, public)]
pub struct Player {
    #[primary_key]
    pub player_id: Identity,
    pub display_name: String,
    pub match_id: Option<String>,
    pub is_connected: bool,
}

#[spacetimedb::table(accessor = game_match, public)]
pub struct GameMatch {
    #[primary_key]
    pub match_id: String,
    pub match_code: String,
    pub status: MatchStatus,
    pub winner_player_id: Option<Identity>,
    pub seed: u64,
}

#[spacetimedb::table(accessor = match_player, public)]
#[derive(Clone)]
pub struct MatchPlayer {
    #[primary_key]
    #[auto_inc]
    pub id: u64,
    pub match_id: String,
    pub player_id: Identity,
    pub is_player_a: bool,
    pub deck_submitted: bool,
    pub is_ready: bool,
    pub monster_played_this_turn: bool,
}

#[spacetimedb::table(accessor = card_instance, public)]
pub struct CardInstance {
    #[primary_key]
    pub instance_id: String,
    pub match_id: String,
    pub card_id: String,
    pub owner_id: Identity,
    pub zone: Zone,
    pub current_side: CardSide,
    pub current_life: i32,
    pub current_force: i32,
    pub is_ready: bool,
    pub host_instance_id: Option<String>,
    pub board_order: i32,
}

#[spacetimedb::table(accessor = turn_state, public)]
pub struct TurnState {
    #[primary_key]
    pub match_id: String,
    pub active_player_id: Identity,
    pub phase: Phase,
    pub turn_number: i32,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn make_match_id(seed: u64) -> String {
    format!("match_{:016x}", seed)
}

fn make_match_code(seed: u64) -> String {
    // 6-character alphanumeric code derived from seed
    let chars: Vec<char> = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".chars().collect();
    let mut code = String::new();
    let mut n = seed;
    for _ in 0..6 {
        code.push(chars[(n % chars.len() as u64) as usize]);
        n /= chars.len() as u64;
    }
    code
}

fn make_instance_id(match_id: &str, card_id: &str, index: usize) -> String {
    format!("{}_{}_{}", match_id, card_id, index)
}

fn get_match_player(ctx: &ReducerContext, match_id: &str, player_id: Identity) -> Option<MatchPlayer> {
    ctx.db.match_player().iter().find(|mp| mp.match_id == match_id && mp.player_id == player_id)
}

fn get_instance(ctx: &ReducerContext, instance_id: &str) -> Option<CardInstance> {
    ctx.db.card_instance().instance_id().find(instance_id.to_string())
}

fn get_active_side_def(inst: &CardInstance) -> Option<SideDef> {
    let def = get_card_def(&inst.card_id)?;
    match inst.current_side {
        CardSide::A => Some(def.side_a),
        CardSide::B => def.side_b,
    }
}

fn board_monsters_for(ctx: &ReducerContext, match_id: &str, player_id: Identity) -> Vec<CardInstance> {
    ctx.db.card_instance().iter()
        .filter(|ci| {
            ci.match_id == match_id
                && ci.owner_id == player_id
                && ci.zone == Zone::Board
                && ci.host_instance_id.is_none()
                && get_card_def(&ci.card_id)
                    .map(|d| d.card_type == CardType::Monster)
                    .unwrap_or(false)
        })
        .collect()
}

fn enemy_board_monsters(ctx: &ReducerContext, match_id: &str, player_id: Identity) -> Vec<CardInstance> {
    ctx.db.card_instance().iter()
        .filter(|ci| {
            ci.match_id == match_id
                && ci.owner_id != player_id
                && ci.zone == Zone::Board
                && ci.host_instance_id.is_none()
                && get_card_def(&ci.card_id)
                    .map(|d| d.card_type == CardType::Monster)
                    .unwrap_or(false)
        })
        .collect()
}

fn destroy_card(ctx: &ReducerContext, instance_id: &str, match_id: &str) {
    if let Some(mut inst) = get_instance(ctx, instance_id) {
        inst.zone = Zone::Graveyard;
        inst.host_instance_id = None;
        ctx.db.card_instance().instance_id().update(inst);

        // Discard all attachments on this host
        let attachments: Vec<CardInstance> = ctx.db.card_instance().iter()
            .filter(|ci| {
                ci.match_id == match_id
                    && ci.host_instance_id.as_deref() == Some(instance_id)
                    && ci.zone == Zone::Board
            })
            .collect();

        for mut att in attachments {
            att.zone = Zone::Graveyard;
            att.host_instance_id = None;
            ctx.db.card_instance().instance_id().update(att);
        }
    }
}

/// Pay a force cost, optionally covering deficit with life. Returns Err if card dies.
fn pay_cost(
    ctx: &ReducerContext,
    instance_id: &str,
    force_cost: i32,
    extra_life_cost: i32,
    match_id: &str,
) -> Result<(), String> {
    let mut inst = get_instance(ctx, instance_id)
        .ok_or_else(|| format!("Instance {} not found", instance_id))?;

    let mut remaining_force = force_cost;
    if inst.current_force >= remaining_force {
        inst.current_force -= remaining_force;
        remaining_force = 0;
    } else {
        remaining_force -= inst.current_force;
        inst.current_force = 0;
        // Cover remaining with life
        inst.current_life -= remaining_force;
    }

    // Pay extra life cost
    inst.current_life -= extra_life_cost;

    let destroyed = inst.current_life <= 0;
    ctx.db.card_instance().instance_id().update(inst);

    if destroyed {
        destroy_card(ctx, instance_id, match_id);
        return Err(format!("Card {} was destroyed paying costs", instance_id));
    }

    Ok(())
}

// Draw a card for a player from their deck into hand. Returns Err if deck is empty (deck-out loss).
fn draw_card(ctx: &ReducerContext, match_id: &str, player_id: Identity) -> Result<(), String> {
    let deck: Vec<CardInstance> = ctx.db.card_instance().iter()
        .filter(|ci| {
            ci.match_id == match_id
                && ci.owner_id == player_id
                && ci.zone == Zone::Deck
        })
        .collect();

    if deck.is_empty() {
        // Deck-out: player loses
        let mut m = ctx.db.game_match().match_id().find(match_id.to_string())
            .ok_or("Match not found")?;
        m.status = MatchStatus::Finished;
        let winner = ctx.db.player().iter()
            .find(|p| p.match_id.as_deref() == Some(match_id) && p.player_id != player_id);
        m.winner_player_id = winner.map(|w| w.player_id);
        ctx.db.game_match().match_id().update(m);
        return Err("Deck out - player loses".into());
    }

    // Draw the first card (deck is pre-shuffled, stored in board_order as draw order)
    let mut top = deck.into_iter().min_by_key(|ci| ci.board_order).unwrap();
    top.zone = Zone::Hand;
    ctx.db.card_instance().instance_id().update(top);
    Ok(())
}

// ─── Reducers ─────────────────────────────────────────────────────────────────

#[spacetimedb::reducer]
pub fn create_match(ctx: &ReducerContext, display_name: String) -> Result<(), String> {
    let player_id = ctx.sender();

    // Upsert player
    if let Some(mut p) = ctx.db.player().player_id().find(player_id) {
        p.display_name = display_name.clone();
        p.is_connected = true;
        ctx.db.player().player_id().update(p);
    } else {
        ctx.db.player().insert(Player {
            player_id,
            display_name: display_name.clone(),
            match_id: None,
            is_connected: true,
        });
    }

    let seed = ctx.timestamp.to_micros_since_unix_epoch() as u64 ^ player_id.to_byte_array()[0] as u64;
    let match_id = make_match_id(seed);
    let match_code = make_match_code(seed);

    ctx.db.game_match().insert(GameMatch {
        match_id: match_id.clone(),
        match_code,
        status: MatchStatus::Lobby,
        winner_player_id: None,
        seed,
    });

    ctx.db.match_player().insert(MatchPlayer {
        id: 0,
        match_id: match_id.clone(),
        player_id,
        is_player_a: false, // determined at start
        deck_submitted: false,
        is_ready: false,
        monster_played_this_turn: false,
    });

    // Link player to match
    let mut p = ctx.db.player().player_id().find(player_id).unwrap();
    p.match_id = Some(match_id.clone());
    ctx.db.player().player_id().update(p);

    log::info!("Match created: {}", match_id);
    Ok(())
}

#[spacetimedb::reducer]
pub fn join_match(ctx: &ReducerContext, match_code: String, display_name: String) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().iter()
        .find(|m| m.match_code == match_code && m.status == MatchStatus::Lobby)
        .ok_or_else(|| format!("No open lobby with code {}", match_code))?;

    let existing: Vec<MatchPlayer> = ctx.db.match_player().iter()
        .filter(|mp| mp.match_id == m.match_id)
        .collect();

    if existing.len() >= 2 {
        return Err("Match is full".into());
    }
    if existing.iter().any(|mp| mp.player_id == player_id) {
        return Err("Already in this match".into());
    }

    // Upsert player
    if let Some(mut p) = ctx.db.player().player_id().find(player_id) {
        p.display_name = display_name.clone();
        p.match_id = Some(m.match_id.clone());
        p.is_connected = true;
        ctx.db.player().player_id().update(p);
    } else {
        ctx.db.player().insert(Player {
            player_id,
            display_name,
            match_id: Some(m.match_id.clone()),
            is_connected: true,
        });
    }

    ctx.db.match_player().insert(MatchPlayer {
        id: 0,
        match_id: m.match_id.clone(),
        player_id,
        is_player_a: false,
        deck_submitted: false,
        is_ready: false,
        monster_played_this_turn: false,
    });

    log::info!("Player {:?} joined match {}", player_id, m.match_id);
    Ok(())
}

#[spacetimedb::reducer]
pub fn submit_deck(ctx: &ReducerContext, match_id: String, deck_id: String) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone())
        .ok_or("Match not found")?;
    if m.status != MatchStatus::Lobby {
        return Err("Match not in lobby".into());
    }

    let mut mp = get_match_player(ctx, &match_id, player_id)
        .ok_or("Not in this match")?;
    if mp.deck_submitted {
        return Err("Deck already submitted".into());
    }

    // Load deck definition inline (from generated card_defs)
    // For MVP, deck_id is "p1" or "p2" — we hardcode the expansion point here.
    let deck_entries = get_deck_entries(&deck_id)
        .ok_or_else(|| format!("Unknown deck id: {}. Use 'p1' or 'p2'", deck_id))?;

    let total: i32 = deck_entries.iter().map(|(_, c)| c).sum();
    if total != 40 {
        return Err(format!("Deck must be exactly 40 cards, got {}", total));
    }

    // Validate all card ids
    for (card_id, _) in &deck_entries {
        if get_card_def(card_id).is_none() {
            return Err(format!("Unknown card id in deck: {}", card_id));
        }
    }

    // Create card instances in deck zone
    let mut idx = 0usize;
    for (card_id, count) in &deck_entries {
        let def = get_card_def(card_id).unwrap();
        for _ in 0..*count {
            let instance_id = make_instance_id(&match_id, card_id, idx);
            ctx.db.card_instance().insert(CardInstance {
                instance_id,
                match_id: match_id.clone(),
                card_id: card_id.clone(),
                owner_id: player_id,
                zone: Zone::Deck,
                current_side: CardSide::A,
                current_life: def.side_a.life_max,
                current_force: 0,
                is_ready: false,
                host_instance_id: None,
                board_order: idx as i32,
            });
            idx += 1;
        }
    }

    mp.deck_submitted = true;
    ctx.db.match_player().id().update(mp);

    Ok(())
}

#[spacetimedb::reducer]
pub fn ready_up(ctx: &ReducerContext, match_id: String) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone())
        .ok_or("Match not found")?;
    if m.status != MatchStatus::Lobby {
        return Err("Match not in lobby".into());
    }

    let mut mp = get_match_player(ctx, &match_id, player_id)
        .ok_or("Not in this match")?;

    if !mp.deck_submitted {
        return Err("Submit deck before readying up".into());
    }

    mp.is_ready = true;
    ctx.db.match_player().id().update(mp);
    Ok(())
}

#[spacetimedb::reducer]
pub fn start_match(ctx: &ReducerContext, match_id: String) -> Result<(), String> {
    let _player_id = ctx.sender();

    let mut m = ctx.db.game_match().match_id().find(match_id.clone())
        .ok_or("Match not found")?;
    if m.status != MatchStatus::Lobby {
        return Err("Match already started or finished".into());
    }

    let match_players: Vec<MatchPlayer> = ctx.db.match_player().iter()
        .filter(|mp| mp.match_id == match_id)
        .collect();

    if match_players.len() < 2 {
        return Err("Need 2 players to start".into());
    }
    if match_players.iter().any(|mp| !mp.is_ready) {
        return Err("All players must be ready".into());
    }

    // Coin flip using seed
    let mut rng = SmallRng::seed_from_u64(m.seed);
    let first_idx = rng.gen_range(0..2usize);

    // Assign is_player_a
    for (i, mp) in match_players.iter().enumerate() {
        let mut updated = mp.clone();
        updated.is_player_a = i == first_idx;
        ctx.db.match_player().id().update(updated);
    }

    let first_player_id = match_players[first_idx].player_id;

    // Shuffle each player's deck
    for mp in &match_players {
        let mut deck: Vec<CardInstance> = ctx.db.card_instance().iter()
            .filter(|ci| ci.match_id == match_id && ci.owner_id == mp.player_id && ci.zone == Zone::Deck)
            .collect();

        deck.shuffle(&mut rng);

        for (order, mut ci) in deck.into_iter().enumerate() {
            ci.board_order = order as i32;
            ctx.db.card_instance().instance_id().update(ci);
        }
    }

    // Draw 5 cards each
    for mp in &match_players {
        for _ in 0..5 {
            draw_card(ctx, &match_id, mp.player_id)?;
        }
    }

    m.status = MatchStatus::InProgress;
    ctx.db.game_match().match_id().update(m);

    // Create turn state — Start phase for first player
    ctx.db.turn_state().insert(TurnState {
        match_id: match_id.clone(),
        active_player_id: first_player_id,
        phase: Phase::Start,
        turn_number: 1,
    });

    // Auto-advance Start phase: draw + ready (already drew 5; nothing to ready on turn 1)
    // Transition to Main phase immediately
    let mut ts = ctx.db.turn_state().match_id().find(match_id.clone()).unwrap();
    ts.phase = Phase::Main;
    ctx.db.turn_state().match_id().update(ts);

    log::info!("Match {} started. First player: {:?}", match_id, first_player_id);
    Ok(())
}

// ─── Start Phase helper (called at beginning of each turn after turn 1) ───────

fn advance_start_phase(ctx: &ReducerContext, match_id: &str) -> Result<(), String> {
    let ts = ctx.db.turn_state().match_id().find(match_id.to_string()).ok_or("No turn state")?;
    let active = ts.active_player_id;

    // Draw 1
    draw_card(ctx, match_id, active)?;

    // Ready all of active player's cards on board
    let board_cards: Vec<CardInstance> = ctx.db.card_instance().iter()
        .filter(|ci| {
            ci.match_id == match_id
                && ci.owner_id == active
                && ci.zone == Zone::Board
        })
        .collect();

    for mut ci in board_cards {
        ci.is_ready = true;
        ctx.db.card_instance().instance_id().update(ci);
    }

    // Transition to Main
    let mut ts = ctx.db.turn_state().match_id().find(match_id.to_string()).ok_or("No turn state")?;
    ts.phase = Phase::Main;
    ctx.db.turn_state().match_id().update(ts);

    Ok(())
}

// ─── Action Reducers ──────────────────────────────────────────────────────────

#[spacetimedb::reducer]
pub fn action_play_monster(
    ctx: &ReducerContext,
    match_id: String,
    hand_instance_id: String,
) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }
    if ts.phase != Phase::Main {
        return Err("Can only play cards in Main phase".into());
    }

    let mut mp = get_match_player(ctx, &match_id, player_id).ok_or("Not in match")?;
    if mp.monster_played_this_turn {
        return Err("Already played a monster this turn".into());
    }

    let mut inst = get_instance(ctx, &hand_instance_id).ok_or("Card instance not found")?;
    if inst.owner_id != player_id {
        return Err("Not your card".into());
    }
    if inst.zone != Zone::Hand {
        return Err("Card not in hand".into());
    }

    let def = get_card_def(&inst.card_id).ok_or("Unknown card")?;
    if def.card_type != CardType::Monster {
        return Err("Card is not a Monster. Use action_play_attachment for attachments.".into());
    }

    // Assign board order
    let board_count = ctx.db.card_instance().iter()
        .filter(|ci| ci.match_id == match_id && ci.owner_id == player_id && ci.zone == Zone::Board)
        .count();

    inst.zone = Zone::Board;
    inst.is_ready = false; // summoning sickness: not ready until next Start phase
    inst.board_order = board_count as i32;
    ctx.db.card_instance().instance_id().update(inst);

    mp.monster_played_this_turn = true;
    ctx.db.match_player().id().update(mp);

    Ok(())
}

#[spacetimedb::reducer]
pub fn action_play_attachment(
    ctx: &ReducerContext,
    match_id: String,
    hand_instance_id: String,
    host_instance_id: String,
) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }
    if ts.phase != Phase::Main {
        return Err("Can only play attachments in Main phase".into());
    }

    let mut att = get_instance(ctx, &hand_instance_id).ok_or("Attachment instance not found")?;
    if att.owner_id != player_id {
        return Err("Not your card".into());
    }
    if att.zone != Zone::Hand {
        return Err("Card not in hand".into());
    }

    let att_def = get_card_def(&att.card_id).ok_or("Unknown card")?;
    if att_def.card_type != CardType::Attachment {
        return Err("Card is not an Attachment".into());
    }

    let host = get_instance(ctx, &host_instance_id).ok_or("Host instance not found")?;
    if host.owner_id != player_id {
        return Err("Host is not your card".into());
    }
    if host.zone != Zone::Board {
        return Err("Host must be on board".into());
    }
    let host_def = get_card_def(&host.card_id).ok_or("Unknown host card")?;
    if host_def.card_type != CardType::Monster {
        return Err("Can only attach to a Monster".into());
    }
    if host.host_instance_id.is_some() {
        return Err("Cannot attach to an attachment".into());
    }

    att.zone = Zone::Board;
    att.host_instance_id = Some(host_instance_id.clone());
    att.is_ready = false;
    let board_count = ctx.db.card_instance().iter()
        .filter(|ci| ci.match_id == match_id && ci.owner_id == player_id && ci.zone == Zone::Board)
        .count();
    att.board_order = board_count as i32;
    ctx.db.card_instance().instance_id().update(att);

    Ok(())
}

#[spacetimedb::reducer]
pub fn action_siphon(
    ctx: &ReducerContext,
    match_id: String,
    instance_id: String,
    amount: i32,
) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }
    if ts.phase != Phase::Main {
        return Err("Siphon only allowed in Main phase".into());
    }

    if amount < 1 || amount > 3 {
        return Err("Siphon amount must be 1 to 3".into());
    }

    let mut inst = get_instance(ctx, &instance_id).ok_or("Instance not found")?;
    if inst.owner_id != player_id {
        return Err("Not your card".into());
    }
    if inst.zone != Zone::Board {
        return Err("Card not on board".into());
    }

    let side = get_active_side_def(&inst).ok_or("Could not get side def")?;

    // Amount limited by available life and remaining force capacity
    let life_available = inst.current_life - 1; // must keep at least 1 life
    let force_available = side.force_cap - inst.current_force;
    let actual = amount.min(life_available).min(force_available);

    if actual <= 0 {
        return Err("Cannot siphon: no life to spare or force is full".into());
    }

    inst.current_life -= actual;
    inst.current_force = (inst.current_force + actual).min(side.force_cap);
    ctx.db.card_instance().instance_id().update(inst);

    Ok(())
}

#[spacetimedb::reducer]
pub fn action_activate_ability(
    ctx: &ReducerContext,
    match_id: String,
    instance_id: String,
    ability_index: u32,
    target_instance_id: Option<String>,
) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }
    if ts.phase != Phase::Main {
        return Err("Abilities can only be activated in Main phase".into());
    }

    let inst = get_instance(ctx, &instance_id).ok_or("Instance not found")?;
    if inst.owner_id != player_id {
        return Err("Not your card".into());
    }
    if inst.zone != Zone::Board {
        return Err("Card not on board".into());
    }

    let side = get_active_side_def(&inst).ok_or("Could not get side")?;
    let ability = side
        .abilities
        .get(ability_index as usize)
        .ok_or_else(|| format!("No ability at index {}", ability_index))?
        .clone();

    if ability.consumes_readiness && !inst.is_ready {
        return Err("Card is not ready".into());
    }

    // Pay cost
    pay_cost(ctx, &instance_id, ability.force_cost, ability.extra_life_cost, &match_id)?;

    // Mark not ready if ability consumes readiness
    if ability.consumes_readiness {
        if let Some(mut i) = get_instance(ctx, &instance_id) {
            i.is_ready = false;
            ctx.db.card_instance().instance_id().update(i);
        }
    }

    // Apply effect
    apply_effect(ctx, &ability, &instance_id, &match_id, player_id, target_instance_id)?;

    Ok(())
}

fn apply_effect(
    ctx: &ReducerContext,
    ability: &AbilityDef,
    source_instance_id: &str,
    match_id: &str,
    player_id: Identity,
    target_instance_id: Option<String>,
) -> Result<(), String> {
    match ability.effect_type {
        EffectType::DamageTarget => {
            let amount = ability.effect_amount;
            let tid = target_instance_id.ok_or("DamageTarget requires a target monster instance")?;
            let mut target = get_instance(ctx, &tid).ok_or("Target not found")?;
            if target.owner_id == player_id {
                return Err("DamageTarget: target must be an enemy card".into());
            }
            target.current_life -= amount;
            let target_id_clone = target.instance_id.clone();
            let destroyed = target.current_life <= 0;
            if !destroyed {
                ctx.db.card_instance().instance_id().update(target);
            }
            if destroyed {
                destroy_card(ctx, &target_id_clone, match_id);
            }
        }
        EffectType::HealSelf => {
            if let Some(mut inst) = get_instance(ctx, source_instance_id) {
                let side = get_active_side_def(&inst).ok_or("No side def")?;
                inst.current_life = (inst.current_life + ability.effect_amount).min(side.life_max);
                ctx.db.card_instance().instance_id().update(inst);
            }
        }
        EffectType::GainForce => {
            if let Some(mut inst) = get_instance(ctx, source_instance_id) {
                let side = get_active_side_def(&inst).ok_or("No side def")?;
                inst.current_force = (inst.current_force + ability.effect_amount).min(side.force_cap);
                ctx.db.card_instance().instance_id().update(inst);
            }
        }
        EffectType::DrawCards => {
            for _ in 0..ability.effect_amount {
                draw_card(ctx, match_id, player_id)?;
            }
        }
        EffectType::FlipSide => {
            if let Some(mut inst) = get_instance(ctx, source_instance_id) {
                let def = get_card_def(&inst.card_id).ok_or("No card def")?;
                match inst.current_side {
                    CardSide::A => {
                        if def.side_b.is_none() {
                            return Err("Card has no Side B".into());
                        }
                        inst.current_side = CardSide::B;
                        let new_side = def.side_b.as_ref().unwrap();
                        inst.current_force = inst.current_force.min(new_side.force_cap);
                        inst.current_life = inst.current_life.min(new_side.life_max);
                    }
                    CardSide::B => {
                        inst.current_side = CardSide::A;
                        let new_side = &def.side_a;
                        inst.current_force = inst.current_force.min(new_side.force_cap);
                        inst.current_life = inst.current_life.min(new_side.life_max);
                    }
                }
                ctx.db.card_instance().instance_id().update(inst);
            }
        }
        EffectType::Detach => {
            if let Some(mut inst) = get_instance(ctx, source_instance_id) {
                if inst.host_instance_id.is_none() {
                    return Ok(());
                }
                inst.host_instance_id = None;
                ctx.db.card_instance().instance_id().update(inst);
            }
        }
    }
    Ok(())
}

#[spacetimedb::reducer]
pub fn action_attack(
    ctx: &ReducerContext,
    match_id: String,
    attacker_instance_id: String,
    target_instance_id: String,
) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }
    if ts.phase != Phase::Combat {
        return Err("Can only attack in Combat phase".into());
    }

    let mut attacker = get_instance(ctx, &attacker_instance_id).ok_or("Attacker not found")?;
    if attacker.owner_id != player_id {
        return Err("Not your card".into());
    }
    if attacker.zone != Zone::Board {
        return Err("Attacker not on board".into());
    }
    if attacker.host_instance_id.is_some() {
        return Err("Attachments cannot attack".into());
    }

    let att_def = get_card_def(&attacker.card_id).ok_or("Unknown card")?;
    if att_def.card_type != CardType::Monster {
        return Err("Only monsters can attack".into());
    }
    if !attacker.is_ready {
        return Err("Attacker is not ready".into());
    }

    attacker.is_ready = false;
    let attack_damage = get_active_side_def(&attacker)
        .ok_or("No side def")?
        .attack_damage;
    ctx.db.card_instance().instance_id().update(attacker);

    let mut target = get_instance(ctx, &target_instance_id).ok_or("Target not found")?;
    if target.owner_id == player_id {
        return Err("Cannot attack your own monster".into());
    }
    if target.zone != Zone::Board {
        return Err("Target not on board".into());
    }
    if target.host_instance_id.is_some() {
        return Err("Cannot directly attack an attachment".into());
    }

    let target_def = get_card_def(&target.card_id).ok_or("Unknown target card")?;
    if target_def.card_type != CardType::Monster {
        return Err("Target is not a monster".into());
    }

    let target_attack = get_active_side_def(&target).ok_or("No side def")?.attack_damage;

    // Simultaneous damage
    target.current_life -= attack_damage;
    let target_destroyed = target.current_life <= 0;

    if !target_destroyed {
        ctx.db.card_instance().instance_id().update(target);
    }

    let mut att_fresh = get_instance(ctx, &attacker_instance_id).ok_or("Attacker gone")?;
    att_fresh.current_life -= target_attack;
    let attacker_destroyed = att_fresh.current_life <= 0;
    if !attacker_destroyed {
        ctx.db.card_instance().instance_id().update(att_fresh);
    }

    if target_destroyed {
        destroy_card(ctx, &target_instance_id, &match_id);
    }
    if attacker_destroyed {
        destroy_card(ctx, &attacker_instance_id, &match_id);
    }

    Ok(())
}

#[spacetimedb::reducer]
pub fn advance_phase(ctx: &ReducerContext, match_id: String) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let mut ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }

    ts.phase = match ts.phase {
        Phase::Main => Phase::Combat,
        Phase::Combat => Phase::End,
        _ => return Err("Cannot advance from this phase manually".into()),
    };
    ctx.db.turn_state().match_id().update(ts);
    Ok(())
}

#[spacetimedb::reducer]
pub fn end_turn(ctx: &ReducerContext, match_id: String) -> Result<(), String> {
    let player_id = ctx.sender();

    let m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    let ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    if ts.active_player_id != player_id {
        return Err("Not your turn".into());
    }

    // Reset monster_played_this_turn for active player
    if let Some(mut mp) = get_match_player(ctx, &match_id, player_id) {
        mp.monster_played_this_turn = false;
        ctx.db.match_player().id().update(mp);
    }

    // Find next player
    let match_players: Vec<MatchPlayer> = ctx.db.match_player().iter()
        .filter(|mp| mp.match_id == match_id)
        .collect();

    let next_player = match_players
        .iter()
        .find(|mp| mp.player_id != player_id)
        .ok_or("Cannot find next player")?;

    let next_player_id = next_player.player_id;

    // Update turn state to Start phase for next player
    let mut ts = ctx.db.turn_state().match_id().find(match_id.clone()).ok_or("No turn state")?;
    ts.active_player_id = next_player_id;
    ts.phase = Phase::Start;
    ts.turn_number += 1;
    ctx.db.turn_state().match_id().update(ts);

    // Execute Start phase for next player immediately
    advance_start_phase(ctx, &match_id)?;

    Ok(())
}

#[spacetimedb::reducer]
pub fn concede(ctx: &ReducerContext, match_id: String) -> Result<(), String> {
    let player_id = ctx.sender();

    let mut m = ctx.db.game_match().match_id().find(match_id.clone()).ok_or("Match not found")?;
    if m.status != MatchStatus::InProgress {
        return Err("Match not in progress".into());
    }

    // Winner is opponent
    let winner = ctx.db.player().iter()
        .find(|p| p.match_id.as_deref() == Some(&match_id) && p.player_id != player_id);

    m.status = MatchStatus::Finished;
    m.winner_player_id = winner.map(|w| w.player_id);
    ctx.db.game_match().match_id().update(m);

    log::info!("Player {:?} conceded match {}", player_id, match_id);
    Ok(())
}

// ─── Connect / Disconnect ─────────────────────────────────────────────────────

#[spacetimedb::reducer(client_connected)]
pub fn on_connect(ctx: &ReducerContext) {
    let pid = ctx.sender();
    if let Some(mut p) = ctx.db.player().player_id().find(pid) {
        p.is_connected = true;
        ctx.db.player().player_id().update(p);
    }
}

#[spacetimedb::reducer(client_disconnected)]
pub fn on_disconnect(ctx: &ReducerContext) {
    let pid = ctx.sender();
    if let Some(mut p) = ctx.db.player().player_id().find(pid) {
        p.is_connected = false;
        ctx.db.player().player_id().update(p);
    }
}

// ─── Deck registry (MVP: hardcoded p1/p2 from generated card_defs) ────────────

fn get_deck_entries(deck_id: &str) -> Option<Vec<(String, i32)>> {
    // These are generated from decks_p1.csv and decks_p2.csv by /scripts/ingest.ts
    // The codegen writes a deck_defs.rs which we include here.
    // For now we include a fallback that mirrors the placeholder CSVs.
    match deck_id {
        "p1" => Some(vec![
            ("CARD_001".into(), 4), ("CARD_002".into(), 4), ("CARD_003".into(), 4),
            ("CARD_004".into(), 4), ("CARD_005".into(), 4), ("CARD_006".into(), 4),
            ("CARD_007".into(), 4), ("CARD_008".into(), 4), ("CARD_009".into(), 4),
            ("CARD_010".into(), 4),
        ]),
        "p2" => Some(vec![
            ("CARD_001".into(), 4), ("CARD_002".into(), 4), ("CARD_003".into(), 4),
            ("CARD_004".into(), 4), ("CARD_005".into(), 4), ("CARD_006".into(), 4),
            ("CARD_007".into(), 4), ("CARD_008".into(), 4), ("CARD_009".into(), 4),
            ("CARD_010".into(), 4),
        ]),
        _ => None,
    }
}

