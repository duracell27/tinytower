import { createMMKV } from 'react-native-mmkv';
import * as Sentry from '@sentry/react-native';
import { AppState } from 'react-native';
import { GameStateSchema } from '../../shared/schemas/gameState';
import { useGameStore } from '../stores/gameStore';
import { useCityTaskStore } from '../stores/cityTaskStore';
import { useCityStore } from '../stores/cityStore';
import type { GameState } from '../../shared/types';
import type { NewAchievementGrant, CategoryProgressState } from '../../shared/types/achievements';
import { scheduleLobbyFullNotification, cancelLobbyFullNotification } from './notifications';
import { computeVehicleBonuses } from '../../shared/engine/vehicleUtils';

// One-time cleanup: remove the legacy Zustand persist key (was never per-user, now unused)
try { createMMKV({ id: 'game-store' }).remove('game-store'); } catch {};

// Keep in sync with gameConfig.lobbyConfig.visitorSpawnInterval
const VISITOR_SPAWN_INTERVAL_MS = 120_000;

let currentUserId: string | null = null;
let storage: ReturnType<typeof createMMKV> | null = null;
let storeUnsubscribe: (() => void) | null = null;
let saveTimeout: ReturnType<typeof setTimeout> | null = null;

const GAME_STATE_KEY = 'gameState';
const SAVE_DEBOUNCE_MS = 3000;

interface PersistedGameState extends GameState {
  lastAckCursor?: number;
  stateVersion?: number;
  playerLevel?: number;
  playerXp?: number;
  achievementQueue?: NewAchievementGrant[];
  categoryProgress?: Record<string, CategoryProgressState>;
}

function getStorage(): ReturnType<typeof createMMKV> | null {
  if (!currentUserId) return null;
  if (!storage) {
    storage = createMMKV({ id: `game-state-${currentUserId}` });
  }
  return storage;
}

export function loadGameState(): PersistedGameState | null {
  const s = getStorage();
  if (!s) return null;
  const raw = s.getString(GAME_STATE_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    const withDefaults = {
      ...parsed,
      workers: parsed.workers ?? [],
      hotelCapacity: parsed.hotelCapacity ?? 10,
      lobbyVisitors: parsed.lobbyVisitors ?? [],
      lobbyCapacity: parsed.lobbyCapacity ?? 10,
      elevatorLevel: parsed.elevatorLevel ?? 1,
      elevatorFloor: parsed.elevatorFloor ?? 0,
      dailyTips: parsed.dailyTips ?? 0,
      dailyGemsCollected: parsed.dailyGemsCollected ?? 0,
      dailyTipsStage1Claimed: parsed.dailyTipsStage1Claimed ?? parsed.dailyTipsRewardClaimed ?? false,
      dailyTipsStage2Claimed: parsed.dailyTipsStage2Claimed ?? false,
      lastDailyReset: parsed.lastDailyReset ?? 0,
      nextVisitorAt: parsed.nextVisitorAt ?? 0,
      gems: parsed.gems ?? 20,
      tools: parsed.tools ? {
        briks:  Math.max(0, parsed.tools.briks  ?? 1),
        glass:  Math.max(0, parsed.tools.glass  ?? 1),
        nails:  Math.max(0, parsed.tools.nails  ?? 1),
        screw:  Math.max(0, parsed.tools.screw  ?? 1),
        wood:   Math.max(0, parsed.tools.wood   ?? 1),
        cement: Math.max(0, parsed.tools.cement ?? 1),
      } : { briks: 1, glass: 1, nails: 1, screw: 1, wood: 1, cement: 1 },
      underConstruction: Array.isArray(parsed.underConstruction)
        ? parsed.underConstruction
        : parsed.underConstruction != null
          ? [parsed.underConstruction]
          : [],
      dailyFillLobbyUses: parsed.dailyFillLobbyUses ?? 0,
      openedFloorTypes: parsed.openedFloorTypes ?? {},
      stats: parsed.stats ?? { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0 },
      tokens: parsed.tokens ?? { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 },
      businessUpgrades: parsed.businessUpgrades ?? { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 },
      floorStars: parsed.floorStars ?? {},
      warehouseLevel: parsed.warehouseLevel ?? 0,
      dailyTasks: parsed.dailyTasks ?? {
        progress: { visitorsLifted: 0, vipsLifted: 0, goodsBought: 0, residentsAdded: 0, gemsPurchased: 0, goodsCollected: 0, floorsBuilt: 0, floorsStarted: 0, residentsEvicted: 0, goodsListed: 0 },
        claimed: [],
        doubleRewardActive: false,
      },
      tutorialProgress: parsed.tutorialProgress ?? {},
      tutorialTasks: parsed.tutorialTasks ?? { currentIndex: 0, snapshot: {}, claimedFinal: false },
    };
    const result = GameStateSchema.safeParse(withDefaults);
    if (result.success) {
      return {
        ...result.data,
        lastAckCursor: typeof parsed.lastAckCursor === 'number' ? parsed.lastAckCursor : 0,
        stateVersion: typeof parsed.stateVersion === 'number' ? parsed.stateVersion : 0,
        playerLevel: typeof parsed.playerLevel === 'number' ? parsed.playerLevel : 1,
        playerXp: typeof parsed.playerXp === 'number' ? parsed.playerXp : 0,
        achievementQueue: [],
        categoryProgress: (parsed.categoryProgress && typeof parsed.categoryProgress === 'object') ? parsed.categoryProgress : {},
      };
    }
    console.warn('Invalid game state in MMKV, starting fresh');
    return null;
  } catch (e) {
    console.warn('Failed to parse game state from MMKV, starting fresh');
    Sentry.captureException(e, { extra: { context: 'loadGameState' } });
    return null;
  }
}

export function saveGameState(state: PersistedGameState): void {
  const s = getStorage();
  if (!s) return;
  s.set(GAME_STATE_KEY, JSON.stringify({
    balance: state.balance,
    gems: state.gems,
    floors: state.floors,
    commandQueue: state.commandQueue,
    workers: state.workers ?? [],
    hotelCapacity: state.hotelCapacity ?? 10,
    lobbyVisitors: state.lobbyVisitors ?? [],
    lobbyCapacity: state.lobbyCapacity ?? 10,
    elevatorLevel: state.elevatorLevel ?? 1,
    elevatorFloor: state.elevatorFloor ?? 0,
    dailyTips: state.dailyTips ?? 0,
    dailyGemsCollected: state.dailyGemsCollected ?? 0,
    dailyTipsStage1Claimed: state.dailyTipsStage1Claimed ?? false,
    dailyTipsStage2Claimed: state.dailyTipsStage2Claimed ?? false,
    lastDailyReset: state.lastDailyReset ?? 0,
    nextVisitorAt: state.nextVisitorAt ?? 0,
    lastAckCursor: state.lastAckCursor ?? 0,
    stateVersion: state.stateVersion ?? 0,
    playerLevel: state.playerLevel ?? 1,
    playerXp: state.playerXp ?? 0,
    tools: state.tools ?? { briks: 0, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 },
    underConstruction: state.underConstruction ?? [],
    dailyFillLobbyUses: state.dailyFillLobbyUses ?? 0,
    openedFloorTypes: state.openedFloorTypes ?? {},
    stats: state.stats ?? { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0 },
    coinBonusPercent: state.coinBonusPercent ?? 0,
    xpBonusPercent: state.xpBonusPercent ?? 0,
    coinBoostPercent:   state.coinBoostPercent   ?? 0,
    xpBoostPercent:     state.xpBoostPercent     ?? 0,
    coinBoostExpiresAt: state.coinBoostExpiresAt ?? 0,
    xpBoostExpiresAt:   state.xpBoostExpiresAt   ?? 0,
    categoryProgress: state.categoryProgress ?? {},
    tokens: state.tokens ?? { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 },
    businessUpgrades: state.businessUpgrades ?? { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 },
    vehicles: state.vehicles ?? { taxi: 0, forklift: 0, armored_truck: 0, delivery_truck: 0, bus: 0 },
    floorStars: state.floorStars ?? {},
    warehouseLevel: state.warehouseLevel ?? 0,
    dailyTasks: state.dailyTasks ?? {
      progress: { visitorsLifted: 0, vipsLifted: 0, goodsBought: 0, residentsAdded: 0, gemsPurchased: 0, goodsCollected: 0, floorsBuilt: 0, floorsStarted: 0, residentsEvicted: 0, goodsListed: 0 },
      claimed: [],
      doubleRewardActive: false,
    },
    tutorialProgress: state.tutorialProgress ?? {},
    tutorialTasks: state.tutorialTasks ?? { currentIndex: 0, snapshot: {}, claimedFinal: false },
    businessmanTask: state.businessmanTask ?? null,
    businessmanTaskCooldownUntil: state.businessmanTaskCooldownUntil ?? 0,
  }));
}

function flushSave() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  saveGameState(useGameStore.getState());
}

export function setupUserPersistence(userId: string): void {
  if (storeUnsubscribe) {
    storeUnsubscribe();
    storeUnsubscribe = null;
  }

  currentUserId = userId;
  storage = null;
  useCityTaskStore.getState().reset();
  useCityStore.getState().clearCity();

  const savedState = loadGameState();
  if (savedState) {
    useGameStore.getState().hydrate(savedState);
  } else {
    useGameStore.getState().reset();
    // No local state — keep isHydrated:false so the UI shows skeletons
    // until the first sync provides the real server state.
  }

  storeUnsubscribe = useGameStore.subscribe((state) => {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      saveGameState(state);
      saveTimeout = null;
    }, SAVE_DEBOUNCE_MS);
  });
}

export function migrateToNewUser(newUserId: string): void {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  saveGameState(useGameStore.getState());
  currentUserId = newUserId;
  storage = null;
  saveGameState(useGameStore.getState());
}

export function teardownPersistence(): void {
  if (storeUnsubscribe) {
    storeUnsubscribe();
    storeUnsubscribe = null;
  }
  flushSave();
  currentUserId = null;
  storage = null;
  useGameStore.getState().reset();
  useCityTaskStore.getState().reset();
  useCityStore.getState().clearCity();
}

AppState.addEventListener('change', (nextAppState) => {
  if (nextAppState === 'background' || nextAppState === 'inactive') {
    flushSave();
    schedulelobbyFullIfNeeded();
  } else if (nextAppState === 'active') {
    cancelLobbyFullNotification().catch(() => {});
  }
});

function schedulelobbyFullIfNeeded() {
  const state = useGameStore.getState();
  const extraCapacity = computeVehicleBonuses(state.vehicles).extraLobbyCapacity ?? 0;
  const effectiveCapacity = state.lobbyCapacity + extraCapacity;
  const emptySlots = effectiveCapacity - state.lobbyVisitors.length;

  if (emptySlots <= 0) return;

  const spawnInterval = VISITOR_SPAWN_INTERVAL_MS;
  const nextAt = state.nextVisitorAt > 0 ? state.nextVisitorAt : Date.now();
  const fillAt = nextAt + (emptySlots - 1) * spawnInterval;

  scheduleLobbyFullNotification(fillAt).catch(() => {});
}
