# How to Play — Card Game MVP

> **Genre:** 1v1 digital card game  
> **Theme:** Cyberpunk / Network security  
> **Players:** 2 (online, real-time via SpacetimeDB)

---

## Objective

**Force your opponent to draw from an empty deck.** The first player who must draw a card but has none left in their deck loses.  
You may also **Concede** at any time to forfeit the match.

---

## Cards

There are two card types:

| Type | Description |
|---|---|
| **Monster** | Placed on your board. Attacks, uses abilities, and can hold Attachments. |
| **Attachment** | Attaches to one of your friendly Monsters. Cannot attack. Has its own Life, Force, and abilities. Destroyed when its host is destroyed. |

Every card has the following stats:

- **Life (L)** — the card's health. Reaches 0 → card is destroyed.
- **Force (⚡)** — a resource pool used to pay for abilities. Capped at **ForceCap**.
- **Attack Damage (⚔)** — damage dealt when this Monster attacks (Monsters only).
- **Abilities** — special actions the card can perform.

### Double-Sided Cards

Some Monsters have a **Side A** and a **Side B**. Cards enter play on Side A. The **FlipSide** ability swaps to the other side (or back). On flip, Life and Force are clamped to the new side's caps.

---

## The Deck

- Each player's deck contains exactly **40 cards**.
- Decks are shuffled on the server using a seeded RNG at match start.
- No mulligans. You draw your opening hand and play.
- **Drawing from an empty deck = you lose.**

---

## Match Setup

1. **Create or Join** a lobby using a 6-character match code.
2. Each player **submits a deck** (`p1` or `p2` in the current build).
3. Each player clicks **Ready Up**.
4. Either player clicks **Start Match**.
5. A coin flip determines who goes first.
6. Both players draw **5 cards** to start.

---

## Turn Structure

Each turn has **4 phases** that proceed in order:

### 1. Start Phase *(automatic)*
- Draw **1 card** from your deck. If your deck is empty, you lose.
- All of your cards on the board become **Ready** (◉).

### 2. Main Phase
During your Main Phase you may do any of the following in any order:

- **Play a Monster** — Place one Monster from your hand onto the board per turn. It enters **not ready** (summoning sickness) and cannot attack until your next Start Phase.
- **Play an Attachment** — Play any number of Attachment cards from your hand and attach each to one of your friendly Monsters on the board.
- **Siphon** — Convert 1–3 of a card's Life into Force (see *Force & Siphon* below).
- **Activate Abilities** — Use any ability on a board card you own (costs apply).

### 3. Combat Phase
- Select one of your **ready** Monsters to attack.
- Choose a target **enemy Monster**.
- Both cards deal their Attack Damage **simultaneously**. Cards with Life ≤ 0 are destroyed, along with any Attachments they hosted.
- Each Monster can attack **once per turn** (it becomes *not ready* after attacking).
- You can perform multiple attacks (one per ready Monster).

### 4. End Phase *(automatic)*
- Your turn ends. The opponent's Start Phase begins immediately.

---

## Force & Siphon

**Force** is the resource used to pay ability costs.

Cards start each match with **0 Force**. To build it up, use **Siphon**:

> **Siphon** converts 1–3 of a card's own Life into Force.  
> The card must keep at least 1 Life (you can't Siphon yourself to death).  
> Gain is capped at the card's ForceCap.

**Paying ability costs:**
1. Force is spent first.
2. If Force is insufficient, **Life is spent 1-for-1** to cover the deficit.
3. If Life reaches 0 during cost payment → the card is **destroyed**.
4. Some abilities also have an additional **ExtraLifeCost** paid after Force.

---

## Abilities

Each card can have one or more abilities, visible in the tooltip (hover over any board card).

| Effect | Description |
|---|---|
| **DamageTarget(N)** | Deal N damage to a target enemy Monster. |
| **HealSelf(N)** | Restore N Life to this card (capped at its LifeMax). |
| **GainForce(N)** | Gain N Force (capped at ForceCap). |
| **DrawCards(N)** | Draw N cards from your deck. |
| **FlipSide** | Toggle this card between Side A and Side B. |
| **Detach** | Detach this Attachment from its host; it becomes a standalone board card. |

Abilities that **Consume Readiness** require the card to be ready (◉), and it becomes *not ready* after use.  
Abilities that **do not** consume readiness can be used even if the card is spent.

---

## Card Reference

All 10 cards in the current build:

| ID | Name | Type | Life | ForceCap | Atk | Key Abilities |
|---|---|---|---|---|---|---|
| CARD_001 | **Firewall** | Monster | 8 (A) / 5 (B) | 5 / 8 | 3 / 5 | Packet Filter, Reinforce, Data Surge, Force Tap, Flip Back |
| CARD_002 | **Ping Bot** | Monster | 6 | 4 | 2 | Echo (deal 1), Scan (draw 1) |
| CARD_003 | **Root Kit** | Monster | 10 | 6 | 4 | Exploit (deal 5, costs life), Self Heal |
| CARD_004 | **Logic Bomb** | Attachment | 4 | 3 | — | Detonate (deal 3), Fuse (gain force) |
| CARD_005 | **Shield Daemon** | Monster | 7 | 5 | 2 | Absorb (heal 4), Counter (deal 3) |
| CARD_006 | **Byte Leech** | Attachment | 3 | 4 | — | Drain (deal 2), Sap Force (gain force) |
| CARD_007 | **Ghost Process** | Monster | 5 | 6 | 3 | Phase Shift (heal 3), Draw Cycle (draw 2) |
| CARD_008 | **Compiler** | Monster | 9 | 4 | 3 | Optimize (gain force), Stack Overflow (deal 6, costs life) |
| CARD_009 | **Memory Leak** | Attachment | 5 | 5 | — | Corrupt (deal 4), Seep (heal 2) |
| CARD_010 | **Kernel Panic** | Monster | 12 | 3 | 5 | Crash (deal 7), Reboot (heal 5) |

---

## Win Conditions

You win if:
- The **opponent attempts to draw from an empty deck** (deck-out).
- The **opponent concedes**.

You lose if:
- You must draw but your **deck is empty**.
- You **concede**.

---

## UI Guide

| Element | Description |
|---|---|
| **Phase display** (top centre) | Shows current phase, turn number, and whose turn it is. |
| **OPP DECK** (top left) | Number of cards remaining in your opponent's deck. |
| **MY DECK** (bottom left) | Number of cards remaining in your deck. |
| **OPP HAND** (top right) | Number of cards in the opponent's hand. |
| **◉ READY / ○ spent** | Shown on each board card. Green border = ready, dim = spent. |
| **Hover any card** | Shows a tooltip with full stats and ability list. |
| **Click your board card** | Opens the action panel (Siphon, Abilities, Attack). |
| **Click a hand card** | Plays it (Monster → board; Attachment → prompts for host). |
| **Next Phase ▶** | Advances Main → Combat → End manually. |
| **End Turn ⏎** | Ends your turn immediately (skips remaining phases). |
| **Rules ?** | Opens the in-game rules reference panel. |
| **Concede ✕** | Forfeit the match. |

