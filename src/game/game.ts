/**
 * game.ts — оркестратор «На цепи»: состояния, сеть, синхронизация, камера, цикл.
 *
 * Сетевая модель: хост авторитетен. Хост гоняет физику (оба персонажа) и шлёт снапшоты 20 Гц;
 * гость шлёт свой ввод 30 Гц и рендерит интерполированные снапшоты с задержкой 120 мс.
 * Оба игрока на разных ПК: онлайн — P2P через PeerJS, локально — BroadcastChannel между вкладками.
 */

import * as THREE from "three";
import { GameLoop } from "./engine";
import { Input } from "./input";
import { GAME_CONFIG } from "./config";
import { generateTower, seedFromCode, TowerLayout } from "./tower";
import { World } from "./world";
import { buildHumanoid, Humanoid } from "./characters";
import { Sim, EMPTY_CMD, InputCmd } from "./physics";
import { Hud } from "./hud";
import { NetClient, PeerNet, LocalNet, genCode, Role } from "./net";
import { Sfx } from "./audio";

type State = "title" | "joining" | "playing" | "win" | "error";

interface Snap {
  rt: number;
  p: number[][];
  lava: number;
  falls: number;
  time: number;
  mv: number[][];
}

const FEET_OFFSET = 0.63; // капсула: центр → ступни
const CHAIN_WAIST = 0.35; // точка крепления цепи выше центра

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class Game {
  private renderer: THREE.WebGLRenderer;
  private camera: THREE.PerspectiveCamera;
  private input: Input;
  private sfx = new Sfx();
  private hud: Hud;
  private loop: GameLoop;

  private state: State = "title";
  private overlayPaused = false;

  private net: NetClient | null = null;
  private transports: NetClient[] = [];
  private role: Role = "host";
  private myIdx = 0;
  private begun = false;
  private guestBegun = false;
  private guestLinked = false;
  private lastGuestMsgAt = 0;
  private dropAnnounced = false;
  private code = "";
  private guestCmd: InputCmd = { ...EMPTY_CMD };

  private layout: TowerLayout | null = null;
  private world: World | null = null;
  private chars: Humanoid[] = [];
  private sim: Sim | null = null;

  private camYaw = 0;
  private camPitch = 0.25;
  private t = 0;
  private frame = 0;
  private snaps: Snap[] = [];
  private snapMeta: { lava: number; falls: number; time: number } = {
    lava: GAME_CONFIG.LAVA_START, falls: 0, time: 0,
  };
  private charPrev = [
    { x: 0, y: 0, z: 0, grounded: false, vy: 0, phase: 0 },
    { x: 0, y: 0, z: 0, grounded: false, vy: 0, phase: 0 },
  ];
  private chainTautPrev = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 220);
    this.input = new Input(canvas);
    const overlay = document.getElementById("ui-overlay") ?? canvas.parentElement ?? document.body;
    this.hud = new Hud(overlay, {
      onCreate: () => { this.sfx.click(); this.startOnline("host", genCode()); },
      onJoin: (code) => {
        if (!/^[A-Z0-9]{4}$/i.test(code)) { this.hud.setTitleError("Код — 4 символа"); return; }
        this.sfx.click();
        this.startOnline("guest", code.toUpperCase());
      },
      onLocal: () => { this.sfx.click(); this.startLocal(); },
      onCopy: (code) => this.copyInvite(code),
      onResume: () => this.setOverlayPause(false),
      onRestart: () => this.restart(),
      onMenu: () => { this.sfx.click(); this.toMenu(); },
    });

    // фон титульника: живая башня за меню
    void this.buildWorld(genCode(), false).then(() => {
      if (this.state === "title") this.hud.show("title");
    });

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: (alpha) => this.render(alpha),
    });
    this.loop.start();

    window.addEventListener("resize", this.onResize);
    canvas.addEventListener("pointerdown", this.onCanvasClick);

    window.__gameProbe = () => {
      const p = this.charPos(this.myIdx);
      return { x: p.x, y: p.y, z: p.z };
    };
    (window as unknown as Record<string, unknown>).__debugGame = () => ({
      state: this.state, role: this.role, frame: this.frame,
      guestCmd: { ...this.guestCmd }, sim: !!this.sim, snaps: this.snaps.length,
      code: this.code,
    });
    // тестовые хуки: форс-смерть от лавы и форс-телепорт на вершину
    (window as unknown as Record<string, unknown>).__debugApi = {
      kill: () => { if (this.sim) this.sim.lavaY = this.sim.bodies[0].translation().y + 5; },
      winNow: () => {
        if (!this.sim) return;
        this.sim.bodies[0].setTranslation({ x: 0, y: 112, z: -1 }, true);
        this.sim.bodies[1].setTranslation({ x: 0, y: 112, z: 1 }, true);
      },
    };

    // ссылка-приглашение: ?room=CODE → сразу подключаемся как гость
    const room = new URLSearchParams(location.search).get("room");
    if (room && /^[A-Za-z0-9]{4}$/.test(room)) {
      const inp = document.querySelector<HTMLInputElement>('#hud-root input[data-e="code"]');
      if (inp) inp.value = room.toUpperCase();
      this.startOnline("guest", room.toUpperCase());
    }
  }

  // -------------------------------------------------------------------------
  // Жизненный цикл мира
  // -------------------------------------------------------------------------

  private async buildWorld(code: string, playable: boolean): Promise<void> {
    this.clearWorld();
    this.code = code;
    this.layout = generateTower(seedFromCode(code));
    this.world = new World(this.layout);
    const c1 = buildHumanoid(GAME_CONFIG.COLORS.p1);
    const c2 = buildHumanoid(GAME_CONFIG.COLORS.p2);
    this.chars = [c1, c2];
    this.world.scene.add(c1.group, c2.group);
    this.hud.setLobby(code);
    if (playable) {
      this.sim = await Sim.create(this.layout);
      this.sim.onEvent = (e) => this.onSimEvent(e);
      for (let i = 0; i < 2; i++) {
        const s = this.sim.charState(i);
        this.charPrev[i].y = s.y;
        this.charPrev[i].grounded = true;
      }
    }
  }

  private clearWorld(): void {
    this.sim?.dispose();
    this.sim = null;
    for (const c of this.chars) {
      this.world?.scene.remove(c.group);
      c.dispose();
    }
    this.chars = [];
    this.world?.dispose();
    this.world = null;
    this.snaps = [];
  }

  // -------------------------------------------------------------------------
  // Сеть
  // -------------------------------------------------------------------------

  /**
   * Двойной транспорт: PeerNet (онлайн P2P) + LocalNet (BroadcastChannel между вкладками).
   * Кто первым соединился — тот и есть канал; снапшоты/ввод шлём через оба (второй — в пустоту).
   */
  private startOnline(want: Role, code: string): void {
    this.teardownNet();
    this.guestCmd = { ...EMPTY_CMD };
    this.role = want;
    this.myIdx = want === "host" ? 0 : 1;
    this.begun = false;
    this.guestBegun = false;
    this.guestLinked = false;
    this.state = want === "host" ? "playing" : "joining";
    this.hud.setTitleError("");
    const h = this.netHandlers();
    this.net = new PeerNet(code, want, h);
    this.transports.push(this.net, new LocalNet(code, want, h));
    if (want === "host") {
      void this.buildWorld(code, true).then(() => {
        this.state = "playing";
        this.hud.show("lobby");
        this.hud.setLobbyStatus("Ждём второго игрока… можешь разминаться, игра уже идёт");
      });
    } else {
      this.hud.show("joining");
      this.hud.setJoinText("Подключаемся к хосту…");
    }
  }

  private startLocal(): void {
    this.startOnline("host", genCode());
  }

  private broadcast(msg: unknown): void {
    for (const t of this.transports) t.send(msg);
  }

  private netHandlers() {
    return {
      onOpen: (role: Role) => {
        if (role === "guest" && !this.guestBegun) this.hud.setJoinText("Соединились. Ждём старт…");
        void role;
      },
      onPeerConnect: () => {
        if (this.guestLinked) return;
        this.guestLinked = true;
        this.sfx.join();
        this.hud.setLobbyStatus("Напарник в игре! Цепь натянута.");
        if (this.state === "playing") this.hud.show("hud");
        this.broadcast({ t: "start", code: this.code });
        if (this.sim) this.broadcast(this.sim.snapshot());
      },
      onMessage: (m: Record<string, unknown>) => {
        const msg = m as { t?: string } & Record<string, unknown>;
        if (msg.t === "in" && this.role === "host") {
          this.lastGuestMsgAt = performance.now();
          this.guestCmd = {
            wx: Number(msg.wx) || 0, wz: Number(msg.wz) || 0,
            jump: !!msg.jmp, pull: !!msg.pull,
          };
        } else if (msg.t === "hb" && this.role === "host") {
          this.lastGuestMsgAt = performance.now();
        } else if (msg.t === "start" && this.role === "guest" && !this.guestBegun) {
          this.guestBegun = true;
          void this.beginGuest(String(msg.code ?? "KIMI"));
        } else if (msg.t === "snap" && this.role === "guest") {
          this.pushSnap(m as unknown as Snap & { t: string });
        } else if (msg.t === "ev") {
          this.onRemoteEvent(String(msg.k));
        } else if (msg.t === "restart" && this.role === "guest") {
          void this.buildWorld(String(msg.code), false).then(() => {
            this.state = "playing";
            this.hud.show("hud");
          });
        }
      },
      onClose: () => this.announceDrop(),
      onError: (msg: string) => {
        // игра уже идёт через второй транспорт — одиночный сбой PeerNet не должен всё ронять
        if (this.state === "playing" || this.state === "win" || this.guestBegun || this.guestLinked) return;
        this.state = "error";
        this.hud.showError(msg);
      },
    };
  }

  private announceDrop(): void {
    if (this.state !== "playing" || !this.guestLinked || this.dropAnnounced) return;
    this.dropAnnounced = true;
    this.state = "error";
    this.hud.showError("Напарник отключился. Цепь оборвалась…");
  }

  private async beginGuest(code: string): Promise<void> {
    await this.buildWorld(code, false);
    this.state = "playing";
    this.hud.show("hud");
    this.hud.flash("СОЕДИНЕНО — ползём наверх!", "good");
  }

  private pushSnap(m: Snap & { t: string }): void {
    this.snaps.push({ rt: performance.now(), p: m.p, lava: m.lava, falls: m.falls, time: m.time, mv: m.mv });
    if (this.snaps.length > 40) this.snaps.shift();
  }

  private teardownNet(): void {
    for (const t of this.transports) t.close();
    this.transports = [];
    this.net = null;
  }

  private copyInvite(code: string): void {
    if (!code) return;
    const url = `${location.origin}${location.pathname}?room=${encodeURIComponent(code)}`;
    const done = () => this.hud.flash("ССЫЛКА СКОПИРОВАНА", "good");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => fallback());
    } else fallback();
    function fallback(): void {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); } catch { /* мимо */ }
      ta.remove();
    }
  }

  private restart(): void {
    this.sfx.click();
    const newCode = genCode();
    this.guestCmd = { ...EMPTY_CMD };
    // грейс-период heartbeat: гость в экране победы молчал, дадим ему 3 с на переподключение
    this.lastGuestMsgAt = performance.now();
    this.dropAnnounced = false;
    this.broadcast({ t: "restart", code: newCode });
    void this.buildWorld(newCode, true).then(() => {
      this.state = "playing";
      this.hud.show(this.guestLinked ? "hud" : "lobby");
    });
  }

  private toMenu(): void {
    this.teardownNet();
    this.guestLinked = false;
    this.overlayPaused = false;
    this.state = "title";
    this.setOverlayPause(false);
    void this.buildWorld(genCode(), false).then(() => this.hud.show("title"));
  }

  // -------------------------------------------------------------------------
  // События из симуляции
  // -------------------------------------------------------------------------

  private onSimEvent(e: "checkpoint" | "death" | "win"): void {
    if (e === "checkpoint") {
      this.sfx.checkpoint();
      this.hud.flash("ЧЕКПОИНТ", "good");
    } else if (e === "death") {
      this.sfx.death();
      this.hud.flash("В ЛАВУ! РЕСПАУН НА ЧЕКПОИНТЕ", "bad");
    } else {
      this.sfx.win();
      this.state = "win";
      const time = this.sim?.time ?? 0;
      const falls = this.sim?.falls ?? 0;
      const m = Math.floor(time / 60);
      const s = Math.floor(time % 60);
      this.hud.showWin(`Время: ${m}:${String(s).padStart(2, "0")} · Падений в лаву: ${falls}`, true);
    }
    this.broadcast({ t: "ev", k: e });
  }

  private onRemoteEvent(k: string): void {
    if (k === "checkpoint") this.sfx.checkpoint();
    else if (k === "death") { this.sfx.death(); this.hud.flash("В ЛАВУ! РЕСПАУН НА ЧЕКПОИНТЕ", "bad"); }
    else if (k === "win") {
      this.sfx.win();
      this.state = "win";
      this.hud.showWin("Хост добрался до вершины! Жди реванша — кнопка у него", false);
    }
  }

  // -------------------------------------------------------------------------
  // Ввод → мир
  // -------------------------------------------------------------------------

  private wishDir(): { wx: number; wz: number } {
    const mz = this.input.moveZ;
    const mx = this.input.moveX;
    const sin = Math.sin(this.camYaw), cos = Math.cos(this.camYaw);
    // forward = (-sin, -cos), right = (cos, -sin) — проверено под W/D из стартовой камеры
    let wx = -sin * mz + cos * mx;
    let wz = -cos * mz - sin * mx;
    const len = Math.hypot(wx, wz);
    if (len > 1) { wx /= len; wz /= len; }
    return { wx, wz };
  }

  private update(dt: number): void {
    this.t += dt;
    this.frame++;

    // камера
    const look = this.input.consumeLook();
    this.camYaw += look.yaw;
    this.camPitch = Math.min(1.1, Math.max(-0.55, this.camPitch + look.pitch));

    // глобальные клавиши
    if (this.input.consumeAction("KeyM")) this.hud.setMute(this.sfx.toggleMute());
    if (this.state === "playing") {
      const pauseKey = this.input.consumeAction("Escape") || this.input.consumeAction("KeyP");
      if (pauseKey) this.setOverlayPause(!this.overlayPaused);
    } else {
      this.input.consumeAction("Escape");
      this.input.consumeAction("KeyP");
    }
    // Space на титуле = локальный режим (контракт самопроверки)
    if (this.state === "title" && this.input.consumeAction("Space")) {
      this.input.consumeAction("Space");
      this.startLocal();
    }

    if (this.state !== "playing" || this.overlayPaused) return;

    // heartbeat: гость шлёт hb в игре и на экране победы; тишина 3 с = обрыв
    if (this.role === "guest" && this.transports.length > 0 && this.frame % 30 === 0 &&
        (this.state === "playing" || this.state === "win")) {
      this.broadcast({ t: "hb" });
    }
    if (this.role === "host" && this.guestLinked && this.sim && !this.dropAnnounced) {
      if (performance.now() - this.lastGuestMsgAt > 3000) this.announceDrop();
    }

    const pull = this.input.isDown("KeyE");

    if (this.role === "host" && this.sim) {
      const { wx, wz } = this.wishDir();
      const myCmd: InputCmd = { wx, wz, jump: this.input.consumeAction("Space"), pull };
      this.sim.step(dt, myCmd, this.guestCmd);
      this.guestCmd.jump = false;
      if (this.frame % 3 === 0) this.broadcast(this.sim.snapshot());
    } else if (this.role === "guest" && this.transports.length > 0) {
      const { wx, wz } = this.wishDir();
      if (this.frame % 2 === 0) {
        this.broadcast({ t: "in", wx, wz, jmp: this.input.consumeAction("Space"), pull });
      } else {
        this.input.consumeAction("Space");
      }
    }
  }

  private setOverlayPause(p: boolean): void {
    this.overlayPaused = p;
    if (this.state === "playing") this.hud.show(p ? "pause" : "hud");
    if (!p && document.pointerLockElement !== this.canvas) this.canvas.requestPointerLock?.();
  }

  private onCanvasClick = (): void => {
    if (this.state === "playing" && !this.overlayPaused && document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }
  };

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  };

  // -------------------------------------------------------------------------
  // Позиции персонажей (у хоста — из физики, у гостя — интерполяция)
  // -------------------------------------------------------------------------

  private charPos(i: number): THREE.Vector3 {
    if (this.role === "host" && this.sim) {
      const s = this.sim.charState(i);
      return new THREE.Vector3(s.x, s.y, s.z);
    }
    const s = this.sampledState();
    if (s) return new THREE.Vector3(s.p[i][0], s.p[i][1], s.p[i][2]);
    const sp = this.layout?.spawn[i];
    return new THREE.Vector3(sp?.x ?? 0, sp?.y ?? 0, sp?.z ?? 0);
  }

  private sampledState(): Snap | null {
    if (this.snaps.length === 0) return null;
    const target = performance.now() - GAME_CONFIG.INTERP_DELAY_MS;
    for (let i = this.snaps.length - 1; i > 0; i--) {
      if (this.snaps[i - 1].rt <= target) {
        const a = this.snaps[i - 1], b = this.snaps[i];
        if (b.rt === a.rt) return a;
        const f = Math.min(1, (target - a.rt) / (b.rt - a.rt));
        const lerpP = (ia: number, ib: number): number[] => [
          a.p[ia][0] + (b.p[ib][0] - a.p[ia][0]) * f,
          a.p[ia][1] + (b.p[ib][1] - a.p[ia][1]) * f,
          a.p[ia][2] + (b.p[ib][2] - a.p[ia][2]) * f,
          lerpAngle(a.p[ia][3], b.p[ib][3], f),
          a.p[ia][4],
        ];
        const lerpM = (ia: number[], ib: number[]): number[] => [
          ia[0],
          ia[1] + (ib[1] - ia[1]) * f,
          ia[2] + (ib[2] - ia[2]) * f,
          ia[3] + (ib[3] - ia[3]) * f,
        ];
        return {
          rt: target,
          p: [lerpP(0, 0), lerpP(1, 1)],
          lava: a.lava + (b.lava - a.lava) * f,
          falls: b.falls,
          time: b.time,
          mv: a.mv.map((ma, idx) => lerpM(ma, b.mv[idx] ?? ma)),
        };
      }
    }
    return this.snaps[this.snaps.length - 1];
  }

  // -------------------------------------------------------------------------
  // Рендер
  // -------------------------------------------------------------------------

  private render(alpha: number): void {
    void alpha;
    if (!this.world) return;
    const dt = 1 / 60;

    let lavaY: number;
    let falls = 0;
    let timeSec = 0;

    if (this.role === "host" && this.sim) {
      lavaY = this.sim.lavaY;
      falls = this.sim.falls;
      timeSec = this.sim.time;
      for (let i = 0; i < 2; i++) {
        const s = this.sim.charState(i);
        this.placeChar(i, s.x, s.y, s.z, s.yaw, s.grounded, dt);
      }
    } else {
      const s = this.sampledState();
      if (s) {
        this.snapMeta = { lava: s.lava, falls: s.falls, time: s.time };
        for (const mv of s.mv) this.world.setMover(mv[0], mv[1], mv[2], mv[3]);
      }
      lavaY = this.snapMeta.lava;
      falls = this.snapMeta.falls;
      timeSec = this.snapMeta.time;
      for (let i = 0; i < 2; i++) {
        const p = this.charPos(i);
        const yaw = s?.p[i]?.[3] ?? 0;
        const grounded = (s?.p[i]?.[4] ?? 1) === 1;
        this.placeChar(i, p.x, p.y, p.z, yaw, grounded, dt);
      }
    }

    this.world.setLava(lavaY);

    // цепь
    const a = this.charPos(0).add(new THREE.Vector3(0, CHAIN_WAIST, 0));
    const b = this.charPos(1).add(new THREE.Vector3(0, CHAIN_WAIST, 0));
    const dist = a.distanceTo(b);
    const taut = dist >= GAME_CONFIG.ROPE_LENGTH * 0.985;
    this.world.updateChain(a, b, taut, this.t);
    if (taut && !this.chainTautPrev) this.sfx.taut();
    this.chainTautPrev = taut;

    // камера
    if (this.state === "title" || this.state === "joining" || this.state === "error") {
      const oy = 34 + Math.sin(this.t * 0.1) * 6;
      this.camera.position.set(Math.sin(this.t * 0.07) * 34, oy, Math.cos(this.t * 0.07) * 34);
      this.camera.lookAt(0, 45, 0);
    } else {
      const me = this.charPos(this.myIdx);
      const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
      const off = new THREE.Vector3(Math.sin(this.camYaw) * cp, 0.35 + sp, Math.cos(this.camYaw) * cp).multiplyScalar(7);
      const target = me.clone().add(new THREE.Vector3(0, 1.2, 0));
      this.camera.position.copy(target).add(off);
      if (this.camera.position.y < lavaY + 0.6) this.camera.position.y = lavaY + 0.6;
      this.camera.lookAt(target);
    }

    this.world.update(dt, this.t, this.camera.position.y);
    this.hud.updateHud(this.maxHeight(), falls, timeSec, this.t);

    this.renderer.render(this.world.scene, this.camera);
    window.__GAME_READY__ = true;
  }

  private maxHeight(): number {
    return Math.max(this.charPos(0).y, this.charPos(1).y) - FEET_OFFSET;
  }

  private placeChar(i: number, x: number, y: number, z: number, yaw: number, grounded: boolean, dt: number): void {
    const c = this.chars[i];
    if (!c) return;
    const prev = this.charPrev[i];
    const vy = dt > 0 ? (y - prev.y) / dt : 0;
    const speed = dt > 0 ? Math.hypot(x - prev.x, z - prev.z) / dt : 0;
    if (grounded && !prev.grounded && prev.vy < -4) this.sfx.land();
    prev.x = x; prev.y = y; prev.z = z;
    prev.grounded = grounded;
    prev.vy = vy;
    prev.phase += Math.max(speed, grounded ? Math.abs(vy) * 0.4 : 1.6) * dt * 2.4;

    c.group.position.set(x, y - FEET_OFFSET, z);
    c.group.rotation.y = yaw;
    const pulling = i === this.myIdx && this.state === "playing" && this.input.isDown("KeyE");
    c.update(dt, { speed, grounded, vy, pulling, phase: prev.phase });
  }

  dispose(): void {
    this.loop.stop();
    this.teardownNet();
    window.removeEventListener("resize", this.onResize);
    this.canvas.removeEventListener("pointerdown", this.onCanvasClick);
    this.hud.destroy();
    this.clearWorld();
    this.input.dispose();
    this.renderer.dispose();
    delete window.__gameProbe;
    window.__GAME_READY__ = false;
  }
}
