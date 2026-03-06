import Phaser from "phaser";
import {
  Reducers, cache, on, off, getIdentityHex,
  type CardInstanceRow, type TurnStateRow,
} from "../helpers/SpacetimeHelper";
import { RulesPanel } from "../ui/RulesPanel";
import { CARD_DEFS } from "../../../shared/card_defs";

// ── helper: compare Identity-bearing field to local hex id ──────────────────
function idEq(a: { toHexString(): string } | string, b: string): boolean {
  return typeof a === "string" ? a === b : a.toHexString() === b;
}

interface MatchData {
  matchId: string;
  displayName: string;
}

type SelectionMode =
  | { type: "none" }
  | { type: "attachment"; handInstanceId: string }
  | { type: "ability"; instanceId: string; abilityIndex: number; needsTarget: boolean }
  | { type: "attack"; attackerInstanceId: string };

export class MatchScene extends Phaser.Scene {
  private matchId = "";
  private myId = "";

  private uiLayer!: Phaser.GameObjects.Container;
  private boardLayer!: Phaser.GameObjects.Container;
  private handLayer!: Phaser.GameObjects.Container;
  private tooltipLayer!: Phaser.GameObjects.Container;

  private rulesPanel!: RulesPanel;
  private statusBar!: Phaser.GameObjects.Text;
  private phaseText!: Phaser.GameObjects.Text;
  private myDeckText!: Phaser.GameObjects.Text;
  private oppDeckText!: Phaser.GameObjects.Text;
  private messageText!: Phaser.GameObjects.Text;
  private actionPanel!: Phaser.GameObjects.Container;

  private selection: SelectionMode = { type: "none" };
  private dirty = true;

  constructor() {
    super({ key: "MatchScene" });
  }

  init(data: MatchData): void {
    this.matchId = data.matchId;
    this.myId = getIdentityHex();
    this.selection = { type: "none" };
  }

  create(): void {
    const { width, height } = this.scale;

    this.boardLayer = this.add.container(0, 0);
    this.handLayer = this.add.container(0, 0);
    this.uiLayer = this.add.container(0, 0);
    this.tooltipLayer = this.add.container(0, 0).setDepth(50);

    this.rulesPanel = new RulesPanel(this);

    this.add.rectangle(width / 2, height / 2, width, height, 0x0a0a14);
    this.add.rectangle(width / 2, height / 2, width, 2, 0x334455).setDepth(1);
    this.add.rectangle(width / 2, height - 90, width, 1, 0x334455).setDepth(1);

    this.phaseText = this.add.text(width / 2, 14, "Phase: —  Turn: —", {
      fontSize: "14px", color: "#aaffcc", fontFamily: "monospace",
    }).setOrigin(0.5, 0).setDepth(2);

    this.oppDeckText = this.add.text(20, 14, "OPP DECK —", {
      fontSize: "16px", color: "#ff9966", fontFamily: "monospace",
    }).setDepth(2);
    this.myDeckText = this.add.text(20, height - 82, "MY DECK —", {
      fontSize: "16px", color: "#66ff88", fontFamily: "monospace",
    }).setDepth(2);

    this.messageText = this.add.text(width / 2, height / 2, "", {
      fontSize: "20px", color: "#ffff00", fontFamily: "monospace",
    }).setOrigin(0.5).setDepth(10);

    this.statusBar = this.add.text(width - 10, 14, "", {
      fontSize: "13px", color: "#888888", fontFamily: "monospace",
    }).setOrigin(1, 0).setDepth(2);

    this.actionPanel = this.add.container(0, 0).setDepth(5);
    this.buildActionButtons();

    const redraw = () => { this.dirty = true; };
    on("cardInstances", redraw);
    on("turnState", redraw);
    on("players", redraw);
    on("matches", redraw);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      off("cardInstances", redraw);
      off("turnState", redraw);
      off("players", redraw);
      off("matches", redraw);
    });

    this.dirty = true;
  }

  update(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.redraw();
  }

  private redraw(): void {
    this.boardLayer.removeAll(true);
    this.handLayer.removeAll(true);
    this.uiLayer.removeAll(true);
    this.tooltipLayer.removeAll(true);

    const ts = cache.turnState.get(this.matchId);
    const match = cache.matches.get(this.matchId);

    if (match?.status === "Finished") {
      const winnerId = match.winnerPlayerId
        ? (typeof match.winnerPlayerId === "string"
            ? match.winnerPlayerId
            : match.winnerPlayerId.toHexString())
        : null;
      this.showEndScreen(winnerId);
      return;
    }

    this.updateHUD(ts);
    this.renderBoards(ts);
    this.renderHand(ts);
  }

  private updateHUD(ts: TurnStateRow | undefined): void {
    const allCards = [...cache.cardInstances.values()].filter(
      (ci) => ci.matchId === this.matchId,
    );
    const myDeckCount = allCards.filter(
      (ci) => idEq(ci.ownerId, this.myId) && ci.zone === "Deck",
    ).length;
    const oppDeckCount = allCards.filter(
      (ci) => !idEq(ci.ownerId, this.myId) && ci.zone === "Deck",
    ).length;

    this.myDeckText.setText(`MY DECK: ${myDeckCount}`);
    this.oppDeckText.setText(`OPP DECK: ${oppDeckCount}`);

    if (ts) {
      const isMyTurn = idEq(ts.activePlayerId, this.myId);
      this.phaseText.setText(
        `Phase: ${ts.phase}  |  Turn: ${ts.turnNumber}  |  ${isMyTurn ? "YOUR TURN" : "Opponent's Turn"}`,
      );
      this.statusBar.setText(isMyTurn ? "Your turn" : "Waiting…");
    }
  }

  private renderBoards(ts: TurnStateRow | undefined): void {
    const { width, height } = this.scale;
    const allInstances = [...cache.cardInstances.values()].filter(
      (ci) => ci.matchId === this.matchId && ci.zone === "Board",
    );

    const myBoard = allInstances.filter(
      (ci) => idEq(ci.ownerId, this.myId) && !ci.hostInstanceId,
    );
    const oppBoard = allInstances.filter(
      (ci) => !idEq(ci.ownerId, this.myId) && !ci.hostInstanceId,
    );

    this.renderCardRow(oppBoard, allInstances, width, 190, false, ts);
    this.renderCardRow(myBoard, allInstances, width, 440, true, ts);
  }

  private renderCardRow(
    monsters: CardInstanceRow[],
    all: CardInstanceRow[],
    width: number,
    cy: number,
    isMe: boolean,
    ts: TurnStateRow | undefined,
  ): void {
    const startX = 200;
    const gap = 140;
    monsters
      .sort((a, b) => a.boardOrder - b.boardOrder)
      .forEach((inst, idx) => {
        const x = startX + idx * gap;
        const attachments = all.filter((ci) => ci.hostInstanceId === inst.instanceId);
        this.renderBoardCard(inst, attachments, x, cy, isMe, ts);
      });
  }

  private renderBoardCard(
    inst: CardInstanceRow,
    attachments: CardInstanceRow[],
    x: number,
    y: number,
    isMe: boolean,
    ts: TurnStateRow | undefined,
  ): void {
    const def = CARD_DEFS[inst.cardId];
    const isReady = inst.isReady;

    const borderCol = isReady && isMe ? 0x00ff88 : isMe ? 0x336644 : 0x883333;
    const bg = this.add.rectangle(x, y, 120, 90, isMe ? 0x1a2a1a : 0x2a1a1a)
      .setStrokeStyle(2, borderCol)
      .setInteractive({ useHandCursor: true });

    const sideDef = inst.currentSide === "A" ? def?.sideA : (def?.sideB ?? def?.sideA);
    const name = def?.displayName ?? inst.cardId;

    const nameT = this.add.text(x, y - 32, name, {
      fontSize: "10px", color: "#ffffff", fontFamily: "monospace",
      wordWrap: { width: 110 },
    }).setOrigin(0.5);

    const statsT = this.add.text(x, y - 2, [
      `❤${inst.currentLife}/${sideDef?.lifeMax ?? "?"}  ⚡${inst.currentForce}/${sideDef?.forceCap ?? "?"}`,
      `⚔${sideDef?.attackDamage ?? 0}  ${inst.currentSide === "B" ? "[B]" : ""}`,
      inst.isReady ? "◉ READY" : "○ spent",
    ].join("\n"), {
      fontSize: "9px", color: "#aaffcc", fontFamily: "monospace", align: "center",
    }).setOrigin(0.5);

    attachments.forEach((att, i) => {
      const attDef = CARD_DEFS[att.cardId];
      const badge = this.add.rectangle(x - 45 + i * 24, y + 38, 20, 14, 0x333388)
        .setStrokeStyle(1, 0x8888ff)
        .setInteractive({ useHandCursor: true });
      const badgeTxt = this.add.text(x - 45 + i * 24, y + 38,
        (attDef?.displayName ?? "?").slice(0, 3), {
          fontSize: "7px", color: "#aaaaff", fontFamily: "monospace",
        }).setOrigin(0.5);
      this.boardLayer.add([badge, badgeTxt]);
      badge.on("pointerdown", () => this.onBoardCardClick(att, ts));
    });

    this.boardLayer.add([bg, nameT, statsT]);
    bg.on("pointerdown", () => this.onBoardCardClick(inst, ts));
    bg.on("pointerover", () => this.showTooltip(inst, x, y - 60));
    bg.on("pointerout",  () => this.clearTooltip());
  }


  private renderHand(ts: TurnStateRow | undefined): void {
    const { width, height } = this.scale;
    const hand = [...cache.cardInstances.values()].filter(
      (ci) => ci.matchId === this.matchId && idEq(ci.ownerId, this.myId) && ci.zone === "Hand",
    );

    const cardW = 100;
    const gap = 10;
    const totalW = hand.length * (cardW + gap) - gap;
    const startX = (width - totalW) / 2 + cardW / 2;
    const cy = height - 46;

    const isMyTurn = ts ? idEq(ts.activePlayerId, this.myId) : false;
    const canPlay = isMyTurn && ts?.phase === "Main";

    hand.forEach((inst, idx) => {
      const x = startX + idx * (cardW + gap);
      const def = CARD_DEFS[inst.cardId];
      const name = def?.displayName ?? inst.cardId;
      const type = def?.type ?? "?";

      const bg = this.add.rectangle(x, cy, cardW, 70, 0x1a1a2e)
        .setStrokeStyle(2, canPlay ? 0x8888ff : 0x333344)
        .setInteractive({ useHandCursor: canPlay });

      const txt = this.add.text(x, cy, [
        name.slice(0, 12),
        `[${type}]`,
        `L${def?.sideA.lifeMax}  ⚔${def?.sideA.attackDamage}`,
      ].join("\n"), {
        fontSize: "9px", color: "#ccccff", fontFamily: "monospace", align: "center",
      }).setOrigin(0.5);

      this.handLayer.add([bg, txt]);

      if (canPlay) {
        bg.on("pointerdown", () => this.onHandCardClick(inst, ts));
        bg.on("pointerover", () => this.showTooltip(inst, x, cy - 80));
        bg.on("pointerout",  () => this.clearTooltip());
      }
    });

    // Opponent hand count
    const oppHand = [...cache.cardInstances.values()].filter(
      (ci) => ci.matchId === this.matchId && !idEq(ci.ownerId, this.myId) && ci.zone === "Hand",
    );
    this.uiLayer.add(this.add.text(this.scale.width - 10, 40, `OPP HAND: ${oppHand.length}`, {
      fontSize: "13px", color: "#888", fontFamily: "monospace",
    }).setOrigin(1, 0).setDepth(2));
  }

  private onHandCardClick(inst: CardInstanceRow, ts: TurnStateRow | undefined): void {
    if (!ts || !idEq(ts.activePlayerId, this.myId) || ts.phase !== "Main") return;

    const def = CARD_DEFS[inst.cardId];
    if (!def) return;

    if (def.type === "Monster") {
      const myMp = [...cache.matchPlayers.values()].find(
        (mp) => mp.matchId === this.matchId && idEq(mp.playerId, this.myId),
      );
      if (myMp?.monsterPlayedThisTurn) {
        this.showMessage("Already played a Monster this turn!");
        return;
      }
      Reducers.playMonster(this.matchId, inst.instanceId);
      this.selection = { type: "none" };
    } else if (def.type === "Attachment") {
      this.selection = { type: "attachment", handInstanceId: inst.instanceId };
      this.showMessage("Click a friendly Monster to attach to.");
    }
  }

  private onBoardCardClick(inst: CardInstanceRow, ts: TurnStateRow | undefined): void {
    if (!ts) return;

    const isMyTurn = idEq(ts.activePlayerId, this.myId);
    const isMyCard = idEq(inst.ownerId, this.myId);

    if (this.selection.type === "attachment" && isMyCard) {
      const def = CARD_DEFS[inst.cardId];
      if (def?.type === "Monster" && inst.zone === "Board" && !inst.hostInstanceId) {
        Reducers.playAttachment(this.matchId, this.selection.handInstanceId, inst.instanceId);
        this.selection = { type: "none" };
        this.showMessage("");
        return;
      }
    }

    if (this.selection.type === "ability" && this.selection.needsTarget) {
      const s = this.selection;
      Reducers.activateAbility(this.matchId, s.instanceId, s.abilityIndex, inst.instanceId);
      this.selection = { type: "none" };
      this.showMessage("");
      return;
    }

    if (this.selection.type === "attack" && !isMyCard) {
      Reducers.attack(this.matchId, this.selection.attackerInstanceId, inst.instanceId);
      this.selection = { type: "none" };
      this.showMessage("");
      return;
    }

    if (this.selection.type !== "none") {
      this.selection = { type: "none" };
      this.showMessage("");
      return;
    }

    if (isMyTurn && isMyCard) {
      this.openCardActions(inst, ts);
    }
  }

  private openCardActions(inst: CardInstanceRow, ts: TurnStateRow | undefined): void {
    if (!ts) return;
    const { width, height } = this.scale;
    const def = CARD_DEFS[inst.cardId];
    const sideDef = inst.currentSide === "A" ? def?.sideA : (def?.sideB ?? def?.sideA);

    this.actionPanel.removeAll(true);

    let btnY = height - 145;
    const btnX = width - 160;

    if (ts.phase === "Main") {
      this.addActionBtn(btnX, btnY, "Siphon", 0x335533, () => {
        Reducers.siphon(this.matchId, inst.instanceId, 2);
        this.actionPanel.removeAll(true);
      });
      btnY -= 38;
    }

    const isAttachment = !!inst.hostInstanceId || def?.type === "Attachment";
    if (ts.phase === "Combat" && !isAttachment && inst.isReady) {
      this.addActionBtn(btnX, btnY, "Attack", 0x553333, () => {
        this.selection = { type: "attack", attackerInstanceId: inst.instanceId };
        this.showMessage("Click an enemy Monster to attack.");
        this.actionPanel.removeAll(true);
      });
      btnY -= 38;
    }

    if (sideDef && ts.phase === "Main") {
      sideDef.abilities.forEach((ab, idx) => {
        const canUse = !ab.consumesReadiness || inst.isReady;
        this.addActionBtn(
          btnX, btnY,
          `${ab.name} (F${ab.forceCost})`,
          canUse ? 0x334455 : 0x222222,
          () => {
            if (!canUse) { this.showMessage("Card is not ready."); return; }
            const needsTarget = ab.target !== "Self";
            if (needsTarget) {
              this.selection = { type: "ability", instanceId: inst.instanceId, abilityIndex: idx, needsTarget: true };
              this.showMessage(`Click target for: ${ab.name}`);
            } else {
              Reducers.activateAbility(this.matchId, inst.instanceId, idx, null);
            }
            this.actionPanel.removeAll(true);
          },
        );
        btnY -= 38;
      });
    }
  }

  private addActionBtn(x: number, y: number, label: string, color: number, cb: () => void): void {
    const bg = this.add.rectangle(x, y, 150, 30, color, 0.9)
      .setInteractive({ useHandCursor: true });
    const t = this.add.text(x, y, label, {
      fontSize: "11px", color: "#fff", fontFamily: "monospace",
    }).setOrigin(0.5);
    bg.on("pointerdown", cb);
    bg.on("pointerover", () => bg.setAlpha(1));
    bg.on("pointerout",  () => bg.setAlpha(0.9));
    this.actionPanel.add([bg, t]);
  }

  private buildActionButtons(): void {
    const { width, height } = this.scale;

    this.makeHudBtn(width - 250, height - 20, "Next Phase ▶", 0x225533, () => {
      const ts = cache.turnState.get(this.matchId);
      if (!ts || !idEq(ts.activePlayerId, this.myId)) return;
      if (ts.phase === "Main" || ts.phase === "Combat") {
        Reducers.advancePhase(this.matchId);
      }
    });

    this.makeHudBtn(width - 100, height - 20, "End Turn ⏎", 0x553322, () => {
      const ts = cache.turnState.get(this.matchId);
      if (!ts || !idEq(ts.activePlayerId, this.myId)) return;
      Reducers.endTurn(this.matchId);
    });

    this.makeHudBtn(70, height - 20, "Rules ?", 0x223355, () => {
      this.rulesPanel.show();
    });

    this.makeHudBtn(190, height - 20, "Concede ✕", 0x552233, () => {
      Reducers.concede(this.matchId);
    });
  }

  private makeHudBtn(x: number, y: number, label: string, color: number, cb: () => void): void {
    const bg = this.add.rectangle(x, y, 120, 28, color)
      .setInteractive({ useHandCursor: true }).setDepth(5);
    const t = this.add.text(x, y, label, {
      fontSize: "11px", color: "#fff", fontFamily: "monospace",
    }).setOrigin(0.5).setDepth(6);
    bg.on("pointerdown", cb);
    void t;
  }

  private showTooltip(inst: CardInstanceRow, x: number, y: number): void {
    this.clearTooltip();
    const def = CARD_DEFS[inst.cardId];
    const sideDef = inst.currentSide === "A" ? def?.sideA : (def?.sideB ?? def?.sideA);
    if (!def || !sideDef) return;

    const lines = [
      def.displayName,
      `Type: ${def.type}  Side: ${inst.currentSide}`,
      `Life: ${inst.currentLife}/${sideDef.lifeMax}`,
      `Force: ${inst.currentForce}/${sideDef.forceCap}`,
      `Attack: ${sideDef.attackDamage}`,
      `Ready: ${inst.isReady ? "Yes" : "No"}`,
      "── Abilities ──",
      ...sideDef.abilities.map((ab) =>
        `${ab.name} F${ab.forceCost}${ab.extraLifeCost ? `+L${ab.extraLifeCost}` : ""}: ${ab.effectType}(${ab.effectAmount}) → ${ab.target}${ab.consumesReadiness ? " [uses ready]" : ""}`,
      ),
    ];

    const { width } = this.scale;
    const clampedX = Math.min(x, width - 200);
    const lineH = 14;
    const bg = this.add.rectangle(
      clampedX + 95, y + (lines.length * lineH) / 2,
      200, lines.length * lineH + 10, 0x000022, 0.92,
    ).setStrokeStyle(1, 0x446688);
    const txt = this.add.text(clampedX, y, lines.join("\n"), {
      fontSize: "10px", color: "#ccddff", fontFamily: "monospace",
    });
    this.tooltipLayer.add([bg, txt]);
  }

  private clearTooltip(): void {
    this.tooltipLayer.removeAll(true);
  }

  private showMessage(msg: string): void {
    this.messageText.setText(msg);
  }

  private showEndScreen(winnerPlayerId: string | null): void {
    const { width, height } = this.scale;
    const myWin = winnerPlayerId === this.myId;
    const msg = winnerPlayerId === null ? "GAME OVER — Draw" : myWin ? "🏆 YOU WIN!" : "💀 YOU LOSE";

    this.add.rectangle(width / 2, height / 2, 500, 200, 0x000022, 0.95).setDepth(20);
    this.add.text(width / 2, height / 2 - 40, msg, {
      fontSize: "40px", color: myWin ? "#00ff88" : "#ff4444", fontFamily: "monospace",
    }).setOrigin(0.5).setDepth(21);

    const menuBtn = this.add.rectangle(width / 2, height / 2 + 50, 200, 40, 0x225588)
      .setInteractive({ useHandCursor: true }).setDepth(21);
    this.add.text(width / 2, height / 2 + 50, "Back to Menu", {
      fontSize: "18px", color: "#fff", fontFamily: "monospace",
    }).setOrigin(0.5).setDepth(22);
    menuBtn.on("pointerdown", () => this.scene.start("MenuScene"));
  }
}
