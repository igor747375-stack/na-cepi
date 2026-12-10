/**
 * config.ts — единые настройки игры «На цепи».
 */

export const GAME_CONFIG = {
  // физика персонажей
  CHAR_RADIUS: 0.28,
  CHAR_HALF_HEIGHT: 0.35, // капсула: половина цилиндрической части
  SPEED: 5.0,
  JUMP_VEL: 7.8,
  GRAVITY: -13.0,

  // цепь
  ROPE_LENGTH: 6.0,
  PULL_MIN_DIST: 4.2, // при зажатом E и дистанции больше — подтягиваем напарника
  PULL_IMPULSE: 4.5,

  // башня
  TOP_Y: 110,
  CHECKPOINT_EVERY: 18, // по вертикали
  LAVA_START: -10,
  LAVA_SPEED: 0.32,
  LAVA_RESET_GAP: 14, // лава отстаёт от чекпоинта после респавна

  // сеть
  SNAP_HZ: 20,
  INPUT_HZ: 30,
  INTERP_DELAY_MS: 120,

  COLORS: {
    p1: 0xff7a1a, // оранжевый — хост
    p2: 0x29b6ff, // голубой — гость
  },
} as const;

export type Vec3 = { x: number; y: number; z: number };

export const INPUT_CONFIG = {
  MOUSE_SENS_X: 0.0026,
  MOUSE_SENS_Y: 0.0022,
  INVERT_X: false,
  INVERT_Y: false,
} as const;
