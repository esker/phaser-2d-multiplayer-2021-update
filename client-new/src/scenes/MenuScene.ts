import Phaser from "phaser";
import { Reducers, cache, on, off, getIdentityHex } from "../helpers/SpacetimeHelper";

export class MenuScene extends Phaser.Scene {
  private nameInput!: HTMLInputElement;
  private codeInput!: HTMLInputElement;
  private statusText!: Phaser.GameObjects.Text;
  private displayName = "";

  constructor() {
    super({ key: "MenuScene" });
  }

  create(): void {
    const { width, height } = this.scale;
    const cx = width / 2;

    this.add.text(cx, 60, "CARD GAME MVP", {
      fontSize: "36px", color: "#00ffcc", fontFamily: "monospace",
    }).setOrigin(0.5);

    this.add.text(cx, 140, "Display Name:", {
      fontSize: "16px", color: "#cccccc", fontFamily: "monospace",
    }).setOrigin(0.5);
    this.nameInput = this.makeInput(cx, 170, "Enter your name");

    this.add.text(cx, 240, "─────────────────────────────", {
      fontSize: "14px", color: "#444", fontFamily: "monospace",
    }).setOrigin(0.5);

    this.makeButton(cx, 290, "CREATE MATCH", "#00cc88", () => this.onCreateMatch());

    this.add.text(cx, 360, "Join Match Code:", {
      fontSize: "16px", color: "#cccccc", fontFamily: "monospace",
    }).setOrigin(0.5);
    this.codeInput = this.makeInput(cx, 390, "6-char code");

    this.makeButton(cx, 440, "JOIN MATCH", "#0088cc", () => this.onJoinMatch());

    this.statusText = this.add.text(cx, 510, "", {
      fontSize: "14px", color: "#ff6666", fontFamily: "monospace",
    }).setOrigin(0.5);

    // Watch for our player row to get a matchId assigned
    const onPlayers = () => {
      const myId = getIdentityHex();
      const me = cache.players.get(myId);
      if (me?.matchId) {
        off("players", onPlayers);
        this.cleanup();
        this.scene.start("LobbyScene", { matchId: me.matchId, displayName: this.displayName });
      }
    };
    on("players", onPlayers);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      off("players", onPlayers);
      this.cleanup();
    });

    this.positionInputs();
  }

  private positionInputs(): void {
    // Re-position HTML inputs relative to canvas
    const canvas = this.game.canvas;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / this.scale.width;
    const scaleY = rect.height / this.scale.height;

    const place = (el: HTMLInputElement, cx: number, y: number) => {
      el.style.left  = `${rect.left + (cx - 120) * scaleX}px`;
      el.style.top   = `${rect.top  + (y  -  15) * scaleY}px`;
      el.style.width = `${240 * scaleX}px`;
    };
    place(this.nameInput, this.scale.width / 2, 170);
    place(this.codeInput, this.scale.width / 2, 390);
  }

  private makeInput(cx: number, y: number, placeholder: string): HTMLInputElement {
    const el = document.createElement("input");
    el.type = "text";
    el.placeholder = placeholder;
    el.style.cssText = [
      "position:fixed",
      "background:#1a1a2e",
      "border:1px solid #444",
      "color:#fff",
      "font-size:15px",
      "font-family:monospace",
      "padding:6px 12px",
      "text-align:center",
      "outline:none",
      "border-radius:4px",
      "z-index:100",
    ].join(";");
    document.body.appendChild(el);
    return el;
  }

  private makeButton(cx: number, y: number, label: string, color: string, cb: () => void): void {
    const col = parseInt(color.replace("#", ""), 16);
    const bg = this.add.rectangle(cx, y, 220, 40, col, 0.85)
      .setInteractive({ useHandCursor: true });
    this.add.text(cx, y, label, {
      fontSize: "15px", color: "#ffffff", fontFamily: "monospace",
    }).setOrigin(0.5).setDepth(1);
    bg.on("pointerdown", cb);
    bg.on("pointerover", () => bg.setAlpha(1));
    bg.on("pointerout",  () => bg.setAlpha(0.85));
  }

  private onCreateMatch(): void {
    this.displayName = this.nameInput.value.trim();
    if (!this.displayName) { this.statusText.setText("Enter a display name first."); return; }
    this.statusText.setText("Creating match…").setColor("#aaaaaa");
    Reducers.createMatch(this.displayName);
  }

  private onJoinMatch(): void {
    this.displayName = this.nameInput.value.trim();
    if (!this.displayName) { this.statusText.setText("Enter a display name first."); return; }
    const code = this.codeInput.value.trim().toUpperCase();
    if (code.length !== 6) { this.statusText.setText("Match code must be 6 characters."); return; }
    this.statusText.setText("Joining…").setColor("#aaaaaa");
    Reducers.joinMatch(code, this.displayName);
  }

  private cleanup(): void {
    this.nameInput?.remove();
    this.codeInput?.remove();
  }
}
