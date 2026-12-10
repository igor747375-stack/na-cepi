/**
 * characters.ts — процедурные человечки: голова, тело, руки с локтями, ноги с коленями.
 * Конечности болтаются от скорости и состояния (бег / вис / падение / подтяжка) — угар из коробки.
 */

import * as THREE from "three";

export interface Humanoid {
  group: THREE.Group;
  update: (dt: number, s: CharAnimState) => void;
  dispose: () => void;
}

export interface CharAnimState {
  speed: number;      // горизонтальная скорость м/с
  grounded: boolean;
  vy: number;         // вертикальная скорость
  pulling: boolean;   // зажата E
  phase: number;      // накопленная фаза шага
}

function limb(
  mat: THREE.Material,
  r: number, len1: number, len2: number,
  handMat?: THREE.Material,
): { pivot: THREE.Group; seg2: THREE.Group; dispose: (() => void)[] } {
  const disposables: (() => void)[] = [];
  const track = <T extends { dispose(): void }>(d: T): T => { disposables.push(() => d.dispose()); return d; };

  const pivot = new THREE.Group();
  const g1 = track(new THREE.CapsuleGeometry(r, len1, 3, 8));
  const upper = new THREE.Mesh(g1, mat);
  upper.position.y = -len1 / 2;
  pivot.add(upper);

  const seg2 = new THREE.Group();
  seg2.position.y = -len1;
  const g2 = track(new THREE.CapsuleGeometry(r * 0.85, len2, 3, 8));
  const lower = new THREE.Mesh(g2, mat);
  lower.position.y = -len2 / 2;
  seg2.add(lower);
  pivot.add(seg2);

  if (handMat) {
    const hg = track(new THREE.SphereGeometry(r * 1.15, 8, 6));
    const hand = new THREE.Mesh(hg, handMat);
    hand.position.y = -len2;
    seg2.add(hand);
  }
  return { pivot, seg2, dispose: disposables.map((d) => d) };
}

export function buildHumanoid(color: number): Humanoid {
  const disposables: (() => void)[] = [];
  const track = <T extends { dispose(): void }>(d: T): T => { disposables.push(() => d.dispose()); return d; };

  const bodyMat = track(new THREE.MeshStandardMaterial({ color, roughness: 0.65, flatShading: true }));
  const darkMat = track(new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.62), roughness: 0.7, flatShading: true }));
  const skinMat = track(new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: 0.8, flatShading: true }));
  const eyeMat = track(new THREE.MeshStandardMaterial({ color: 0x1a1a22, roughness: 0.4 }));

  const group = new THREE.Group();

  // таз + торс
  const torsoG = track(new THREE.BoxGeometry(0.44, 0.52, 0.26));
  const torso = new THREE.Mesh(torsoG, bodyMat);
  torso.position.y = 1.06;
  group.add(torso);

  const pelvisG = track(new THREE.BoxGeometry(0.4, 0.18, 0.24));
  const pelvis = new THREE.Mesh(pelvisG, darkMat);
  pelvis.position.y = 0.76;
  group.add(pelvis);

  // голова + лицо
  const headG = track(new THREE.SphereGeometry(0.21, 12, 10));
  const head = new THREE.Mesh(headG, skinMat);
  head.position.y = 1.5;
  group.add(head);
  for (const sx of [-1, 1]) {
    const eg = track(new THREE.SphereGeometry(0.035, 6, 5));
    const eye = new THREE.Mesh(eg, eyeMat);
    eye.position.set(sx * 0.075, 1.53, 0.18);
    group.add(eye);
  }
  // кепка-шлем
  const capG = track(new THREE.SphereGeometry(0.225, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55));
  const cap = new THREE.Mesh(capG, darkMat);
  cap.position.y = 1.52;
  group.add(cap);

  // руки (плечо → локоть → кисть)
  const mkArm = (side: number) => {
    const { pivot, seg2, dispose } = limb(bodyMat, 0.075, 0.3, 0.28, skinMat);
    pivot.position.set(side * 0.29, 1.28, 0);
    group.add(pivot);
    disposables.push(...dispose);
    return { pivot, seg2 };
  };
  const armL = mkArm(-1);
  const armR = mkArm(1);

  // ноги (бедро → колено → стопа)
  const mkLeg = (side: number) => {
    const { pivot, seg2, dispose } = limb(darkMat, 0.085, 0.36, 0.36);
    pivot.position.set(side * 0.12, 0.74, 0);
    group.add(pivot);
    disposables.push(...dispose);
    const fg = track(new THREE.BoxGeometry(0.16, 0.09, 0.26));
    const foot = new THREE.Mesh(fg, darkMat);
    foot.position.set(0, -0.36, 0.06);
    seg2.add(foot);
    return { pivot, seg2 };
  };
  const legL = mkLeg(-1);
  const legR = mkLeg(1);

  const smooth = (cur: number, target: number, k: number, dt: number) =>
    cur + (target - cur) * Math.min(1, k * dt);

  let armLx = 0, armRx = 0, armLz = 0.12, armRz = -0.12, elbowL = -0.25, elbowR = -0.25;
  let legLx = 0, legRx = 0, kneeL = 0.05, kneeR = 0.05, lean = 0, headY = 0;

  const update = (dt: number, s: CharAnimState): void => {
    const runK = Math.min(1, s.speed / 5);
    const swing = Math.sin(s.phase) * (0.25 + 0.65 * runK);
    const breathe = Math.sin(s.phase * 0.35) * 0.02;

    let tArmLx: number, tArmRx: number, tElbow: number, tArmLz = 0.12, tArmRz = -0.12;
    let tLegLx: number, tLegRx: number, tKnee: number, tLean: number, tHeadY = 0;

    if (!s.grounded) {
      if (s.vy < -3) {
        // падаем: руки вверх, ноги врозь, паника
        tArmLx = tArmRx = -2.7;
        tElbow = -0.15;
        tArmLz = 0.55; tArmRz = -0.55;
        tLegLx = 0.45; tLegRx = -0.3; tKnee = 0.5; tLean = -0.15;
      } else {
        // взлёт: руки тянутся вверх
        tArmLx = tArmRx = -2.2;
        tElbow = -0.3;
        tLegLx = 0.35; tLegRx = -0.15; tKnee = 0.7; tLean = 0.1;
      }
    } else if (s.pulling) {
      // подтягиваем напарника: обе руки вперёд-вверх, упор
      tArmLx = tArmRx = -1.9;
      tElbow = -0.1;
      tLean = 0.25; tKnee = 0.35;
      tLegLx = -0.3; tLegRx = 0.15; tHeadY = -0.06;
    } else if (runK > 0.08) {
      // бег
      tArmLx = -swing * 0.9 - 0.15; tArmRx = swing * 0.9 - 0.15;
      tElbow = -0.5 - runK * 0.4;
      tLegLx = swing; tLegRx = -swing;
      tKnee = Math.max(0.05, -Math.sin(s.phase) * 0.9 * runK);
      tLean = 0.18 * runK;
    } else {
      // стоим
      tArmLx = -0.08 + breathe; tArmRx = -0.08 - breathe;
      tElbow = -0.25;
      tLegLx = 0; tLegRx = 0; tKnee = 0.05; tLean = 0;
    }

    armLx = smooth(armLx, tArmLx, 12, dt);
    armRx = smooth(armRx, tArmRx, 12, dt);
    armLz = smooth(armLz, tArmLz, 12, dt);
    armRz = smooth(armRz, tArmRz, 12, dt);
    elbowL = smooth(elbowL, tElbow, 12, dt);
    elbowR = smooth(elbowR, tElbow, 12, dt);
    legLx = smooth(legLx, tLegLx, 14, dt);
    legRx = smooth(legRx, tLegRx, 14, dt);
    kneeL = smooth(kneeL, tKnee, 14, dt);
    kneeR = smooth(kneeR, tKnee, 14, dt);
    lean = smooth(lean, tLean, 10, dt);
    headY = smooth(headY, tHeadY, 10, dt);

    armL.pivot.rotation.x = armLx; armL.pivot.rotation.z = armLz;
    armR.pivot.rotation.x = armRx; armR.pivot.rotation.z = armRz;
    armL.seg2.rotation.x = elbowL; armR.seg2.rotation.x = elbowR;
    legL.pivot.rotation.x = legLx; legR.pivot.rotation.x = legRx;
    legL.seg2.rotation.x = Math.max(0, kneeL); legR.seg2.rotation.x = Math.max(0, kneeR);
    torso.rotation.x = lean;
    head.position.y = 1.5 + headY;
    cap.position.y = 1.52 + headY;
  };

  return {
    group,
    update,
    dispose: () => disposables.forEach((d) => d()),
  };
}
