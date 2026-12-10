/**
 * boot.ts — контракт с React-оболочкой: startGame(canvas) / stopGame().
 * Вся логика — в Game (game.ts).
 */

import { Game } from "./game";

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
  }
}

let session: Game | null = null;

export function startGame(canvas: HTMLCanvasElement): void {
  stopGame();
  session = new Game(canvas);
}

export function stopGame(): void {
  session?.dispose();
  session = null;
}
