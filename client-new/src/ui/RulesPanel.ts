import Phaser from "phaser";

const RULES_TEXT = `
CARD GAME MVP — RULES REFERENCE
────────────────────────────────────────────────────────

GOAL
  Force your opponent to draw from an empty deck → they lose.
  If you concede, you lose.

TURN PHASES
  1. Start  – Draw 1 card. Ready all your cards.
  2. Main   – Play 1 Monster per turn. Play any Attachments.
               Activate abilities. Siphon.
  3. Combat – Attack enemy Monsters with your ready Monsters.
  4. End    – Switch active player.

CARDS
  Monster   – Has Life, Force, ForceCap, AttackDamage, Abilities.
               Can attack (if ready). Can use abilities.
  Attachment– Attaches to a friendly Monster host.
               Cannot attack. Has own Life/Force/Abilities.
               Destroyed if host dies.

FORCE & SIPHON
  Siphon: convert 1–3 of a card's Life → Force (limited by ForceCap).
  Paying costs: pay Force first.
    If Force is short, spend Life 1-for-1 to cover deficit.
    If Life reaches 0 → card is destroyed.
  Some abilities also have ExtraLifeCost (paid after ForceCost).

COMBAT
  Select attacker → select target enemy Monster.
  Both deal AttackDamage simultaneously. Life ≤ 0 → destroyed.
  Attacker becomes not-ready after attacking.

ABILITIES (Effect Types)
  DamageTarget(N)  – Deal N damage to target enemy monster.
  HealSelf(N)      – Restore N Life (capped at LifeMax).
  GainForce(N)     – Gain N Force (capped at ForceCap).
  DrawCards(N)     – Draw N cards from your deck.
  FlipSide         – Toggle card to Side B / Side A.
  Detach           – Detach this attachment, becomes a standalone card.

DOUBLE-SIDED CARDS
  Enter play as Side A. FlipSide toggles.
  On flip: Force clamped to new ForceCap; Life clamped to new LifeMax.

DECK
  40 cards. Shuffled at match start (server seed).
  Hand: start with 5. No mulligan.
  Empty deck on draw → you lose.
`;

export class RulesPanel {
  private container!: Phaser.GameObjects.Container;
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  show(): void {
    if (this.container) { this.container.setVisible(true); return; }

    const { width, height } = this.scene.scale;
    const panelW = 720;
    const panelH = 560;
    const cx = width / 2;
    const cy = height / 2;

    const bg = this.scene.add.rectangle(0, 0, width, height, 0x000000, 0.7)
      .setInteractive(); // block clicks behind

    const panel = this.scene.add.rectangle(0, 0, panelW, panelH, 0x111122, 0.97)
      .setStrokeStyle(2, 0x00ffcc);

    const txt = this.scene.add.text(
      -panelW / 2 + 20,
      -panelH / 2 + 16,
      RULES_TEXT,
      {
        fontSize: "12px",
        color: "#cccccc",
        fontFamily: "monospace",
        wordWrap: { width: panelW - 40 },
        lineSpacing: 2,
      },
    );

    const closeBtn = this.scene.add.rectangle(panelW / 2 - 30, -panelH / 2 + 20, 50, 26, 0xcc3300)
      .setInteractive({ useHandCursor: true });
    const closeTxt = this.scene.add.text(panelW / 2 - 30, -panelH / 2 + 20, "CLOSE", {
      fontSize: "11px", color: "#fff", fontFamily: "monospace",
    }).setOrigin(0.5);

    closeBtn.on("pointerdown", () => this.hide());

    this.container = this.scene.add.container(cx, cy, [bg, panel, txt, closeBtn, closeTxt]);
    this.container.setDepth(100);
  }

  hide(): void {
    this.container?.setVisible(false);
  }

  isVisible(): boolean {
    return this.container?.visible ?? false;
  }
}
