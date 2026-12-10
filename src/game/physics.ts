/**
 * physics.ts — авторитетная физика на хосте (Rapier).
 * Капсульные персонажи, верёвочный джойнт-цепь, кинематические платформы, лава.
 * Гость не запускает этот модуль вообще — он рендерит снапшоты.
 * Соло-тренировка: партнёр-болванка на привязи, флаги flyMode/lavaPaused для тест-режима.
 */

import * as RAPIER from "@dimforge/rapier3d-compat";
import { GAME_CONFIG } from "./config";
import { TowerLayout, Platform } from "./tower";

export interface InputCmd {
  wx: number; // желаемое направление в мировых осях (нормализовано)
  wz: number;
  jump: boolean; // фронт нажатия
  pull: boolean; // E зажата — подтягивать напарника
  up?: boolean;   // тест-режим: полёт вверх
  down?: boolean; // тест-режим: полёт вниз
}

export const EMPTY_CMD: InputCmd = { wx: 0, wz: 0, jump: false, pull: false };

export interface CharSnapshot {
  x: number; y: number; z: number; yaw: number; grounded: boolean;
}

export type SimEvent = "checkpoint" | "death" | "win";

let rapierReady: Promise<void> | null = null;
export function ensureRapier(): Promise<void> {
  if (!rapierReady) rapierReady = RAPIER.init();
  return rapierReady;
}

export class Sim {
  world: RAPIER.World;
  bodies: RAPIER.RigidBody[] = [];
  private charColliders: RAPIER.Collider[] = [];
  private movers: { body: RAPIER.RigidBody; platform: Platform }[] = [];
  private cpColliderToIdx = new Map<number, number>(); // collider.handle -> checkpoint порядковый индекс
  lavaY: number = GAME_CONFIG.LAVA_START;
  cpIdx = 0;
  falls = 0;
  time = 0;
  over = false;
  private wasGrounded = [false, false];
  private lastLavaSound = 0;

  onEvent: (e: SimEvent) => void = () => {};

  // соло-тренировка: напарник — болванка на спине, победа/смерть считаются по игроку 0
  readonly solo: boolean;
  flyMode = false;    // F — без гравитации, Space вверх / C вниз
  lavaPaused = false; // L — лава стоит
  private gravityOff = false;

  private constructor(private layout: TowerLayout, opts?: { solo?: boolean }) {
    this.solo = !!opts?.solo;
    this.world = new RAPIER.World({ x: 0, y: GAME_CONFIG.GRAVITY, z: 0 });
    this.world.timestep = 1 / 60;

    for (const p of layout.platforms) {
      if (p.move) {
        const body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, p.y, p.z),
        );
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz), body);
        this.movers.push({ body, platform: p });
      } else {
        const body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(p.x, p.y, p.z),
        );
        const col = this.world.createCollider(RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz), body);
        if (p.checkpoint) {
          const cpOrder = layout.checkpoints.indexOf(p.index);
          if (cpOrder >= 0) this.cpColliderToIdx.set(col.handle, cpOrder);
        }
      }
    }

    for (let i = 0; i < 2; i++) {
      const s = layout.spawn[i];
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(s.x, s.y, s.z)
          .lockRotations()
          .setLinearDamping(0.02),
      );
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.capsule(GAME_CONFIG.CHAR_HALF_HEIGHT, GAME_CONFIG.CHAR_RADIUS)
          .setFriction(0.15),
        body,
      );
      this.bodies.push(body);
      this.charColliders.push(col);
    }

    // цепь: верёвочный джойнт с максимальной длиной (в соло не нужен — болванка на привязи)
    if (!this.solo) {
      const rope = RAPIER.JointData.rope(GAME_CONFIG.ROPE_LENGTH, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
      this.world.createImpulseJoint(rope, this.bodies[0], this.bodies[1], true);
    }
  }

  static async create(layout: TowerLayout, opts?: { solo?: boolean }): Promise<Sim> {
    await ensureRapier();
    return new Sim(layout, opts);
  }

  private moverTarget(p: Platform, t: number): { x: number; y: number; z: number } {
    const m = p.move!;
    const off = Math.sin(t * m.speed + m.phase) * m.amp;
    return { x: p.x + (m.axis === "x" ? off : 0), y: p.y, z: p.z + (m.axis === "z" ? off : 0) };
  }

  private isGrounded(body: RAPIER.RigidBody): { grounded: boolean; hit: RAPIER.Collider | null } {
    const pos = body.translation();
    const ray = new RAPIER.Ray(
      { x: pos.x, y: pos.y, z: pos.z },
      { x: 0, y: -1, z: 0 },
    );
    const maxToi = GAME_CONFIG.CHAR_HALF_HEIGHT + GAME_CONFIG.CHAR_RADIUS + 0.18;
    const hit = this.world.castRay(ray, maxToi, true, undefined, undefined, undefined, body);
    return { grounded: hit !== null, hit: hit ? hit.collider : null };
  }

  step(dt: number, in1: InputCmd, in2: InputCmd): void {
    if (this.over) return;
    this.time += dt;

    // кинематические платформы
    const deltas: { body: RAPIER.RigidBody; dx: number; dy: number; dz: number }[] = [];
    for (const m of this.movers) {
      const target = this.moverTarget(m.platform, this.time);
      const cur = m.body.translation();
      deltas.push({ body: m.body, dx: target.x - cur.x, dy: 0, dz: target.z - cur.z });
      m.body.setNextKinematicTranslation(target);
    }

    // болванка-партнёр в соло: висит на привязи за спиной игрока, физики не мешает
    if (this.solo) {
      const p0 = this.bodies[0].translation();
      this.bodies[1].setTranslation({ x: p0.x, y: p0.y + 0.1, z: p0.z + 1.5 }, true);
      this.bodies[1].setLinvel({ x: 0, y: 0, z: 0 }, true);
    }

    // персонажи
    const inputs = [in1, in2];
    for (let i = 0; i < 2; i++) {
      const body = this.bodies[i];
      if (this.flyMode && i === 0) {
        if (!this.gravityOff) { body.setGravityScale(0, true); this.gravityOff = true; }
        body.setLinvel({
          x: inputs[i].wx * GAME_CONFIG.SPEED,
          y: inputs[i].up ? GAME_CONFIG.SPEED : inputs[i].down ? -GAME_CONFIG.SPEED : 0,
          z: inputs[i].wz * GAME_CONFIG.SPEED,
        }, true);
        continue;
      }
      if (this.gravityOff && i === 0) { body.setGravityScale(1, true); this.gravityOff = false; }
      const v = body.linvel();
      body.setLinvel({ x: inputs[i].wx * GAME_CONFIG.SPEED, y: v.y, z: inputs[i].wz * GAME_CONFIG.SPEED }, true);
    }

    // перенос стоящих на движущейся платформе (пока шаг не сделан)
    for (let i = 0; i < 2; i++) {
      const { grounded, hit } = this.isGrounded(this.bodies[i]);
      if (!grounded || !hit) continue;
      for (const dd of deltas) {
        if (dd.body === hit.parent()) {
          const p = this.bodies[i].translation();
          this.bodies[i].setTranslation({ x: p.x + dd.dx, y: p.y + dd.dy, z: p.z + dd.dz }, true);
        }
      }
    }

    this.world.step();

    // приземление / прыжок
    for (let i = 0; i < 2; i++) {
      const { grounded } = this.isGrounded(this.bodies[i]);
      if (inputs[i].jump && grounded) {
        const v = this.bodies[i].linvel();
        this.bodies[i].setLinvel({ x: v.x, y: GAME_CONFIG.JUMP_VEL, z: v.z }, true);
      }
      this.wasGrounded[i] = grounded;
    }

    // E — подтяжка напарника на цепи (в соло некого тянуть)
    const p0 = this.bodies[0].translation();
    const p1 = this.bodies[1].translation();
    const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y, p0.z - p1.z);
    for (let i = 0; this.solo ? false : i < 2; i++) {
      if (!inputs[i].pull) continue;
      const me = this.bodies[i];
      const other = this.bodies[1 - i];
      const { grounded: meG } = this.isGrounded(me);
      const { grounded: otherG } = this.isGrounded(other);
      const mp = me.translation();
      const op = other.translation();
      const d = Math.hypot(mp.x - op.x, mp.y - op.y, mp.z - op.z);
      if (meG && !otherG && d > GAME_CONFIG.PULL_MIN_DIST) {
        const dir = { x: (mp.x - op.x) / d, y: (mp.y - op.y) / d + 0.55, z: (mp.z - op.z) / d };
        const m = other.mass();
        other.applyImpulse(
          { x: dir.x * m * GAME_CONFIG.PULL_IMPULSE * dt, y: dir.y * m * GAME_CONFIG.PULL_IMPULSE * dt, z: dir.z * m * GAME_CONFIG.PULL_IMPULSE * dt },
          true,
        );
      }
    }

    // чекпоинты: стоим на флаговой платформе (в соло считается только игрок)
    const who: number[] = this.solo ? [0] : [0, 1];
    for (const i of who) {
      const { grounded, hit } = this.isGrounded(this.bodies[i]);
      if (!grounded || !hit) continue;
      const order = this.cpColliderToIdx.get(hit.handle);
      if (order !== undefined && order > this.cpIdx) {
        this.cpIdx = order;
        this.onEvent("checkpoint");
      }
    }

    // лава ползёт вверх (L — стоит)
    if (!this.lavaPaused) this.lavaY += GAME_CONFIG.LAVA_SPEED * dt;

    // смерть от лавы — оба на чекпоинт (как в Chained Together: штраф всем).
    // В соло болванка не считается; в полёте лава не жжёт.
    const p0dead = p0.y - GAME_CONFIG.CHAR_HALF_HEIGHT - GAME_CONFIG.CHAR_RADIUS < this.lavaY;
    const p1dead = p1.y - GAME_CONFIG.CHAR_HALF_HEIGHT - GAME_CONFIG.CHAR_RADIUS < this.lavaY;
    const dead = this.solo ? p0dead && !this.flyMode : p0dead || p1dead;
    if (dead) this.respawn();

    // победа: оба на вершине (в соло — только игрок)
    const onTop = (p: { x: number; y: number; z: number }) =>
      p.y > this.layout.topY + 0.6 && Math.abs(p.x) < 7 && Math.abs(p.z) < 7;
    if (this.solo ? onTop(p0) : onTop(p0) && onTop(p1)) {
      this.over = true;
      this.onEvent("win");
    }
  }

  /** Телепорт к чекпоинту по порядковому номеру (тест-режим, без штрафа). */
  teleportToCheckpoint(order: number): void {
    const maxOrder = this.layout.checkpoints.length - 1;
    const o = Math.max(0, Math.min(maxOrder, order));
    const cp = this.layout.platforms[this.layout.checkpoints[o]];
    this.cpIdx = Math.max(this.cpIdx, o);
    for (let i = 0; i < 2; i++) {
      this.bodies[i].setTranslation(
        { x: cp.x + (i === 0 ? -1.2 : 1.2), y: cp.y + cp.hy + 1.2, z: cp.z },
        true,
      );
      this.bodies[i].setLinvel({ x: 0, y: 0, z: 0 }, true);
    }
    this.lavaY = Math.min(this.lavaY, cp.y - GAME_CONFIG.LAVA_RESET_GAP);
  }

  /** Вернуться на текущий чекпоинт без начисления падения. */
  respawnQuiet(): void {
    this.teleportToCheckpoint(this.cpIdx);
  }

  private respawn(): void {
    const cpPlatform = this.layout.platforms[this.layout.checkpoints[this.cpIdx]];
    for (let i = 0; i < 2; i++) {
      this.bodies[i].setTranslation(
        { x: cpPlatform.x + (i === 0 ? -1.2 : 1.2), y: cpPlatform.y + cpPlatform.hy + 1.2, z: cpPlatform.z },
        true,
      );
      this.bodies[i].setLinvel({ x: 0, y: 0, z: 0 }, true);
    }
    this.lavaY = Math.min(this.lavaY, cpPlatform.y - GAME_CONFIG.LAVA_RESET_GAP);
    this.falls++;
    this.onEvent("death");
  }

  charState(i: number): CharSnapshot {
    const p = this.bodies[i].translation();
    const v = this.bodies[i].linvel();
    const speed = Math.hypot(v.x, v.z);
    // куда движемся — туда и смотрим
    let yaw = 0;
    if (speed > 0.4) yaw = Math.atan2(v.x, v.z);
    else {
      const prev = this.lastYaw[i];
      yaw = prev;
    }
    this.lastYaw[i] = yaw;
    return { x: p.x, y: p.y, z: p.z, yaw, grounded: this.wasGrounded[i] };
  }
  private lastYaw = [0, Math.PI];

  moverPositions(): number[][] {
    return this.movers.map((m, i) => {
      const p = m.body.translation();
      return [i, p.x, p.y, p.z];
    });
  }

  snapshot(): Record<string, unknown> {
    const c0 = this.charState(0);
    const c1 = this.charState(1);
    return {
      t: "snap",
      time: Math.round(this.time * 100) / 100,
      lava: Math.round(this.lavaY * 100) / 100,
      cp: this.cpIdx,
      falls: this.falls,
      p: [
        [c0.x, c0.y, c0.z, c0.yaw, c0.grounded ? 1 : 0],
        [c1.x, c1.y, c1.z, c1.yaw, c1.grounded ? 1 : 0],
      ],
      mv: this.moverPositions(),
    };
  }

  dispose(): void {
    this.world.free();
  }
}
