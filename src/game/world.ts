/**
 * world.ts — визуальный мир: освещение, неровные каменные платформы с текстурами,
 * шейдерная лава, звёзды, светящиеся кристаллы, цепь, флаги.
 * Чистая визуализация: данные приходят из симуляции (хост) или снапшотов (гость).
 */

import * as THREE from "three";
import { TowerLayout, Platform } from "./tower";
import { getRockTexture, makeLavaMaterial, makeRockGeometry } from "./textures";

export class World {
  scene: THREE.Scene;
  private lavaMesh: THREE.Mesh;
  private lavaMat: THREE.ShaderMaterial;
  private lavaGlow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private embers: THREE.Points;
  private emberSpeeds: Float32Array;
  private chain: THREE.InstancedMesh;
  private chainDummy = new THREE.Object3D();
  private moverMeshes: THREE.Mesh[] = [];
  private moverBase: Platform[] = [];
  private checkpointRings: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>[] = [];
  private cpLights: THREE.PointLight[] = [];
  private disposables: (() => void)[] = [];
  private topBeacon: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  private sun!: THREE.DirectionalLight;
  private lavaLight!: THREE.PointLight;

  constructor(layout: TowerLayout) {
    const track = <T extends { dispose(): void }>(d: T): T => { this.disposables.push(() => d.dispose()); return d; };

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0510);
    this.scene.fog = new THREE.Fog(0x160a12, 28, 95);

    // освещение: тёплый «адский» свет сверху + фиолетовая подсветка снизу от лавы
    const hemi = new THREE.HemisphereLight(0xffd2a8, 0x6a2838, 1.55);
    this.scene.add(hemi);
    const amb = new THREE.AmbientLight(0x6a5a6a, 0.65);
    this.scene.add(amb);
    const sun = new THREE.DirectionalLight(0xffd9a8, 2.1);
    sun.position.set(18, 40, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -30; sun.shadow.camera.right = 30;
    sun.shadow.camera.top = 30; sun.shadow.camera.bottom = -30;
    sun.shadow.camera.far = 130;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;

    // звёзды — мёртвые души, улетевшие наверх раньше
    {
      const N = 550;
      const pos = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 120 + Math.random() * 60;
        pos[i * 3] = Math.cos(a) * r;
        pos[i * 3 + 1] = Math.random() * 190 - 30;
        pos[i * 3 + 2] = Math.sin(a) * r;
      }
      const g = track(new THREE.BufferGeometry());
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const m = track(new THREE.PointsMaterial({
        color: 0xcfd8ff, size: 0.5, transparent: true, opacity: 0.75,
        sizeAttenuation: true, fog: false,
      }));
      const stars = new THREE.Points(g, m);
      this.scene.add(stars);
    }

    // статичные платформы — неровные каменные глыбы, один InstancedMesh
    const rockG = track(makeRockGeometry(77));
    const rockTex = track(getRockTexture());
    const rockMat = track(new THREE.MeshStandardMaterial({
      map: rockTex, roughness: 0.92, flatShading: true, color: 0xffffff,
    }));
    const statics = layout.platforms.filter((p) => !p.move);
    const inst = new THREE.InstancedMesh(rockG, rockMat, statics.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    statics.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(p.hx * 2.06, p.hy * 2.3, p.hz * 2.06);
      dummy.rotation.set(0, Math.sin(p.index * 7.13) * 0.35, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      // лёгкий тональный разброс: серо-фиолетовые камни
      const l = 0.95 + (p.index % 5) * 0.07;
      col.setRGB(l, l * 0.96, l * 1.08);
      inst.setColorAt(i, col);
    });
    this.scene.add(inst);

    // кристаллы на платформах — светящиеся обломки ада
    {
      const crystalG = track(new THREE.OctahedronGeometry(1, 0));
      const mkCrystals = (color: number, emissive: number, list: number[]) => {
        const m = track(new THREE.MeshStandardMaterial({
          color, emissive, emissiveIntensity: 1.6, roughness: 0.25, flatShading: true,
        }));
        const mesh = new THREE.InstancedMesh(crystalG, m, list.length);
        list.forEach((pIdx, i) => {
          const p = layout.platforms[pIdx];
          const a = p.index * 2.399963; // золотой угол — равномерный разброс
          const r = Math.min(p.hx, p.hz) * 0.7;
          dummy.position.set(
            p.x + Math.cos(a) * r,
            p.y + p.hy + 0.12,
            p.z + Math.sin(a) * r,
          );
          const s = 0.14 + ((p.index * 37) % 10) / 10 * 0.16;
          dummy.scale.set(s, s * (1.6 + ((p.index * 13) % 5) / 5), s);
          dummy.rotation.set(0.3, a, 0.15);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        });
        this.scene.add(mesh);
      };
      const even: number[] = [], odd: number[] = [];
      statics.forEach((p) => {
        if (p.index === 0 || p.checkpoint) return;
        (p.index % 2 === 0 ? even : odd).push(p.index);
      });
      mkCrystals(0xff8a2a, 0xff5a10, even);
      mkCrystals(0xb06aff, 0x7a2aff, odd);
    }

    // движущиеся платформы — глыбы с фиолетовым свечением (видно издалека: «эта шевелится»)
    const moverMat = track(new THREE.MeshStandardMaterial({
      map: rockTex, color: 0xb98ad4, roughness: 0.7,
      emissive: 0x3a1050, emissiveIntensity: 0.55, flatShading: true,
    }));
    for (const p of layout.platforms) {
      if (!p.move) continue;
      const m = new THREE.Mesh(rockG, moverMat);
      m.scale.set(p.hx * 2.06, p.hy * 2.3, p.hz * 2.06);
      m.position.set(p.x, p.y, p.z);
      m.castShadow = true; m.receiveShadow = true;
      this.scene.add(m);
      this.moverMeshes.push(m);
      this.moverBase.push(p);
    }

    // чекпоинты: светящееся кольцо + флаг
    const ringG = track(new THREE.TorusGeometry(1.6, 0.09, 8, 28));
    for (const idx of layout.checkpoints) {
      const p = layout.platforms[idx];
      const ringMat = track(new THREE.MeshStandardMaterial({
        color: 0x53ff9e, emissive: 0x2aff7a, emissiveIntensity: 2.4,
      }));
      const ring = new THREE.Mesh(ringG, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(p.x, p.y + p.hy + 0.06, p.z);
      this.scene.add(ring);
      this.checkpointRings.push(ring);
      if (this.cpLights.length < 4) {
        const pl = new THREE.PointLight(0x3aff88, 6, 12);
        pl.position.set(p.x, p.y + 2, p.z);
        this.scene.add(pl);
        this.cpLights.push(pl);
      }
    }

    // вершина: маяк света
    const beaconG = track(new THREE.CylinderGeometry(0.6, 0.9, 14, 10, 1, true));
    const beaconM = track(new THREE.MeshBasicMaterial({
      color: 0xffe9a8, transparent: true, opacity: 0.16,
      side: THREE.DoubleSide, depthWrite: false,
    }));
    this.topBeacon = new THREE.Mesh(beaconG, beaconM);
    this.topBeacon.position.set(layout.topPlatform.x, layout.topY + 7.5, layout.topPlatform.z);
    this.scene.add(this.topBeacon);
    const topLight = new THREE.PointLight(0xffd977, 30, 40);
    topLight.position.set(layout.topPlatform.x, layout.topY + 4, layout.topPlatform.z);
    this.scene.add(topLight);

    // лава: анимированный шейдер + слой свечения над ней
    this.lavaMat = makeLavaMaterial();
    this.disposables.push(() => this.lavaMat.dispose());
    const lavaG = track(new THREE.PlaneGeometry(300, 300, 1, 1));
    this.lavaMesh = new THREE.Mesh(lavaG, this.lavaMat);
    this.lavaMesh.rotation.x = -Math.PI / 2;
    this.scene.add(this.lavaMesh);
    const glowG = track(new THREE.PlaneGeometry(300, 300, 1, 1));
    const glowM = track(new THREE.MeshBasicMaterial({
      color: 0xffc23a, transparent: true, opacity: 0.28, depthWrite: false,
    }));
    this.lavaGlow = new THREE.Mesh(glowG, glowM);
    this.lavaGlow.rotation.x = -Math.PI / 2;
    this.scene.add(this.lavaGlow);
    this.lavaLight = new THREE.PointLight(0xff6a22, 26, 60);
    this.scene.add(this.lavaLight);

    // искры-угли
    const N = 350;
    const pos = new Float32Array(N * 3);
    this.emberSpeeds = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 6 + Math.random() * 26;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.random() * 130 - 5;
      pos[i * 3 + 2] = Math.sin(a) * r;
      this.emberSpeeds[i] = 0.6 + Math.random() * 1.8;
    }
    const emberG = track(new THREE.BufferGeometry());
    emberG.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const emberM = track(new THREE.PointsMaterial({
      color: 0xffa040, size: 0.14, transparent: true, opacity: 0.85, sizeAttenuation: true,
    }));
    this.embers = new THREE.Points(emberG, emberM);
    this.scene.add(this.embers);

    // цепь: инстансированные звенья
    const linkG = track(new THREE.TorusGeometry(0.11, 0.035, 6, 10));
    const linkM = track(new THREE.MeshStandardMaterial({
      color: 0xb9bfcc, metalness: 0.9, roughness: 0.3,
    }));
    this.chain = new THREE.InstancedMesh(linkG, linkM, 26);
    this.chain.count = 0;
    this.scene.add(this.chain);
  }

  setLava(y: number): void {
    this.lavaMesh.position.y = y;
    this.lavaGlow.position.y = y + 0.15;
    this.lavaLight.position.y = y + 3;
  }

  setMover(i: number, x: number, y: number, z: number): void {
    const m = this.moverMeshes[i];
    if (m) m.position.set(x, y, z);
  }

  /** Цепь между двумя точками: при натяжении — прямая, при слабине — провисает. */
  updateChain(a: THREE.Vector3, b: THREE.Vector3, taut: boolean, t: number): void {
    const dist = a.distanceTo(b);
    const slack = taut ? 0 : Math.min(1.6, (6 - dist) * 0.35 + 0.2);
    const links = 26;
    let count = 0;
    const sway = Math.sin(t * 2.2) * slack * 0.3;
    for (let i = 0; i < links; i++) {
      const f = i / (links - 1);
      const x = a.x + (b.x - a.x) * f + Math.sin(f * Math.PI) * sway;
      const y = a.y + (b.y - a.y) * f - Math.sin(f * Math.PI) * slack;
      const z = a.z + (b.z - a.z) * f + Math.sin(f * Math.PI * 2) * sway * 0.4;
      const f2 = Math.min(1, f + 1 / (links - 1));
      const nx = a.x + (b.x - a.x) * f2 + Math.sin(f2 * Math.PI) * sway;
      const ny = a.y + (b.y - a.y) * f2 - Math.sin(f2 * Math.PI) * slack;
      const nz = a.z + (b.z - a.z) * f2 + Math.sin(f2 * Math.PI * 2) * sway * 0.4;
      this.chainDummy.position.set(x, y, z);
      this.chainDummy.lookAt(nx, ny, nz);
      this.chainDummy.rotateX(Math.PI / 2);
      this.chainDummy.rotateZ(i % 2 === 0 ? Math.PI / 2 : 0);
      this.chainDummy.updateMatrix();
      this.chain.setMatrixAt(count++, this.chainDummy.matrix);
    }
    this.chain.count = count;
    this.chain.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, t: number, camY: number): void {
    this.lavaMat.uniforms.uTime.value = t;

    const pos = this.embers.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < this.emberSpeeds.length; i++) {
      arr[i * 3 + 1] += this.emberSpeeds[i] * dt;
      arr[i * 3] += Math.sin(t * 0.7 + i) * dt * 0.3;
      if (arr[i * 3 + 1] > camY + 45) arr[i * 3 + 1] = camY - 40 - Math.random() * 15;
    }
    pos.needsUpdate = true;
    this.lavaGlow.material.opacity = 0.24 + Math.sin(t * 2.4) * 0.06;
    this.topBeacon.rotation.y = t * 0.4;
    this.topBeacon.material.opacity = 0.12 + Math.sin(t * 1.7) * 0.05;
    for (const r of this.checkpointRings) {
      r.rotation.z = t * 0.8;
      const s = 1 + Math.sin(t * 3) * 0.04;
      r.scale.set(s, s, 1);
    }
    this.sun.position.set(Math.sin(t * 0.05) * 20 + 10, camY + 35, 12);
    this.sun.target.position.set(0, camY, 0);
  }

  dispose(): void {
    this.disposables.forEach((d) => d());
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
      }
    });
  }
}
