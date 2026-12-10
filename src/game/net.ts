/**
 * net.ts — транспорт для кооператива.
 * Два реализации одного контракта:
 *  - PeerNet  — онлайн P2P через публичный брокер PeerJS (0.peerjs.com), игроки на разных ПК;
 *  - LocalNet — BroadcastChannel между вкладками одного браузера (проверка/игра рядом).
 * Хост всегда авторитетен: гость шлёт ввод, хост шлёт снапшоты.
 */

export type Role = "host" | "guest";

export interface NetHandlers {
  /** Канал готов: роль назначена, можно слать сообщения. */
  onOpen: (role: Role) => void;
  /** У хоста: второй игрок реально подключился к комнате. */
  onPeerConnect?: () => void;
  onMessage: (msg: Record<string, unknown>) => void;
  onClose: () => void;
  onError: (message: string) => void;
}

export interface NetClient {
  readonly role: Role | null;
  send(msg: unknown): void;
  close(): void;
}

// ---------------------------------------------------------------------------
// LocalNet: BroadcastChannel. Первый «hello» без ответа в таймаут = хост.
// ---------------------------------------------------------------------------
export class LocalNet implements NetClient {
  role: Role | null = null;
  private ch: BroadcastChannel;
  private peerId = Math.random().toString(36).slice(2, 10);
  private alive = true;

  constructor(code: string, private want: Role, private h: NetHandlers) {
    this.ch = new BroadcastChannel(`cepi2-${code.toUpperCase()}`);
    this.ch.onmessage = (e: MessageEvent) => this.onMsg(e.data);
    if (want === "host") {
      this.role = "host";
      queueMicrotask(() => this.h.onOpen("host"));
    } else {
      // гость: представляемся, ждём назначения роли
      const reply = setInterval(() => {
        if (!this.alive) return clearInterval(reply);
        this.ch.postMessage({ t: "hello", id: this.peerId });
      }, 300);
      this.ch.postMessage({ t: "hello", id: this.peerId });
      setTimeout(() => {
        clearInterval(reply);
        if (this.alive && !this.role) this.h.onError("Хост не найден — проверь код комнаты");
      }, 5000);
      this.helloTimer = reply;
    }
  }
  private helloTimer: ReturnType<typeof setInterval> | null = null;

  private onMsg(m: Record<string, unknown>): void {
    if (!this.alive || m.from === this.peerId) return;
    if (m.t === "hello") {
      if (this.role === "host") {
        this.ch.postMessage({ t: "assign", to: m.id });
        this.h.onPeerConnect?.();
      }
      return;
    }
    if (m.t === "assign" && this.want === "guest" && !this.role) {
      this.role = "guest";
      if (this.helloTimer) clearInterval(this.helloTimer);
      this.h.onOpen("guest");
      return;
    }
    if (m.t === "bye") {
      this.h.onClose();
      return;
    }
    this.h.onMessage(m);
  }

  send(msg: unknown): void {
    if (!this.alive) return;
    this.ch.postMessage({ ...(msg as object), from: this.peerId } as Record<string, unknown>);
  }

  close(): void {
    if (!this.alive) return;
    this.ch.postMessage({ t: "bye", from: this.peerId });
    this.alive = false;
    this.ch.close();
  }
}

// ---------------------------------------------------------------------------
// PeerNet: PeerJS DataChannel. Хост занимает id cepi2-<code>, гость коннектится.
// ---------------------------------------------------------------------------
import Peer from "peerjs";
import type { DataConnection } from "peerjs";

export class PeerNet implements NetClient {
  role: Role | null = null;
  private peer: Peer;
  private conn: DataConnection | null = null;
  private alive = true;

  constructor(code: string, want: Role, private h: NetHandlers) {
    const id = `cepi2-${code.toUpperCase()}`;
    this.peer = want === "host" ? new Peer(id) : new Peer();
    this.role = want;

    this.peer.on("error", (err) => {
      if (!this.alive) return;
      const type = (err as { type?: string }).type;
      if (type === "unavailable-id") this.h.onError("Комната с таким кодом уже существует");
      else if (type === "peer-unavailable") this.h.onError("Хост не найден — проверь код комнаты");
      else this.h.onError(`Сеть: ${type ?? "ошибка соединения"}`);
    });

    if (want === "host") {
      this.peer.on("open", () => this.h.onOpen("host"));
      this.peer.on("connection", (conn) => {
        if (this.conn) return conn.close(); // комната на двоих
        this.attach(conn);
        conn.on("open", () => this.h.onPeerConnect?.());
      });
    } else {
      this.peer.on("open", () => {
        const conn = this.peer.connect(id, { reliable: true });
        this.attach(conn);
        conn.on("open", () => this.h.onOpen("guest"));
      });
    }
  }

  private attach(conn: DataConnection): void {
    this.conn = conn;
    conn.on("data", (d: unknown) => this.alive && this.h.onMessage(d as Record<string, unknown>));
    conn.on("close", () => this.alive && this.h.onClose());
    conn.on("error", () => this.alive && this.h.onClose());
  }

  send(msg: unknown): void {
    if (this.conn?.open) this.conn.send(msg);
  }

  close(): void {
    this.alive = false;
    this.conn?.close();
    this.peer.destroy();
  }
}

export function genCode(): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 4; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}
