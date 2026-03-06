import Phaser from "phaser";
import { connect } from "../helpers/SpacetimeHelper";

export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: "BootScene" });
  }

  preload(): void {
    // No external assets — all rendering is rect + text
  }

  create(): void {
    const { width, height } = this.scale;

    this.add
      .text(width / 2, height / 2 - 20, "CARD GAME MVP", {
        fontSize: "32px",
        color: "#00ffcc",
        fontFamily: "monospace",
      })
      .setOrigin(0.5);

    const status = this.add
      .text(width / 2, height / 2 + 30, "Connecting to SpacetimeDB…", {
        fontSize: "16px",
        color: "#aaaaaa",
        fontFamily: "monospace",
      })
      .setOrigin(0.5);

    connect(
      (_identity, _token) => {
        status.setText("Connected!");
        this.time.delayedCall(500, () => {
          this.scene.start("MenuScene");
        });
      },
      (err) => {
        status.setText(`Connection failed: ${err.message}`);
      },
    );
  }
}

