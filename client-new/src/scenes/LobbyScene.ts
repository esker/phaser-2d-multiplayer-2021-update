import Phaser from "phaser";
import {
  Reducers, cache, on, off, getIdentityHex,
  type MatchRow, type MatchPlayerRow, type PlayerRow,
} from "../helpers/SpacetimeHelper";

// helper: compare Identity-bearing field to hex string
function idEq(a: { toHexString(): string } | string, b: string): boolean {
  return typeof a === "string" ? a === b : a.toHexString() === b;
}

interface LobbyData {
  matchId: string;
  displayName: string;
}

export class LobbyScene extends Phaser.Scene {
  private matchId = "";
  private displayName = "";
  private managedObjects: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super({ key: "LobbyScene" });
  }

  init(data: LobbyData): void {
    this.matchId = data.matchId;
    this.displayName = data.displayName;
  }

  create(): void {
    const { width } = this.scale;
    const cx = width / 2;

    this.add.text(cx, 40, "LOBBY", {
      fontSize: "30px", color: "#00ffcc", fontFamily: "monospace",
    }).setOrigin(0.5);

    this.render();

    const onChange = () => this.render();
    on("matches", onChange);
    on("matchPlayers", onChange);
    on("players", onChange);

    const onTurn = () => {
      off("turnState", onTurn);
      off("matches", onChange);
      off("matchPlayers", onChange);
      off("players", onChange);
      this.scene.start("MatchScene", { matchId: this.matchId, displayName: this.displayName });
    };
    on("turnState", onTurn);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      off("matches", onChange);
      off("matchPlayers", onChange);
      off("players", onChange);
      off("turnState", onTurn);
    });
  }

  private render(): void {
    // Destroy previously managed objects
    this.managedObjects.forEach((o) => o.destroy());
    this.managedObjects = [];

    const { width } = this.scale;
    const cx = width / 2;

    const match: MatchRow | undefined = cache.matches.get(this.matchId);
    if (!match) {
      this.managedObjects.push(
        this.add.text(cx, 200, "Waiting for match data…", {
          fontSize: "16px", color: "#aaa", fontFamily: "monospace",
        }).setOrigin(0.5),
      );
      return;
    }

    const myId = getIdentityHex();
    const matchPlayers: MatchPlayerRow[] = [...cache.matchPlayers.values()].filter(
      (mp) => mp.matchId === this.matchId,
    );

    // Match code display
    this.managedObjects.push(
      this.add.text(cx, 100, `Match Code: ${match.matchCode}`, {
        fontSize: "22px", color: "#ffff00", fontFamily: "monospace",
      }).setOrigin(0.5),
      this.add.text(cx, 130, "(Share this code with your opponent)", {
        fontSize: "13px", color: "#888", fontFamily: "monospace",
      }).setOrigin(0.5),
    );

    let y = 200;
    for (const mp of matchPlayers) {
      const player: PlayerRow | undefined = cache.players.get(
        typeof mp.playerId === "string" ? mp.playerId : mp.playerId.toHexString()
      );
      const name = player?.displayName ?? "Player";
      const deckLabel = mp.deckSubmitted ? "✅ Deck" : "❌ No Deck";
      const readyLabel = mp.isReady ? "✅ Ready" : "❌ Not Ready";
      const youLabel = idEq(mp.playerId, myId) ? " (you)" : "";

      this.managedObjects.push(
        this.add.text(cx, y, `${name}${youLabel}   ${deckLabel}   ${readyLabel}`, {
          fontSize: "16px", color: "#cccccc", fontFamily: "monospace",
        }).setOrigin(0.5),
      );
      y += 30;
    }

    if (matchPlayers.length < 2) {
      this.managedObjects.push(
        this.add.text(cx, y + 20, "Waiting for opponent…", {
          fontSize: "15px", color: "#888", fontFamily: "monospace",
        }).setOrigin(0.5),
      );
    }

    const me = matchPlayers.find((mp) => idEq(mp.playerId, myId));
    if (me) {
      if (!me.deckSubmitted) {
        this.addBtn(cx - 130, 480, "Submit Deck P1", "#336633", () =>
          Reducers.submitDeck(this.matchId, "p1"));
        this.addBtn(cx + 130, 480, "Submit Deck P2", "#335566", () =>
          Reducers.submitDeck(this.matchId, "p2"));
      } else if (!me.isReady) {
        this.addBtn(cx, 480, "READY UP", "#00cc88", () =>
          Reducers.readyUp(this.matchId));
      }

      const allReady = matchPlayers.length === 2 && matchPlayers.every((mp) => mp.isReady);
      if (allReady) {
        this.addBtn(cx, 540, "START MATCH", "#cc8800", () =>
          Reducers.startMatch(this.matchId));
      }
    }
  }

  private addBtn(cx: number, y: number, label: string, color: string, cb: () => void): void {
    const col = parseInt(color.replace("#", ""), 16);
    const bg = this.add.rectangle(cx, y, 200, 38, col, 0.9)
      .setInteractive({ useHandCursor: true });
    const t = this.add.text(cx, y, label, {
      fontSize: "14px", color: "#fff", fontFamily: "monospace",
    }).setOrigin(0.5);
    bg.on("pointerdown", cb);
    bg.on("pointerover", () => bg.setAlpha(1));
    bg.on("pointerout",  () => bg.setAlpha(0.9));
    this.managedObjects.push(bg, t);
  }
}
