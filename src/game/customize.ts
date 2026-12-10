/**
 * customize.ts — внешность персонажа и настройки игры. Всё сохраняется в localStorage.
 */

export type Hat = "none" | "cap" | "top" | "horns" | "bandana" | "halo";

export interface Look {
  color: number;
  hat: Hat;
}

export const PALETTE: { name: string; value: number }[] = [
  { name: "Огненный", value: 0xff7a1a },
  { name: "Ледник", value: 0x29b6ff },
  { name: "Кислота", value: 0x6ee63f },
  { name: "Баблгам", value: 0xff5fa8 },
  { name: "Кровь", value: 0xe23a2e },
  { name: "Аметист", value: 0x9b59ff },
  { name: "Сталь", value: 0xb8c4d4 },
  { name: "Золото", value: 0xffc63a },
];

export const HATS: { id: Hat; name: string }[] = [
  { id: "none", name: "Без головного убора" },
  { id: "cap", name: "Кепка" },
  { id: "top", name: "Цилиндр" },
  { id: "horns", name: "Рога" },
  { id: "bandana", name: "Бандана" },
  { id: "halo", name: "Нимб (ирония)" },
];

export const DEFAULT_LOOK: Look = { color: PALETTE[0].value, hat: "cap" };

const LOOK_KEY = "cepi-look";
const SET_KEY = "cepi-settings";

export function loadLook(): Look {
  try {
    const raw = localStorage.getItem(LOOK_KEY);
    if (raw) {
      const l = JSON.parse(raw) as Partial<Look>;
      if (typeof l.color === "number" && HATS.some((h) => h.id === l.hat)) {
        return { color: l.color, hat: l.hat as Hat };
      }
    }
  } catch { /* мимо */ }
  return { ...DEFAULT_LOOK };
}

export function saveLook(look: Look): void {
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch { /* мимо */ }
}

export interface Settings {
  sens: number;          // множитель чувствительности, 1 = база
  volume: number;        // 0..1
  invertY: boolean;
  quality: "high" | "low";
}

export const DEFAULT_SETTINGS: Settings = {
  sens: 1,
  volume: 0.8,
  invertY: false,
  quality: "high",
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SET_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<Settings>;
      return {
        sens: typeof s.sens === "number" ? Math.min(2.5, Math.max(0.3, s.sens)) : 1,
        volume: typeof s.volume === "number" ? Math.min(1, Math.max(0, s.volume)) : 0.8,
        invertY: !!s.invertY,
        quality: s.quality === "low" ? "low" : "high",
      };
    }
  } catch { /* мимо */ }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(SET_KEY, JSON.stringify(s)); } catch { /* мимо */ }
}

/** Внешность «второго» игрока в локальном режиме (пока не придумали выбор для двух). */
export const GUEST_DEFAULT_LOOK: Look = { color: PALETTE[1].value, hat: "horns" };
