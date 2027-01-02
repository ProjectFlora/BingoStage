/**
 * UI-independent logic: draw engine, game state, and effect selection.
 *
 * Rules for this directory:
 * - No DOM or browser API access (`document`, `window`, `localStorage`, ...).
 * - No imports from `src/host/` or `src/effects/`.
 *
 * This keeps the logic reusable by a future participant `card` app and testable without a browser.
 */

export {
  BINGO_COLUMN_LABELS,
  BINGO_MAX_NUMBER,
  BINGO_MIN_NUMBER,
  MAX_POOL_ENDPOINT,
} from './constants';
export {
  createCryptoRandomSource,
  randomIntBelow,
  type RandomSource,
  type RandomValuesProvider,
} from './random';
export {
  createDrawEngine,
  DEFAULT_POOL_CONFIG,
  type DrawEngine,
  labelForNumber,
  MAX_POOL_SIZE,
  type PoolConfig,
  validatePoolConfig,
} from './drawEngine';
export {
  changePool,
  BOARD_TEXT_SIZES,
  type BoardTextSize,
  createGameState,
  type CreateGameStateOptions,
  DEFAULT_SETTINGS,
  type DisplayMode,
  type DrawInput,
  drawnNumbers,
  type DrawReason,
  type DrawRecord,
  type EffectId,
  type EffectMode,
  type GameSettings,
  type GameState,
  MILESTONE_INTERVALS,
  type MilestoneInterval,
  parseGameSettings,
  parseGameState,
  poolFromSettings,
  type ReachMode,
  recordDraw,
  remainingCount,
  remainingNumbers,
  setDisplayMode,
  setReachReserved,
  type StoredPool,
  undoLastDraw,
  updateSettings,
} from './gameState';
export {
  type EffectSelection,
  type EffectSelectionState,
  isMilestoneRound,
  type NextEffectPreview,
  previewNextEffect,
  selectEffect,
} from './effectSelection';
export {
  createGameStore,
  type CreateGameStoreOptions,
  GAME_BACKUP_KEY,
  GAME_MIGRATIONS,
  GAME_SCHEMA_VERSION,
  GAME_STORAGE_KEY,
  type GameResetReason,
  type GameStore,
  type KeyValueStorage,
  type LoadResult,
  type Migration,
  type Migrations,
  type SaveResult,
} from './gameStore';
export {
  createSettingsStore,
  type CreateSettingsStoreOptions,
  type SettingsLoadResult,
  type SettingsSaveResult,
  type SettingsStore,
  SETTINGS_SCHEMA_VERSION,
  SETTINGS_STORAGE_KEY,
} from './settingsStore';
