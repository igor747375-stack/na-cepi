/**
 * tower.ts — процедурная генерация башни из ада: набор платформ от старта до вершины.
 * Детерминирована от seed: хост и гость строят одинаковую башню независимо.
 */

export interface Platform {
  x: number; y: number; z: number; // центр
  hx: number; hy: number; hz: number; // полуразмеры
  move?: { axis: "x" | "z"; amp: number; speed: number; phase: number };
  checkpoint: boolean;
  index: number;
}

export interface TowerLayout {
  platforms: Platform[];
  checkpoints: number[]; // индексы платформ-чекпоинтов по порядку
  topPlatform: Platform;
  topY: number;
  spawn: { x: number; y: number; z: number }[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFromCode(code: string): number {
  let h = 2166136261;
  for (const c of code.toUpperCase()) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const TOP_Y = 110;
const CP_EVERY = 18;

export function generateTower(seed: number): TowerLayout {
  const rng = mulberry32(seed);
  const platforms: Platform[] = [];
  let idx = 0;
  const push = (p: Omit<Platform, "index" | "checkpoint"> & { checkpoint?: boolean }) => {
    platforms.push({ checkpoint: false, ...p, index: idx++ });
  };

  // стартовая площадка
  push({ x: 0, y: 0, z: 0, hx: 6, hy: 0.5, hz: 6 });
  const checkpoints: number[] = [0];
  platforms[0].checkpoint = true;

  let cx = 0, cy = 0, cz = 0; // текущая «последняя» платформа
  let nextCp = CP_EVERY;

  while (cy < TOP_Y - 8) {
    const roll = rng();

    if (cy >= nextCp - 6 && cy + 2.2 < TOP_Y - 8) {
      // чекпоинт: широкая площадка
      const a = rng() * Math.PI * 2;
      cx = Math.cos(a) * 4; cz = Math.sin(a) * 4;
      cy = Math.min(cy + 2.2, TOP_Y - 8);
      push({ x: cx, y: cy, z: cz, hx: 4.5, hy: 0.5, hz: 4.5, checkpoint: true });
      checkpoints.push(platforms.length - 1);
      nextCp += CP_EVERY;
      continue;
    }

    if (roll < 0.22) {
      // спираль: 3-4 платформы по кругу
      const n = 3 + Math.floor(rng() * 2);
      const baseA = rng() * Math.PI * 2;
      const r = 5.5 + rng() * 3.5;
      for (let i = 1; i <= n; i++) {
        const a = baseA + i * (Math.PI / 2.2);
        cy += 1.9 + rng() * 0.7;
        push({
          x: Math.cos(a) * r, y: cy, z: Math.sin(a) * r,
          hx: 1.6 + rng() * 0.7, hy: 0.4, hz: 1.6 + rng() * 0.7,
        });
      }
      cx = platforms[platforms.length - 1].x;
      cz = platforms[platforms.length - 1].z;
    } else if (roll < 0.45) {
      // длинный горизонтальный прыжок
      const a = rng() * Math.PI * 2;
      const d = 4.2 + rng() * 1.4;
      cx += Math.cos(a) * d;
      cz += Math.sin(a) * d;
      push({ x: cx, y: cy, z: cz, hx: 1.7, hy: 0.4, hz: 1.7 });
    } else if (roll < 0.62) {
      // движущиеся платформы через пропасть
      const a = rng() * Math.PI * 2;
      const d = 3.2;
      const ax: "x" | "z" = Math.abs(Math.cos(a)) > Math.abs(Math.sin(a)) ? "z" : "x";
      for (let i = 1; i <= 2; i++) {
        cy += 1.6;
        push({
          x: cx + Math.cos(a) * d * i, y: cy, z: cz + Math.sin(a) * d * i,
          hx: 1.5, hy: 0.35, hz: 1.5,
          move: { axis: ax, amp: 1.8 + rng() * 1.2, speed: 0.8 + rng() * 0.7, phase: rng() * Math.PI * 2 },
        });
      }
      cx = platforms[platforms.length - 1].x;
      cz = platforms[platforms.length - 1].z;
    } else if (roll < 0.82) {
      // зигзаг: две платформы влево-вправо
      const side = rng() > 0.5 ? 1 : -1;
      for (let i = 1; i <= 2; i++) {
        const a = rng() * Math.PI * 2;
        cx += Math.cos(a) * 2.4 * side * (i % 2 === 0 ? -1 : 1);
        cz += Math.sin(a) * 2.4;
        cy += 2.0 + rng() * 0.5;
        push({ x: cx, y: cy, z: cz, hx: 1.8, hy: 0.4, hz: 1.8 });
      }
    } else {
      // обычный вертикальный прыжок с небольшим смещением
      const a = rng() * Math.PI * 2;
      cx += Math.cos(a) * (0.8 + rng() * 1.6);
      cz += Math.sin(a) * (0.8 + rng() * 1.6);
      cy += 2.0 + rng() * 0.6;
      push({ x: cx, y: cy, z: cz, hx: 1.7 + rng() * 0.8, hy: 0.4, hz: 1.7 + rng() * 0.8 });
    }
  }

  // вершина
  const top: Platform = { x: 0, y: TOP_Y, z: 0, hx: 8, hy: 0.5, hz: 8, checkpoint: true, index: idx++ };
  platforms.push(top);

  return {
    platforms,
    checkpoints,
    topPlatform: top,
    topY: TOP_Y,
    spawn: [
      { x: -1.5, y: 2.0, z: 0 },
      { x: 1.5, y: 2.0, z: 0 },
    ],
  };
}
