/**
 * textures.ts — процедурные текстуры на canvas: камень с трещинами, шероховатостью и крапинками.
 * Никаких внешних ассетов — всё генерируется на лету, но выглядит как текстура.
 */

import * as THREE from "three";

function hashNoise(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let rockCache: THREE.CanvasTexture | null = null;

/** Общая каменная текстура для всех статичных платформ (тонируется instance color). */
export function getRockTexture(): THREE.CanvasTexture {
  if (rockCache) return rockCache;
  const rng = hashNoise(1337);
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;

  // база — серо-фиолетовый базальт
  g.fillStyle = "#6e6072";
  g.fillRect(0, 0, 256, 256);

  // крупные пятна (слои камня)
  for (let i = 0; i < 40; i++) {
    const x = rng() * 256, y = rng() * 256, r = 14 + rng() * 42;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const tone = rng() > 0.5 ? "rgba(255,235,220,0.06)" : "rgba(0,0,0,0.10)";
    grad.addColorStop(0, tone);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // крапинки-шероховатость
  for (let i = 0; i < 3200; i++) {
    const x = rng() * 256, y = rng() * 256, s = 1 + rng() * 2.4;
    const d = rng();
    g.fillStyle = d > 0.55 ? "rgba(230,210,200,0.20)" : "rgba(8,4,8,0.30)";
    g.fillRect(x, y, s, s);
  }

  // трещины — случайные ломаные линии
  g.strokeStyle = "rgba(6,2,6,0.55)";
  for (let i = 0; i < 9; i++) {
    g.lineWidth = 0.8 + rng() * 1.4;
    g.beginPath();
    let x = rng() * 256, y = rng() * 256;
    g.moveTo(x, y);
    for (let k = 0; k < 7; k++) {
      x += (rng() - 0.5) * 70;
      y += (rng() - 0.5) * 70;
      g.lineTo(x, y);
    }
    g.stroke();
  }

  // светлая кромка сверху (как подсветка рельефа)
  const top = g.createLinearGradient(0, 0, 0, 34);
  top.addColorStop(0, "rgba(255,225,195,0.22)");
  top.addColorStop(1, "rgba(255,225,195,0)");
  g.fillStyle = top;
  g.fillRect(0, 0, 256, 34);

  rockCache = new THREE.CanvasTexture(c);
  rockCache.wrapS = rockCache.wrapT = THREE.RepeatWrapping;
  rockCache.colorSpace = THREE.SRGBColorSpace;
  rockCache.anisotropy = 4;
  return rockCache;
}

/**
 * «Живая» лава: анимированный шейдер с fbm-шумом.
 * Тёмные корки, оранжевые потоки и жёлтые разломы — совсем другое дело, чем плоский цвет.
 */
export function makeLavaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.13; a *= 0.5; }
        return v;
      }
      void main() {
        vec2 uv = vUv * 22.0;
        float n1 = fbm(uv + vec2(uTime * 0.045, uTime * 0.02));
        float n2 = fbm(uv * 1.7 - vec2(uTime * 0.03, 0.0) + n1 * 1.4);
        float heat = smoothstep(0.32, 0.95, n1 * 0.55 + n2 * 0.65);
        vec3 crust = vec3(0.16, 0.02, 0.01);
        vec3 flow  = vec3(1.0, 0.30, 0.03);
        vec3 core  = vec3(1.0, 0.87, 0.38);
        vec3 col = mix(crust, flow, heat);
        col = mix(col, core, pow(heat, 3.2));
        // пульсация жара
        col *= 0.92 + 0.08 * sin(uTime * 2.1 + n2 * 6.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/** Неровный каменный глыба-геометрия: куб с шумовым смещением вершин. */
export function makeRockGeometry(seed: number): THREE.BufferGeometry {
  const rng = hashNoise(seed);
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 2, 3);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const seen = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let d = seen.get(key);
    if (d === undefined) {
      d = (rng() - 0.5) * 0.14;
      // верхняя грань меньше деформируется — площадка должна остаться удобной для прыжков
      if (pos.getY(i) > 0.4) d *= 0.35;
      seen.set(key, d);
    }
    // смещаем вдоль направления от центра — глыба «распухает» местами
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    pos.setXYZ(i, x + (x / len) * d, y + (y / len) * d * 0.7, z + (z / len) * d);
  }
  g.computeVertexNormals();
  return g;
}
