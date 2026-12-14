import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import * as Sentry from '@sentry/react-native';
import { processCommand } from '../../shared/engine/processCommand';
import { gameConfig, createInitialState } from '../../shared/config/gameConfig';
import { generateRandomVisitorRole, generateVisitorAppearance, getFillLobbyCost, checkDailyReset, calculateTip } from '../../shared/engine/lobbyUtils';
import { calculateBuyDailyGemsCost } from '../../shared/engine/lobbyCommands';
import { generateRandomWorkers, WORKER_LOOKAHEAD } from '../../shared/config/workerNames';
import { getBuiltFloorCountForType } from '../../shared/engine/workerUtils';
import { applyXpGain, xpForCommand, type LevelUpEvent } from '../../shared/engine/xp';
import { clock } from '../services/clock';
import type { GameState, Command, Floor, Worker, ToolsState, Visitor } from '../../shared/types';
import type { NewAchievementGrant, CategoryProgressState } from '../../shared/types/achievements';
import { detectOptimisticGrants } from '../utils/detectOptimisticGrants';
import { ACHIEVEMENT_CATEGORIES } from '../../shared/config/achievementCategories';
import { DAILY_TASKS, getCoinMultiplier, getMaterialCount } from '../../shared/config/dailyTasksConfig';
import { getDailyTokenCount } from '../../shared/utils/dailyTokenReward';
import { TUTORIAL_TASKS, getTutorialDelta } from '../../shared/config/tutorialTasksConfig';
import type { TutorialTaskConfig, TutorialProgressState } from '../../shared/config/tutorialTasksConfig';
import { FLOOR_UPGRADE_COSTS, FLOOR_STAR_MULTIPLIERS } from '../../shared/config/floorUpgradeConfig';
import { WAREHOUSE_UPGRADE_COSTS } from '../../shared/config/warehouseUpgradeConfig';
import { computeVehicleBonuses } from '../../shared/engine/vehicleUtils';
import type { Vehicles } from '../../shared/types';
import { generateBusinessmanTask } from '../../shared/config/businessmanTaskConfig';
import { useOnboardingStore } from './onboardingStore';
import type { BoostPackage } from '../../shared/config/boostConfig';

function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function computeDeliverAllSummary(
  visitors: Visitor[],
  elevatorLevel: number,
  dailyGemsCollected: number,
  playerLevel: number,
  hotelOccupied: number = 0,
  hotelCapacity: number = 999,
  extraGemExchangeLimit: number = 0,
): DeliverAllSummary {
  let guestCount = 0, businessmanCount = 0, delivererCount = 0, sellerCount = 0, builderCount = 0;
  let totalCoins = 0, totalGems = 0, newWorkers = 0;
  const vipBreakdown: Partial<Record<string, number>> = {};
  let gemsCollected = dailyGemsCollected;
  const gemLimit = gameConfig.lobbyConfig.dailyGemLimitBase + playerLevel + extraGemExchangeLimit;
  let occupied = hotelOccupied;

  for (const v of visitors) {
    const role = v.role ?? 'guest';
    const targetFloor = v.targetFloor ?? 1;
    const isVip = v.isVip ?? false;
    const tipMultiplier = isVip ? 10 : 1;
    if (isVip) vipBreakdown[role] = (vipBreakdown[role] ?? 0) + 1;
    switch (role) {
      case 'guest':
        guestCount++;
        totalCoins += calculateTip('guest', targetFloor, elevatorLevel, gameConfig) * tipMultiplier;
        if (targetFloor === 1) {
          if (isVip) {
            const added = Math.max(0, hotelCapacity - occupied);
            newWorkers += added;
            occupied += added;
          } else if (occupied < hotelCapacity) {
            newWorkers++;
            occupied++;
          }
        }
        break;
      case 'businessman':
        businessmanCount++;
        if (gemsCollected < gemLimit) {
          totalGems++;
          gemsCollected++;
        } else {
          totalCoins += calculateTip('businessman', targetFloor, elevatorLevel, gameConfig) * tipMultiplier;
        }
        break;
      case 'deliverer':
        delivererCount++;
        totalCoins += calculateTip('deliverer', targetFloor, elevatorLevel, gameConfig) * tipMultiplier;
        break;
      case 'seller':
        sellerCount++;
        totalCoins += calculateTip('seller', targetFloor, elevatorLevel, gameConfig) * tipMultiplier;
        break;
      case 'builder':
        builderCount++;
        break;
    }
  }

  return { guestCount, businessmanCount, delivererCount, sellerCount, builderCount, totalCoins, totalGems, newWorkers, vipBreakdown };
}

const COMMAND_QUEUE_CAP = 10_000;


interface PlayerStats {
  playerLevel: number;
  playerXp: number;
  levelUpQueue: LevelUpEvent[];
}

interface SyncState {
  lastAckCursor: number;
  stateVersion: number;
  lastSyncAt: number;
}

export interface InsufficientResourcesPayload {
  currency?: 'coins' | 'gems';
  need: number;
  have: number;
  missingTools?: {
    key: 'briks' | 'glass' | 'nails' | 'screw' | 'wood' | 'cement';
    need: number;
    have: number;
  }[];
}

type ToolKey = 'briks' | 'glass' | 'nails' | 'screw' | 'wood' | 'cement';

export interface FailedCommandEntry {
  id: string;
  type: string;
  error: string;
  timestamp: number;
}

export type DeliverAllSummary = {
  guestCount: number;
  businessmanCount: number;
  delivererCount: number;
  sellerCount: number;
  builderCount: number;
  totalCoins: number;
  totalGems: number;
  newWorkers: number;
  vipBreakdown: Partial<Record<'guest' | 'businessman' | 'deliverer' | 'seller' | 'builder', number>>;
};

export type PendingBusinessmanReward = {
  taskType: import('../../shared/types').BusinessmanTaskType;
  threshold: number;
  reward: import('../../shared/types').BusinessmanTaskReward;
};

export type PendingTaskReward = {
  taskTitle: string;
  coins: number;
  gems: number;
  tokenCount: number;
  tokenColor: string;
  matCount?: number;
  materialType?: string;
};

export type PurchaseSuccessPayload = {
  packName: string;
  price: string;
  rewards: import('../data/shopPacks').ShopRewards;
};

export type ReferralNotification =
  | { type: 'claim'; referralId: string; referredName: string; milestone: 'registered'; coins: number }
  | { type: 'claim'; referralId: string; referredName: string; milestone: 'level10' | 'level30'; gems: number }
  | { type: 'purchase_bonus'; names: string[]; totalBonus: number }
  | { type: 'referred_bonus'; coins: number; gems: number };

interface UIState {
  insufficientResources: InsufficientResourcesPayload | null;
  builderToolDrop: ToolKey | null;
  builderWarehouseFull: boolean;
  achievementQueue: NewAchievementGrant[];
  coinBonusPercent: number;
  xpBonusPercent: number;
  cityMarketingBonus: number;
  cityPrBonus: number;
  weeklyTokenCount: number;
  cityDeliveryBonus: number;
  citySellBonus: number;
  cityRevenueBonus: number;
  cityPersonalXpBonus: number;
  cityCityXpBonus: number;
  cityElevatorDiamondBonus: number;
  cityHotelBonus: number;
  vehicles: Vehicles;
  buyVehicle: (vehicleType: keyof Vehicles) => void;
  categoryProgress: Record<string, CategoryProgressState>;
  locallyGrantedAchievements: Set<string>;
  failedCommandLog: FailedCommandEntry[];
  pendingReferralNotifications: ReferralNotification[];
  pendingWorkerFocus: string | null;
  pendingDailyLoginReward: {
    day: number;
    coins: number;
    gems: number;
    tools?: Array<'briks' | 'glass' | 'nails' | 'screw' | 'wood' | 'cement'>;
    tokens?: Array<'green' | 'blue' | 'yellow' | 'purple' | 'red'>;
    boost?: { type: 'coin' | 'xp'; percent: 50 | 100; extended: boolean };
    tomorrowReward: { coins: number; gems: number; extra: import('@shared/config/dailyLoginRewardConfig').DailyLoginExtra };
  } | null;
  tokenInsufficient: { floorType: 'green' | 'blue' | 'yellow' | 'purple' | 'red'; have: number; need: number } | null;
  pendingTaskReward: PendingTaskReward | null;
  pendingDeliverAll: DeliverAllSummary | null;
  pendingDeliveredVisitorIds: string[];
  hotelFullNotice: boolean;
  warehouseFullNotice: boolean;
  warehouseFullDailyTask: { taskKey: string; taskTitle: string } | null;
  pendingOpenHotel: boolean;
  pendingOpenWarehouse: boolean;
  pendingPurchaseSuccess: PurchaseSuccessPayload | null;
  purchasingActive: boolean;
  isHydrated: boolean;
  activeSheetCount: number;
  floorUpgradeModal: { floorId: number } | null;
  productionDetailModal: { floorId: number; slotIdx: number } | null;
  cityAlert: { message: string; type?: 'error' | 'success' | 'info'; icon?: any } | null;
  cityConfirm: { title: string; message: string; confirmText: string; danger?: boolean; gems?: number; onConfirm: () => void | Promise<void> } | null;
  pendingBusinessmanReward: PendingBusinessmanReward | null;
}


interface GameActions {
  buy: (floorId: number, slotIdx: number, typeId: string) => void;
  list: (floorId: number, slotIdx: number) => void;
  collect: (floorId: number, slotIdx: number) => void;
  assignWorker: (workerId: string, floorId: number, slotIdx: number) => void;
  fireWorker: (workerId: string) => void;
  evictWorker: (workerId: string) => void;
  upgradeToSpecialist: (workerId: string) => void;
  fireAndEvictWorker: (workerId: string) => void;
  spawnVisitor: () => void;
  spawnOnboardingVisitor: (role: 'guest', targetFloor: number) => void;
  liftVisitor: () => void;
  collectTip: () => void;
  deliverAll: () => void;
  collectAll: () => void;
  listAll: () => void;
  buyAll: () => void;
  fillLobby: () => void;
  fillAndDeliverX5: (roundCount?: number) => void;
  fillLobbyOnboarding: () => void;
  upgradeElevator: () => void;
  upgradeLobby: () => void;
  buyAllDailyGems: () => void;
  expandHotel: () => void;
  evictLowLevelWorkers: () => void;
  claimDailyReward: (stage: 1 | 2) => void;
  claimDailyTask: (taskKey: string, taskTitle: string) => void;
  claimDailyTaskWithoutMaterials: () => void;
  claimTutorialTask: (taskIndex: number) => void;
  claimTutorialFinal: () => void;
  recordInviteSent: () => void;
  dismissLevelUp: () => void;
  setToolInventory: (tools: ToolsState) => void;
  buyFloor: (floorId: number) => void;
  selectFloorType: (floorId: number, floorType: string) => void;
  openFloor: (floorId: number, floorType: string) => void;
  setLastSyncAt: (ts: number) => void;
  upgradeBusinessCategory: (floorType: 'green' | 'blue' | 'yellow' | 'purple' | 'red') => void;
  hydrate: (state: GameState & Partial<SyncState> & {
    playerLevel?: number;
    playerXp?: number;
    achievementQueue?: NewAchievementGrant[];
    coinBonusPercent?: number;
    xpBonusPercent?: number;
    categoryProgress?: Record<string, CategoryProgressState>;
    dailyTipsRewardClaimed?: boolean;
  }) => void;
  reconcile: (state: GameState, stateVersion: number, ackCursor: number, acceptedIds: Set<string>, sentIds: Set<string>, playerLevel?: number, playerXp?: number, failedIds?: Set<string>) => void;
  clearAckedCommands: (ackCursor: number, acceptedIds: Set<string>, playerLevel?: number, playerXp?: number, serverLastDailyReset?: number) => void;
  exchangeGemsForCoins: (gems: number) => void;
  speedUpConstruction: (floorId: number) => void;
  speedUpDelivery: (floorId: number, slotIdx: number) => void;
  speedupAll: () => void;
  showInsufficientResources: (payload: InsufficientResourcesPayload) => void;
  clearInsufficientResources: () => void;
  clearBuilderToolDrop: () => void;
  clearBuilderWarehouseFull: () => void;
  addAchievements: (grants: NewAchievementGrant[]) => void;
  dismissAchievement: () => void;
  enqueueReferralNotifications: (
    claims: Array<{ id: string; referredName: string; milestone: 'registered' | 'level10' | 'level30'; gems?: number; coins?: number }>,
    bonuses: Array<{ referredName: string; bonus: number; purchaseAmount: number }>
  ) => void;
  pushReferralNotification: (notification: ReferralNotification) => void;
  dismissReferralNotification: () => void;
  setPendingWorkerFocus: (workerId: string) => void;
  clearPendingWorkerFocus: () => void;
  setDailyLoginReward: (reward: NonNullable<GameStore['pendingDailyLoginReward']>) => void;
  dismissDailyLoginReward: () => void;
  clearFailedCommandLog: () => void;
  showTokenInsufficient: (payload: { floorType: 'green' | 'blue' | 'yellow' | 'purple' | 'red'; have: number; need: number }) => void;
  clearTokenInsufficient: () => void;
  setTaskReward: (payload: PendingTaskReward) => void;
  clearTaskReward: () => void;
  clearBusinessmanReward: () => void;
  setManualPurchaseSuccess: (payload: PurchaseSuccessPayload) => void;
  buyBoost: (pkg: BoostPackage) => void;
  clearPurchaseSuccess: () => void;
  setPurchasingActive: (v: boolean) => void;
  setPendingDeliverAll: (summary: DeliverAllSummary) => void;
  clearPendingDeliverAll: () => void;
  showHotelFullNotice: () => void;
  dismissHotelFullNotice: () => void;
  upgradeWarehouse: () => void;
  dismissWarehouseFullNotice: () => void;
  dismissWarehouseFullDailyTask: () => void;
  clearPendingOpenHotel: () => void;
  clearPendingOpenWarehouse: () => void;
  openSheet: () => void;
  closeSheet: () => void;
  reset: () => void;
  initOnboardingProductions: () => void;
  upgradeFloor: (floorId: number) => void;
  openFloorUpgradeModal: (floorId: number) => void;
  closeFloorUpgradeModal: () => void;
  openProductionDetailModal: (floorId: number, slotIdx: number) => void;
  closeProductionDetailModal: () => void;
  showCityAlert: (payload: { message: string; type?: 'error' | 'success' | 'info'; icon?: any }) => void;
  clearCityAlert: () => void;
  showCityConfirm: (payload: { title: string; message: string; confirmText: string; danger?: boolean; gems?: number; onConfirm: () => void | Promise<void> }) => void;
  clearCityConfirm: () => void;
  acceptBusinessmanTask: () => void;
  cancelBusinessmanTask: () => void;
  claimBusinessmanTask: () => void;
}

type GameStore = GameState & PlayerStats & SyncState & UIState & GameActions;

function executeCommand(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void,
  command: Command,
): boolean {
  const store = get();
  const { balance, gems, floors, commandQueue, workers, hotelCapacity,
    lobbyVisitors, lobbyCapacity, elevatorLevel, elevatorFloor,
    dailyTips, dailyGemsCollected, dailyTipsStage1Claimed, dailyTipsStage2Claimed, lastDailyReset, nextVisitorAt,
    tools, underConstruction, openedFloorTypes, stats, dailyFillLobbyUses,
    coinBonusPercent, xpBonusPercent, coinBoostPercent, xpBoostPercent, coinBoostExpiresAt, xpBoostExpiresAt,
    tokens, businessUpgrades, vehicles, dailyTasks, floorStars, warehouseLevel,
    tutorialProgress, tutorialTasks, businessmanTask, businessmanTaskCooldownUntil,
  } = store;
  let gameState: GameState = {
    balance, gems, floors, commandQueue, workers, hotelCapacity,
    lobbyVisitors, lobbyCapacity, elevatorLevel, elevatorFloor,
    dailyTips, dailyGemsCollected, dailyTipsStage1Claimed, dailyTipsStage2Claimed, lastDailyReset, nextVisitorAt,
    tools, underConstruction, openedFloorTypes, stats, dailyFillLobbyUses,
    coinBonusPercent, xpBonusPercent, coinBoostPercent, xpBoostPercent, coinBoostExpiresAt, xpBoostExpiresAt,
    tokens, businessUpgrades, vehicles, dailyTasks, floorStars: floorStars ?? {},
    warehouseLevel: warehouseLevel ?? 0,
    tutorialProgress, tutorialTasks,
    businessmanTask: businessmanTask ?? null,
    businessmanTaskCooldownUntil: businessmanTaskCooldownUntil ?? 0,
  };
  // Use real wall-clock time so daily reset fires even when spawn_visitor
  // timestamps are from yesterday (catch-up cadence).
  gameState = checkDailyReset(gameState, clock.now());
  // If a daily reset just fired, re-apply any claim_daily_task commands that were
  // dispatched today (timestamp >= new lastDailyReset) so they survive the reset.
  if (gameState.lastDailyReset !== lastDailyReset) {
    const todaysClaims = commandQueue
      .filter((cmd) => cmd.type === 'claim_daily_task' && cmd.timestamp >= gameState.lastDailyReset)
      .map((cmd) => (cmd as Extract<typeof cmd, { type: 'claim_daily_task' }>).taskKey);
    if (todaysClaims.length > 0) {
      gameState = {
        ...gameState,
        dailyTasks: {
          ...gameState.dailyTasks,
          claimed: [...new Set([...gameState.dailyTasks.claimed, ...todaysClaims])],
        },
      };
    }
  }
  const vehicleBonuses = computeVehicleBonuses(store.vehicles);
  const result = processCommand(
    gameState, command, gameConfig, command.timestamp, store.playerLevel,
    {
      coinPercent: store.coinBonusPercent + (command.timestamp < store.coinBoostExpiresAt ? (store.coinBoostPercent ?? 0) : 0) + store.cityRevenueBonus,
      xpPercent:   store.xpBonusPercent   + (command.timestamp < store.xpBoostExpiresAt   ? (store.xpBoostPercent   ?? 0) : 0) + store.cityPersonalXpBonus,
      ...vehicleBonuses,
      salesSpeedPercent:    (vehicleBonuses.salesSpeedPercent    ?? 0) + store.citySellBonus,
      deliverySpeedPercent: (vehicleBonuses.deliverySpeedPercent ?? 0) + store.cityDeliveryBonus,
      extraGemExchangeLimit: (vehicleBonuses.extraGemExchangeLimit ?? 0) + store.cityElevatorDiamondBonus,
      extraHotelCapacity: store.cityHotelBonus,
    },
  );
  if (!result.success) {
    if (result.error === 'WAREHOUSE_FULL') {
      set({ warehouseFullNotice: true });
      return false;
    }
    if (command.type === 'collect_tip' && result.error === 'Elevator not at target floor') {
      set({ elevatorFloor: 0 });
    }
    const TRACKED_COMMANDS = new Set(['buy_floor', 'open_floor', 'deliver_all', 'assign_worker', 'shop_purchase', 'collect_tip']);
    if (TRACKED_COMMANDS.has(command.type)) {
      Sentry.captureMessage(`Command rejected: ${command.type}`, {
        level: 'warning',
        extra: { error: result.error, commandType: command.type },
      });
    }
    const curLog = get().failedCommandLog;
    set({
      failedCommandLog: [
        ...curLog.slice(-19),
        { id: uuid(), type: command.type, error: result.error ?? 'Unknown error', timestamp: Date.now() },
      ],
    });
    return false;
  }

  let newQueue = [...result.state.commandQueue, command];
  if (newQueue.length > COMMAND_QUEUE_CAP) {
    newQueue = newQueue.slice(newQueue.length - COMMAND_QUEUE_CAP);
  }

  const xpGained = result.xpGained !== undefined
    ? result.xpGained
    : xpForCommand(command.type, balance, result.state.balance, gems, result.state.gems);
  const xpResult = applyXpGain(store.playerLevel, store.playerXp, xpGained);
  let newBalance = result.state.balance + xpResult.bonusCoins;
  let newGems = result.state.gems + xpResult.bonusGems;
  const levelUps: LevelUpEvent[] = xpResult.levelUpEvents;

  const optimisticGrants = detectOptimisticGrants(
    stats,
    result.state.stats,
    store.categoryProgress,
    store.locallyGrantedAchievements,
  );
  if (optimisticGrants.length > 0) {
    newGems += optimisticGrants.reduce((sum, g) => sum + g.gems, 0);
  }

  // Keep categoryProgress in sync with optimistic stats so the achievements
  // screen reflects the current local state instead of the last server sync.
  // Use delta-based progress (same logic as the server) so the counter stays
  // consistent with playerCategoryProgress.progress even if it diverges from
  // stats[stat] (e.g. stats column was added before the progress table).
  const newCategoryProgress = { ...store.categoryProgress };
  let hasCategoryChanges = false;
  for (const category of ACHIEVEMENT_CATEGORIES) {
    const delta = result.state.stats[category.stat] - stats[category.stat];
    if (delta <= 0) continue;
    hasCategoryChanges = true;
    const existing = store.categoryProgress[category.key] ?? { progress: 0, currentLevel: 0, claimedLevels: [] };
    const grants = optimisticGrants.filter((g) => g.categoryKey === category.key);
    const newLevel = grants.reduce((max, g) => Math.max(max, g.level), existing.currentLevel);
    const newClaimed = grants.length > 0
      ? [...new Set([...existing.claimedLevels, ...grants.map((g) => g.level)])].sort((a, b) => a - b)
      : existing.claimedLevels;
    newCategoryProgress[category.key] = {
      progress: existing.progress + delta,
      currentLevel: newLevel,
      claimedLevels: newClaimed,
    };
  }

  set({
    balance: newBalance,
    gems: newGems,
    floors: result.state.floors,
    workers: result.state.workers,
    hotelCapacity: result.state.hotelCapacity,
    commandQueue: newQueue,
    lobbyVisitors: result.state.lobbyVisitors,
    lobbyCapacity: result.state.lobbyCapacity,
    elevatorLevel: result.state.elevatorLevel,
    warehouseLevel: result.state.warehouseLevel ?? get().warehouseLevel,
    elevatorFloor: result.state.elevatorFloor,
    dailyTips: result.state.dailyTips,
    dailyGemsCollected: result.state.dailyGemsCollected,
    dailyTipsStage1Claimed: result.state.dailyTipsStage1Claimed,
    dailyTipsStage2Claimed: result.state.dailyTipsStage2Claimed,
    lastDailyReset: result.state.lastDailyReset,
    nextVisitorAt: result.state.nextVisitorAt,
    dailyFillLobbyUses: result.state.dailyFillLobbyUses,
    tools: result.state.tools,
    underConstruction: result.state.underConstruction,
    openedFloorTypes: result.state.openedFloorTypes,
    stats: result.state.stats,
    tokens: result.state.tokens,
    businessUpgrades: result.state.businessUpgrades,
    vehicles: result.state.vehicles,
    dailyTasks: result.state.dailyTasks,
    floorStars: result.state.floorStars,
    tutorialProgress: result.state.tutorialProgress,
    tutorialTasks: result.state.tutorialTasks,
    businessmanTask: result.state.businessmanTask ?? null,
    businessmanTaskCooldownUntil: result.state.businessmanTaskCooldownUntil ?? 0,
    coinBoostPercent:   result.state.coinBoostPercent   ?? 0,
    xpBoostPercent:     result.state.xpBoostPercent     ?? 0,
    coinBoostExpiresAt: result.state.coinBoostExpiresAt ?? 0,
    xpBoostExpiresAt:   result.state.xpBoostExpiresAt   ?? 0,
    playerXp: xpResult.playerXp,
    playerLevel: xpResult.playerLevel,
    levelUpQueue: [...store.levelUpQueue, ...levelUps],
    ...(hasCategoryChanges ? { categoryProgress: newCategoryProgress } : {}),
    ...(optimisticGrants.length > 0 ? {
      achievementQueue: [...store.achievementQueue, ...optimisticGrants],
      locallyGrantedAchievements: new Set([
        ...store.locallyGrantedAchievements,
        ...optimisticGrants.map((g) => `${g.categoryKey}-${g.level}`),
      ]),
    } : {}),
  });
  Sentry.addBreadcrumb({ category: 'game.command', message: command.type, level: 'info' });
  return true;
}

function advanceOnboardingIfStep(
  ...steps: import('./onboardingStore').OnboardingStep[]
) {
  const ob = useOnboardingStore.getState();
  if (ob.isActive && ob.step !== null && (steps as string[]).includes(ob.step)) {
    ob.advance();
  }
}

export const useGameStore = create<GameStore>()((set, get) => ({
  ...createInitialState(gameConfig),
  playerLevel: 1,
  playerXp: 0,
  levelUpQueue: [],
  lastAckCursor: 0,
  stateVersion: 0,
  lastSyncAt: 0,
  insufficientResources: null,
  builderToolDrop: null,
  builderWarehouseFull: false,
  achievementQueue: [],
  locallyGrantedAchievements: new Set<string>(),
  coinBonusPercent: 0,
  xpBonusPercent: 0,
  cityMarketingBonus: 0,
  cityPrBonus: 0,
  weeklyTokenCount: 0,
  cityDeliveryBonus: 0,
  citySellBonus: 0,
  cityRevenueBonus: 0,
  cityPersonalXpBonus: 0,
  cityCityXpBonus: 0,
  cityElevatorDiamondBonus: 0,
  cityHotelBonus: 0,
  vehicles: { taxi: 0, forklift: 0, armored_truck: 0, delivery_truck: 0, bus: 0 },
  categoryProgress: {},
  failedCommandLog: [],
  pendingReferralNotifications: [],
  pendingWorkerFocus: null,
  pendingDailyLoginReward: null,
  tokenInsufficient: null,
  pendingTaskReward: null,
  pendingBusinessmanReward: null,
  pendingDeliverAll: null,
  pendingDeliveredVisitorIds: [],
  hotelFullNotice: false,
  warehouseFullNotice: false,
  warehouseFullDailyTask: null,
  pendingOpenHotel: false,
  pendingOpenWarehouse: false,
  pendingPurchaseSuccess: null,
  purchasingActive: false,
  isHydrated: false,
  activeSheetCount: 0,
  floorUpgradeModal: null,
  productionDetailModal: null,
  cityAlert: null,
  cityConfirm: null,

  exchangeGemsForCoins: (gems) => {
    executeCommand(get, set, { id: uuid(), type: 'exchange_gems', gems, timestamp: clock.now() });
  },
  buyBoost: (pkg) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'buy_boost',
      boostType: pkg.boostType,
      percent: pkg.percent,
      durationMs: pkg.durationMs,
      gemCost: pkg.gemCost,
      timestamp: clock.now(),
    });
  },
  upgradeBusinessCategory: (floorType) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'upgrade_business_category',
      floorType,
      timestamp: clock.now(),
    });
  },
  upgradeFloor: (floorId) => {
    const state = get();
    const stars = state.floorStars?.[String(floorId)] ?? 0;
    if (stars >= 5) return;

    const cost = FLOOR_UPGRADE_COSTS[stars];
    const floorConfig = gameConfig.floors.find((f) => f.id === floorId);
    const floorType = (floorConfig?.floorType ?? state.openedFloorTypes?.[String(floorId)]) as
      'green' | 'blue' | 'yellow' | 'purple' | 'red' | undefined;
    if (!floorType) return;

    if (state.gems < cost.gems) {
      state.showInsufficientResources({ currency: 'gems', need: cost.gems, have: state.gems });
      return;
    }
    const tokenBalance = state.tokens[floorType] ?? 0;
    if (tokenBalance < cost.tokens) {
      state.showTokenInsufficient({ floorType, have: tokenBalance, need: cost.tokens });
      return;
    }

    executeCommand(get, set, {
      id: uuid(),
      type: 'upgrade_floor',
      floorId,
      timestamp: clock.now(),
    });
  },
  openFloorUpgradeModal: (floorId) => set({ floorUpgradeModal: { floorId } }),
  closeFloorUpgradeModal: () => set({ floorUpgradeModal: null }),
  openProductionDetailModal: (floorId, slotIdx) =>
    set({ productionDetailModal: { floorId, slotIdx } }),
  closeProductionDetailModal: () => set({ productionDetailModal: null }),
  showCityAlert: (payload) => set({ cityAlert: payload }),
  clearCityAlert: () => set({ cityAlert: null }),
  showCityConfirm: (payload) => set({ cityConfirm: payload }),
  clearCityConfirm: () => set({ cityConfirm: null }),
  speedUpConstruction: (floorId) => {
    const state = get();
    const now = clock.now();
    const uc = state.underConstruction.find((u) => u.floorId === floorId);
    if (!uc) return;
    const timeLeft = uc.startedAt + uc.durationMs - now;
    if (timeLeft <= 0) return;

    const isOnboarding = useOnboardingStore.getState().step === 'speed_up_construction';
    const cost = isOnboarding ? 0 : Math.max(1, Math.ceil(timeLeft / 3_600_000));
    if (!isOnboarding && state.gems < cost) {
      state.showInsufficientResources({ currency: 'gems', need: cost, have: state.gems });
      return;
    }
    executeCommand(get, set, {
      id: uuid(),
      type: 'speed_up_construction',
      timestamp: now,
      floorId,
      freeSpeedup: isOnboarding || undefined,
    });
    advanceOnboardingIfStep('speed_up_construction');
  },
  speedUpDelivery: (floorId, slotIdx) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'speed_up_delivery',
      floorId,
      slotIdx,
      timestamp: clock.now(),
    });
  },

  speedupAll: () => {
    const state = get();
    const now = clock.now();
    const MS_PER_HOUR = 3_600_000;
    const slots: Array<{ floorId: number; slotIdx: number; cost: number }> = [];
    for (const floor of state.floors) {
      for (let slotIdx = 0; slotIdx < floor.productions.length; slotIdx++) {
        const prod = floor.productions[slotIdx];
        if (prod.stage !== 'DELIVERING' || !prod.typeId) continue;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) continue;
        const timeLeft = tc.deliveryDuration - (now - prod.stageStartedAt);
        if (timeLeft <= 0) continue;
        slots.push({ floorId: floor.id, slotIdx, cost: Math.max(1, Math.ceil(timeLeft / MS_PER_HOUR)) });
      }
    }
    const totalCost = slots.reduce((s, { cost }) => s + cost, 0);
    if (state.gems < totalCost) {
      state.showInsufficientResources({ currency: 'gems', need: totalCost, have: state.gems });
      return;
    }
    for (const { floorId, slotIdx } of slots) {
      executeCommand(get, set, { id: uuid(), type: 'speed_up_delivery', floorId, slotIdx, timestamp: clock.now() });
    }
  },
  showInsufficientResources: (payload) => set({ insufficientResources: payload }),
  clearInsufficientResources: () => set({ insufficientResources: null }),
  showTokenInsufficient: (payload) => set({ tokenInsufficient: payload }),
  clearTokenInsufficient: () => set({ tokenInsufficient: null }),
  setTaskReward: (payload) => set({ pendingTaskReward: payload }),
  clearTaskReward: () => set({ pendingTaskReward: null }),
  clearBusinessmanReward: () => set({ pendingBusinessmanReward: null }),
  clearPurchaseSuccess: () => set({ pendingPurchaseSuccess: null }),
  setPurchasingActive: (v) => set({ purchasingActive: v }),
  setManualPurchaseSuccess: (payload) => {
    set({ pendingPurchaseSuccess: { packName: payload.packName, price: payload.price, rewards: payload.rewards } });
  },
  setPendingDeliverAll: (summary) => set({ pendingDeliverAll: summary }),
  clearPendingDeliverAll: () => set({ pendingDeliverAll: null }),
  showHotelFullNotice: () => set({ hotelFullNotice: true }),
  dismissHotelFullNotice: () => set({ hotelFullNotice: false }),
  clearPendingOpenHotel: () => set({ pendingOpenHotel: false }),
  clearPendingOpenWarehouse: () => set({ pendingOpenWarehouse: false }),
  openSheet: () => set((s) => ({ activeSheetCount: s.activeSheetCount + 1 })),
  closeSheet: () => set((s) => ({ activeSheetCount: Math.max(0, s.activeSheetCount - 1) })),
  setPendingWorkerFocus: (workerId) => set({ pendingWorkerFocus: workerId }),
  clearPendingWorkerFocus: () => set({ pendingWorkerFocus: null }),
  setDailyLoginReward: (reward) => set({ pendingDailyLoginReward: reward }),
  dismissDailyLoginReward: () => set({ pendingDailyLoginReward: null }),
  clearBuilderToolDrop: () => set({ builderToolDrop: null }),
  clearBuilderWarehouseFull: () => set({ builderWarehouseFull: false }),

  addAchievements: (grants) => set((cur) => ({
    achievementQueue: [...cur.achievementQueue, ...grants],
  })),

  dismissAchievement: () => set((cur) => ({
    achievementQueue: cur.achievementQueue.slice(1),
  })),

  enqueueReferralNotifications: (claims, bonuses) => set((cur) => {
    const existingClaimKeys = new Set(
      cur.pendingReferralNotifications
        .filter((n): n is Extract<ReferralNotification, { type: 'claim' }> => n.type === 'claim')
        .map((n) => `${n.referralId}:${n.milestone}`),
    );
    const newNotifs: ReferralNotification[] = [
      ...claims
        .filter((c) => !existingClaimKeys.has(`${c.id}:${c.milestone}`))
        .map((c): ReferralNotification => {
          if (c.milestone === 'registered') {
            return {
              type: 'claim',
              referralId: c.id,
              referredName: c.referredName,
              milestone: 'registered',
              coins: c.coins ?? 0,
            };
          }
          return {
            type: 'claim',
            referralId: c.id,
            referredName: c.referredName,
            milestone: c.milestone as 'level10' | 'level30',
            gems: c.gems ?? 0,
          };
        }),
    ];
    if (bonuses.length > 0) {
      const names = bonuses.map((b) => b.referredName);
      const totalBonus = bonuses.reduce((sum, b) => sum + b.bonus, 0);
      newNotifs.push({ type: 'purchase_bonus', names, totalBonus });
    }
    return { pendingReferralNotifications: [...cur.pendingReferralNotifications, ...newNotifs] };
  }),

  pushReferralNotification: (notification) => set((cur) => ({
    pendingReferralNotifications: [...cur.pendingReferralNotifications, notification],
  })),

  dismissReferralNotification: () => set((cur) => ({
    pendingReferralNotifications: cur.pendingReferralNotifications.slice(1),
  })),

  reset: () => set({
    ...createInitialState(gameConfig),
    playerLevel: 1,
    playerXp: 0,
    levelUpQueue: [],
    lastAckCursor: 0,
    stateVersion: 0,
    lastSyncAt: 0,
    insufficientResources: null,
    builderToolDrop: null,
    builderWarehouseFull: false,
    achievementQueue: [],
    coinBonusPercent: 0,
    xpBonusPercent: 0,
    cityMarketingBonus: 0,
    cityPrBonus: 0,
    weeklyTokenCount: 0,
    cityDeliveryBonus: 0,
    citySellBonus: 0,
    cityRevenueBonus: 0,
    cityPersonalXpBonus: 0,
    cityCityXpBonus: 0,
    cityElevatorDiamondBonus: 0,
    cityHotelBonus: 0,
    categoryProgress: {},
    locallyGrantedAchievements: new Set<string>(),
    pendingReferralNotifications: [],
    pendingWorkerFocus: null,
    pendingDailyLoginReward: null,
    hotelFullNotice: false,
    warehouseFullNotice: false,
    warehouseFullDailyTask: null,
    pendingOpenHotel: false,
    pendingOpenWarehouse: false,
    dailyTasks: { progress: { visitorsLifted: 0, vipsLifted: 0, goodsBought: 0, residentsAdded: 0, gemsPurchased: 0, goodsCollected: 0, floorsBuilt: 0, floorsStarted: 0, residentsEvicted: 0, goodsListed: 0 }, claimed: [], doubleRewardActive: false },
    purchasingActive: false,
    isHydrated: false,
    activeSheetCount: 0,
    floorUpgradeModal: null,
    productionDetailModal: null,
    cityAlert: null,
    cityConfirm: null,
    pendingBusinessmanReward: null,
  }),

  initOnboardingProductions: () => set((cur) => {
    const step = useOnboardingStore.getState().step;
    const initFloor2 = step === 'collect_slot_1';
    const initFloor3 = step === 'collect_slot_1' || step === 'collect_slot_2';
    return {
      floors: cur.floors.map((floor) => {
        if (floor.id === 2 && initFloor2) {
          return { ...floor, productions: floor.productions.map((p, i) => i === 0 ? { ...p, stage: 'SELLING' as const, stageStartedAt: 0 } : p) };
        }
        if (floor.id === 3 && initFloor3) {
          return { ...floor, productions: floor.productions.map((p, i) => i === 0 ? { ...p, stage: 'SELLING' as const, stageStartedAt: 0 } : p) };
        }
        return floor;
      }),
    };
  }),

  buy: (floorId, slotIdx, typeId) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'buy',
      floorId,
      slotIdx,
      typeId,
      timestamp: clock.now(),
    });
    advanceOnboardingIfStep('buy_goods_1', 'buy_goods_2');
  },

  list: (floorId, slotIdx) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'list',
      floorId,
      slotIdx,
      timestamp: clock.now(),
    });
  },

  collect: (floorId, slotIdx) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'collect',
      floorId,
      slotIdx,
      timestamp: clock.now(),
    });
    advanceOnboardingIfStep('collect_slot_1', 'collect_slot_2');
  },

  assignWorker: (workerId, floorId, slotIdx) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'assign_worker',
      workerId,
      floorId,
      slotIdx,
      timestamp: clock.now(),
    });
    // Step advances in game.tsx after hotel closes (sequential flow).
  },

  fireWorker: (workerId) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'fire_worker',
      workerId,
      timestamp: clock.now(),
    });
  },

  evictWorker: (workerId) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'evict_worker',
      workerId,
      timestamp: clock.now(),
    });
  },

  evictLowLevelWorkers: () => {
    const state = get();
    if (state.gems < 1) {
      state.showInsufficientResources({ currency: 'gems', need: 1, have: state.gems });
      return;
    }
    executeCommand(get, set, { id: uuid(), type: 'evict_low_level_workers', timestamp: clock.now() });
  },

  upgradeToSpecialist: (workerId) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'upgrade_to_specialist',
      workerId,
      timestamp: clock.now(),
    });
  },

  fireAndEvictWorker: (workerId) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'fire_and_evict_worker',
      workerId,
      timestamp: clock.now(),
    });
  },

  spawnVisitor: () => {
    const state = get();
    const now = clock.now();
    // When catching up after offline time, use the scheduled spawn time as the
    // command timestamp so nextVisitorAt advances by interval from the *scheduled*
    // time, not from now — otherwise the catch-up loop exits after one spawn.
    const timestamp = (state.nextVisitorAt > 0 && state.nextVisitorAt < now)
      ? state.nextVisitorAt
      : now;
    const { role, targetFloor, isVip } = generateRandomVisitorRole({ ...state }, gameConfig, now, state.playerLevel, computeVehicleBonuses(state.vehicles).extraGemExchangeLimit + state.cityElevatorDiamondBonus);
    const { hairColor, female } = generateVisitorAppearance();
    const floorTypeKeys = Object.keys(gameConfig.floorTypes);
    const pendingFloorType = (role === 'guest' && targetFloor === 1)
      ? floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)]
      : undefined;
    executeCommand(get, set, {
      id: uuid(),
      type: 'spawn_visitor',
      visitorId: uuid(),
      timestamp,
      role,
      targetFloor,
      isVip,
      hairColor,
      female,
      pendingFloorType,
    });
  },

  spawnOnboardingVisitor: (role, targetFloor) => {
    // Clear any stale visitors so the onboarding visitor always lands at position 0.
    const cur = get();
    if (cur.lobbyVisitors.length > 0) set({ lobbyVisitors: [] });
    const { hairColor, female } = generateVisitorAppearance();
    // Onboarding visitor to floor 1 always goes to the green (pastries) floor.
    const pendingFloorType = (role === 'guest' && targetFloor === 1)
      ? 'green'
      : undefined;
    executeCommand(get, set, {
      id: uuid(),
      type: 'spawn_visitor',
      visitorId: uuid(),
      timestamp: clock.now(),
      role,
      targetFloor,
      isVip: false,
      hairColor,
      female,
      pendingFloorType,
    });
  },

  liftVisitor: () => {
    const state = get();
    const active = state.lobbyVisitors[0];
    if (!active) return;

    const now = clock.now();

    // Role and targetFloor are always assigned at spawn time
    const role = active.role ?? 'guest';
    const targetFloor = active.targetFloor ?? 1;

    executeCommand(get, set, {
      id: uuid(),
      type: 'lift_visitor',
      role,
      targetFloor,
      isVip: active.isVip,
      hairColor: active.hairColor,
      female: active.female,
      pendingFloorType: active.pendingFloorType,
      timestamp: now,
    });
  },

  collectTip: () => {
    const state = get();
    const active = state.lobbyVisitors[0];
    const role = active?.role ?? 'guest';
    const targetFloor = active?.targetFloor ?? 1;
    const isVip = active?.isVip ?? false;
    const prevVisitorCount = state.lobbyVisitors.length;

    const TOOLS: ToolKey[] = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'];

    // Worker pre-generation
    let newWorker: ReturnType<typeof generateRandomWorkers>[0] | undefined;
    let newWorkers: ReturnType<typeof generateRandomWorkers>[0][] | undefined;

    if (role === 'guest' && targetFloor === 1) {
      const hotelOccupied = state.workers.filter((w) => w.assignedFloorId === null).length;
      const effectiveHotelCap = state.hotelCapacity + state.cityHotelBonus;
      if (isVip) {
        const spotsLeft = effectiveHotelCap - hotelOccupied;
        if (spotsLeft > 0) {
          // Random colors for VIP batch — no floor type override so workers are diverse
          newWorkers = Array.from({ length: spotsLeft }, () =>
            generateRandomWorkers(1, gameConfig)[0],
          );
        }
      } else if (hotelOccupied < effectiveHotelCap) {
        const pendingFloorType = active?.pendingFloorType;
        let maxBizIdx: number | undefined;
        if (pendingFloorType && gameConfig.floorTypes[pendingFloorType]) {
          const builtCount = getBuiltFloorCountForType(pendingFloorType, state.floors, state.openedFloorTypes ?? {}, gameConfig);
          maxBizIdx = Math.min(builtCount + WORKER_LOOKAHEAD - 1, gameConfig.floorTypes[pendingFloorType].businesses.length - 1);
        }
        const generated = generateRandomWorkers(1, gameConfig, undefined, pendingFloorType, maxBizIdx)[0];
        const isOnboarding = useOnboardingStore.getState().isActive;
        const workerBase = (isOnboarding && pendingFloorType === 'green')
          ? { ...generated, dreamJob: 'pastries' }
          : generated;
        // Worker gender matches visitor appearance shown in elevator
        newWorker = { ...workerBase, female: active?.female ?? generated.female };
      }
    }

    // Builder tool pre-generation
    let builderTool: ToolKey | undefined;
    let builderTools: ToolKey[] | undefined;

    const toolsCountBefore = role === 'builder'
      ? Object.values(state.tools ?? {}).reduce<number>((s, v) => s + (v ?? 0), 0)
      : 0;

    if (role === 'builder') {
      if (isVip) {
        const isUnderConstruction = state.underConstruction.some((uc) => uc.floorId === targetFloor);
        builderTools = isUnderConstruction
          ? []   // completing construction — no tools
          : [TOOLS[Math.floor(Math.random() * TOOLS.length)], TOOLS[Math.floor(Math.random() * TOOLS.length)]];
      } else {
        builderTool = TOOLS[Math.floor(Math.random() * TOOLS.length)];
      }
    }

    // Businessman task pre-generation: generate task when gems are exhausted and no task exists
    let preGeneratedBusinessmanTask: import('../../shared/types').BusinessmanTask | undefined;
    if (role === 'businessman') {
      const vehicleBonuses = computeVehicleBonuses(state.vehicles);
      const gemLimit = gameConfig.lobbyConfig.dailyGemLimitBase + state.playerLevel
        + (vehicleBonuses.extraGemExchangeLimit ?? 0) + state.cityElevatorDiamondBonus;
      const gemsRemaining = gemLimit - state.dailyGemsCollected;
      if (gemsRemaining <= 0 && !state.businessmanTask && clock.now() >= (state.businessmanTaskCooldownUntil ?? 0)) {
        preGeneratedBusinessmanTask = generateBusinessmanTask(state.playerLevel, state.floors.length, Math.random);
      }
    }

    executeCommand(get, set, {
      id: uuid(),
      type: 'collect_tip',
      timestamp: clock.now(),
      visitorId: active?.id,
      newWorker,
      newWorkers,
      builderTool,
      builderTools,
      businessmanTask: preGeneratedBusinessmanTask,
    });
    advanceOnboardingIfStep('deliver_visitor');

    const visitorLeft = get().lobbyVisitors.length < prevVisitorCount;

    if (role === 'builder' && visitorLeft) {
      const toolsCountAfter = Object.values(get().tools ?? {}).reduce<number>((s, v) => s + (v ?? 0), 0);
      const expectedTools = builderTools?.length ?? (builderTool ? 1 : 0);
      if (expectedTools > 0 && toolsCountAfter <= toolsCountBefore) {
        // Warehouse was full — tool(s) not added; inner lobby popup handles notification
        set({ builderWarehouseFull: true });
      } else {
        // Builder tool drop popup (show first tool for VIP non-construction builders)
        const droppedTool = builderTools?.[0] ?? builderTool;
        if (droppedTool) set({ builderToolDrop: droppedTool });
      }
    }
  },

  acceptBusinessmanTask: () => {
    executeCommand(get, set, { id: uuid(), type: 'accept_businessman_task', timestamp: clock.now() });
  },
  cancelBusinessmanTask: () => {
    executeCommand(get, set, { id: uuid(), type: 'cancel_businessman_task', timestamp: clock.now() });
  },
  claimBusinessmanTask: () => {
    const task = get().businessmanTask;
    const success = executeCommand(get, set, { id: uuid(), type: 'claim_businessman_task', timestamp: clock.now() });
    if (success && task?.status === 'active') {
      // Show reward modal only for real claims (not stale clears which set no cooldown)
      const cooldownSet = (get().businessmanTaskCooldownUntil ?? 0) > clock.now();
      if (cooldownSet) {
        set({ pendingBusinessmanReward: { taskType: task.taskType, threshold: task.threshold, reward: task.reward } });
      }
    }
  },

  deliverAll: () => {
    const state = get();
    const now = clock.now();
    const TOOLS: ToolKey[] = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'];

    // Resolve role/floor for each visitor from current state
    const resolvedVisitors = state.lobbyVisitors.map((v) => {
      if (v.role != null && v.targetFloor != null) {
        return { role: v.role, isVip: v.isVip, targetFloor: v.targetFloor, pendingFloorType: v.pendingFloorType, female: v.female };
      }
      const { role, targetFloor, isVip } = generateRandomVisitorRole({ ...state }, gameConfig, now, state.playerLevel, computeVehicleBonuses(state.vehicles).extraGemExchangeLimit + state.cityElevatorDiamondBonus);
      const { hairColor, female } = generateVisitorAppearance();
      const floorTypeKeys = Object.keys(gameConfig.floorTypes);
      const pendingFloorType = (role === 'guest' && targetFloor === 1)
        ? floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)]
        : undefined;
      return { role, isVip, targetFloor, pendingFloorType, hairColor, female };
    });

    // Builder tools: 1 per regular builder, 2 per VIP builder (engine ignores if completing construction)
    const builderTools: ToolKey[] = [];
    for (const resolved of resolvedVisitors) {
      const isBuilder = resolved.role === 'builder';
      if (isBuilder) {
        const count = (resolved.isVip ?? false) ? 2 : 1;
        for (let i = 0; i < count; i++) {
          builderTools.push(TOOLS[Math.floor(Math.random() * TOOLS.length)]);
        }
      }
    }

    // Pre-generate workers for each guest heading to floor 1 so the server uses
    // the same worker IDs instead of generating its own (which would cause mismatch
    // on reconcile, resulting in "Worker not found" and incorrect over-capacity display).
    let hotelOccupied = state.workers.filter((w) => w.assignedFloorId === null).length;
    const preGeneratedWorkers: ReturnType<typeof generateRandomWorkers>[0][] = [];
    const vipGuestWorkerBatches: ReturnType<typeof generateRandomWorkers>[0][][] = [];

    for (const resolved of resolvedVisitors) {
      const isGuestAtFloor1 = resolved.role === 'guest' && resolved.targetFloor === 1;
      if (!isGuestAtFloor1) continue;

      const pendingFloorType = resolved.pendingFloorType;
      let maxBizIdx: number | undefined;
      if (pendingFloorType && gameConfig.floorTypes[pendingFloorType]) {
        const builtCount = getBuiltFloorCountForType(pendingFloorType, state.floors, state.openedFloorTypes ?? {}, gameConfig);
        maxBizIdx = Math.min(builtCount + WORKER_LOOKAHEAD - 1, gameConfig.floorTypes[pendingFloorType].businesses.length - 1);
      }

      const effectiveHotelCapDeliverAll = state.hotelCapacity + state.cityHotelBonus;
      if (resolved.isVip ?? false) {
        const spotsLeft = effectiveHotelCapDeliverAll - hotelOccupied;
        const floorTypeKeys = Object.keys(gameConfig.floorTypes);
        const batch: ReturnType<typeof generateRandomWorkers>[0][] = [];
        for (let i = 0; i < spotsLeft; i++) {
          const randomFloorType = floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)];
          const ftCfg = gameConfig.floorTypes[randomFloorType];
          const builtCnt = getBuiltFloorCountForType(randomFloorType, state.floors, state.openedFloorTypes ?? {}, gameConfig);
          const randomMaxBizIdx = Math.min(builtCnt + WORKER_LOOKAHEAD - 1, ftCfg.businesses.length - 1);
          batch.push(generateRandomWorkers(1, gameConfig, undefined, randomFloorType, randomMaxBizIdx)[0]);
          hotelOccupied++;
        }
        vipGuestWorkerBatches.push(batch);
      } else if (hotelOccupied < effectiveHotelCapDeliverAll) {
        preGeneratedWorkers.push(generateRandomWorkers(1, gameConfig, undefined, pendingFloorType, maxBizIdx)[0]);
        hotelOccupied++;
      }
    }

    // Businessman task pre-generation: simulate gem collection across this delivery
    // to detect when the limit is hit mid-round (second businessman triggers task)
    let preGeneratedBusinessmanTaskDeliverAll: import('../../shared/types').BusinessmanTask | undefined;
    if (!state.businessmanTask && now >= (state.businessmanTaskCooldownUntil ?? 0)) {
      const vehicleBonuses = computeVehicleBonuses(state.vehicles);
      const gemLimit = gameConfig.lobbyConfig.dailyGemLimitBase + state.playerLevel
        + (vehicleBonuses.extraGemExchangeLimit ?? 0) + state.cityElevatorDiamondBonus;
      let simGems = state.dailyGemsCollected;
      for (const resolved of resolvedVisitors) {
        if (resolved.role === 'businessman') {
          if (simGems < gemLimit) {
            simGems++;
          } else {
            preGeneratedBusinessmanTaskDeliverAll = generateBusinessmanTask(state.playerLevel, state.floors.length, Math.random);
            break;
          }
        }
      }
    }

    const visitorIdsToTrack = state.lobbyVisitors.map((v) => v.id);
    executeCommand(get, set, {
      id: uuid(),
      type: 'deliver_all',
      timestamp: now,
      resolvedVisitors,
      builderTools,
      deliveredVisitorIds: visitorIdsToTrack,
      ...(preGeneratedWorkers.length > 0 && { preGeneratedWorkers }),
      ...(vipGuestWorkerBatches.length > 0 && { vipGuestWorkerBatches }),
      ...(preGeneratedBusinessmanTaskDeliverAll && { businessmanTask: preGeneratedBusinessmanTaskDeliverAll }),
    });
    if (visitorIdsToTrack.length > 0) {
      set((cur) => ({
        pendingDeliveredVisitorIds: [...new Set([...cur.pendingDeliveredVisitorIds, ...visitorIdsToTrack])],
      }));
    }

    const summary = computeDeliverAllSummary(
      resolvedVisitors.map((r, i) => ({ ...state.lobbyVisitors[i], ...r })),
      state.elevatorLevel,
      state.dailyGemsCollected,
      state.playerLevel,
      state.workers.filter((w) => w.assignedFloorId === null).length,
      state.hotelCapacity + state.cityHotelBonus,
      computeVehicleBonuses(state.vehicles).extraGemExchangeLimit + state.cityElevatorDiamondBonus,
    );
    set({ pendingDeliverAll: summary });
  },

  collectAll: () => {
    const state = get();
    if (state.gems < 1) {
      state.showInsufficientResources({ currency: 'gems', need: 1, have: state.gems });
      return;
    }
    executeCommand(get, set, { id: uuid(), type: 'collect_all', timestamp: clock.now() });
  },

  listAll: () => {
    const state = get();
    if (state.gems < 1) {
      state.showInsufficientResources({ currency: 'gems', need: 1, have: state.gems });
      return;
    }
    executeCommand(get, set, { id: uuid(), type: 'list_all', timestamp: clock.now() });
  },

  buyAll: () => {
    const state = get();
    if (state.gems < 1) {
      state.showInsufficientResources({ currency: 'gems', need: 1, have: state.gems });
      return;
    }
    executeCommand(get, set, { id: uuid(), type: 'buy_all', timestamp: clock.now() });
  },

  fillLobby: () => {
    const state = get();
    const slotsToFill = state.lobbyCapacity + computeVehicleBonuses(state.vehicles).extraLobbyCapacity - state.lobbyVisitors.length;
    const now = clock.now();
    const cost = getFillLobbyCost(state.dailyFillLobbyUses);
    if (state.gems < cost) {
      state.showInsufficientResources({ currency: 'gems', need: cost, have: state.gems });
      return;
    }
    const floorTypeKeys = Object.keys(gameConfig.floorTypes);
    const visitors = Array.from({ length: slotsToFill }, () => {
      const { role, targetFloor, isVip } = generateRandomVisitorRole({ ...state }, gameConfig, now, state.playerLevel, computeVehicleBonuses(state.vehicles).extraGemExchangeLimit + state.cityElevatorDiamondBonus);
      const { hairColor, female } = generateVisitorAppearance();
      const pendingFloorType = (role === 'guest' && targetFloor === 1)
        ? floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)]
        : undefined;
      return { visitorId: uuid(), role, targetFloor, isVip, hairColor, female, pendingFloorType };
    });
    executeCommand(get, set, {
      id: uuid(),
      type: 'fill_lobby',
      timestamp: now,
      visitors,
    });
  },

  fillAndDeliverX5: (roundCount = 5) => {
    const state = get();
    if (state.lobbyVisitors.length > 0) return;

    const now = clock.now();
    const cost = (getFillLobbyCost(state.dailyFillLobbyUses) + 1) * roundCount;
    if (state.gems < cost) {
      state.showInsufficientResources({ currency: 'gems', need: cost, have: state.gems });
      return;
    }

    const TOOLS: ToolKey[] = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'];
    const floorTypeKeys = Object.keys(gameConfig.floorTypes);
    const vehicleBonuses = computeVehicleBonuses(state.vehicles);
    const effectiveCapacity = state.lobbyCapacity + vehicleBonuses.extraLobbyCapacity;
    const extraGemExchangeLimit = vehicleBonuses.extraGemExchangeLimit + state.cityElevatorDiamondBonus;
    const effectiveHotelCap = state.hotelCapacity + state.cityHotelBonus;

    // Track occupancy + gem collection across rounds to generate correct per-round data
    let hotelOccupied = state.workers.filter((w) => w.assignedFloorId === null).length;
    const gemLimit = gameConfig.lobbyConfig.dailyGemLimitBase + state.playerLevel + extraGemExchangeLimit;
    let simDailyGemsCollected = state.dailyGemsCollected;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rounds: any[] = [];

    // All visitors across all rounds for the summary
    const allVisitorsForSummary: Visitor[] = [];

    for (let roundIdx = 0; roundIdx < roundCount; roundIdx++) {
      const visitors = Array.from({ length: effectiveCapacity }, () => {
        const { role, targetFloor, isVip } = generateRandomVisitorRole({ ...state, dailyGemsCollected: simDailyGemsCollected }, gameConfig, now, state.playerLevel, extraGemExchangeLimit);
        const { hairColor, female } = generateVisitorAppearance();
        const pendingFloorType = (role === 'guest' && targetFloor === 1)
          ? floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)]
          : undefined;
        return { visitorId: uuid(), role, targetFloor, isVip, hairColor, female, pendingFloorType };
      });

      const resolvedVisitors = visitors.map((v) => ({
        role: v.role as string,
        isVip: v.isVip,
        targetFloor: v.targetFloor!,
        pendingFloorType: v.pendingFloorType,
        hairColor: v.hairColor,
        female: v.female,
      }));

      // Builder tools
      const builderTools: ToolKey[] = [];
      for (const resolved of resolvedVisitors) {
        if (resolved.role === 'builder') {
          const count = (resolved.isVip ?? false) ? 2 : 1;
          for (let i = 0; i < count; i++) {
            builderTools.push(TOOLS[Math.floor(Math.random() * TOOLS.length)]);
          }
        }
      }

      // Pre-generate workers, tracking hotel occupancy across rounds
      const preGeneratedWorkers: ReturnType<typeof generateRandomWorkers>[0][] = [];
      const vipGuestWorkerBatches: ReturnType<typeof generateRandomWorkers>[0][][] = [];

      for (const resolved of resolvedVisitors) {
        const isGuestAtFloor1 = resolved.role === 'guest' && resolved.targetFloor === 1;
        if (!isGuestAtFloor1) continue;

        const pendingFloorType = resolved.pendingFloorType;
        let maxBizIdx: number | undefined;
        if (pendingFloorType && gameConfig.floorTypes[pendingFloorType]) {
          const builtCount = getBuiltFloorCountForType(pendingFloorType, state.floors, state.openedFloorTypes ?? {}, gameConfig);
          maxBizIdx = Math.min(builtCount + WORKER_LOOKAHEAD - 1, gameConfig.floorTypes[pendingFloorType].businesses.length - 1);
        }

        if (resolved.isVip ?? false) {
          const spotsLeft = effectiveHotelCap - hotelOccupied;
          const batch: ReturnType<typeof generateRandomWorkers>[0][] = [];
          for (let i = 0; i < spotsLeft; i++) {
            const randomFloorType = floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)];
            const ftCfg = gameConfig.floorTypes[randomFloorType];
            const builtCnt = getBuiltFloorCountForType(randomFloorType, state.floors, state.openedFloorTypes ?? {}, gameConfig);
            const randomMaxBizIdx = Math.min(builtCnt + WORKER_LOOKAHEAD - 1, ftCfg.businesses.length - 1);
            batch.push(generateRandomWorkers(1, gameConfig, undefined, randomFloorType, randomMaxBizIdx)[0]);
            hotelOccupied++;
          }
          vipGuestWorkerBatches.push(batch);
        } else if (hotelOccupied < effectiveHotelCap) {
          preGeneratedWorkers.push(generateRandomWorkers(1, gameConfig, undefined, pendingFloorType, maxBizIdx)[0]);
          hotelOccupied++;
        }
      }

      // Track gem collection for next round's role generation
      for (const resolved of resolvedVisitors) {
        if (resolved.role === 'businessman') {
          if (simDailyGemsCollected < gemLimit) {
            simDailyGemsCollected++;
          }
        }
      }

      rounds.push({ visitors, resolvedVisitors, builderTools, preGeneratedWorkers, vipGuestWorkerBatches });

      for (const v of visitors) {
        allVisitorsForSummary.push({
          id: v.visitorId,
          role: v.role as any,
          targetFloor: v.targetFloor,
          isVip: v.isVip,
          female: v.female,
          hairColor: v.hairColor,
          pendingFloorType: v.pendingFloorType,
        });
      }
    }

    // Generate businessman task if gem limit is exhausted and a businessman appears in any round
    let preGeneratedBusinessmanTask5x: import('../../shared/types').BusinessmanTask | undefined;
    if (!state.businessmanTask && simDailyGemsCollected >= gemLimit && now >= (state.businessmanTaskCooldownUntil ?? 0)) {
      const hasBusinessman = rounds.some((r) => r.resolvedVisitors.some((v: { role: string }) => v.role === 'businessman'));
      if (hasBusinessman) {
        preGeneratedBusinessmanTask5x = generateBusinessmanTask(state.playerLevel, state.floors.length, Math.random);
      }
    }

    executeCommand(get, set, {
      id: uuid(),
      type: 'fill_and_deliver_5x',
      timestamp: now,
      rounds,
      ...(preGeneratedBusinessmanTask5x && { businessmanTask: preGeneratedBusinessmanTask5x }),
    });

    const summary = computeDeliverAllSummary(
      allVisitorsForSummary,
      state.elevatorLevel,
      state.dailyGemsCollected,
      state.playerLevel,
      state.workers.filter((w) => w.assignedFloorId === null).length,
      effectiveHotelCap,
      extraGemExchangeLimit,
    );
    set({ pendingDeliverAll: summary });
  },

  fillLobbyOnboarding: () => {
    const now = clock.now();
    const floorTypeKeys = Object.keys(gameConfig.floorTypes);
    // Fill each empty slot with an individual spawn_visitor command.
    let cur = get();
    while (cur.lobbyVisitors.length < cur.lobbyCapacity + computeVehicleBonuses(cur.vehicles).extraLobbyCapacity) {
      const { role, targetFloor, isVip } = generateRandomVisitorRole({ ...cur }, gameConfig, now, cur.playerLevel, computeVehicleBonuses(cur.vehicles).extraGemExchangeLimit + cur.cityElevatorDiamondBonus);
      const { hairColor, female } = generateVisitorAppearance();
      const pendingFloorType = (role === 'guest' && targetFloor === 1)
        ? floorTypeKeys[Math.floor(Math.random() * floorTypeKeys.length)]
        : undefined;
      executeCommand(get, set, {
        id: uuid(),
        type: 'spawn_visitor',
        visitorId: uuid(),
        timestamp: now,
        role,
        targetFloor,
        isVip,
        hairColor,
        female,
        pendingFloorType,
      });
      cur = get();
    }
  },

  upgradeElevator: () => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'upgrade_elevator',
      timestamp: clock.now(),
    });
  },

  buyAllDailyGems: () => {
    const state = get();
    const now = clock.now();
    const resetPending = state.lastDailyReset > 0 && now >= state.lastDailyReset + 24 * 60 * 60 * 1000;
    const effectiveDailyGemsCollected = resetPending ? 0 : state.dailyGemsCollected;
    const gemLimit = gameConfig.lobbyConfig.dailyGemLimitBase + state.playerLevel + computeVehicleBonuses(state.vehicles).extraGemExchangeLimit + state.cityElevatorDiamondBonus;
    const gemsRemaining = gemLimit - effectiveDailyGemsCollected;
    if (gemsRemaining <= 0) return;
    const cost = calculateBuyDailyGemsCost(gemsRemaining, state.playerLevel);
    if (state.balance < cost) {
      state.showInsufficientResources({ currency: 'coins', need: cost, have: state.balance });
      return;
    }
    executeCommand(get, set, {
      id: uuid(),
      type: 'buy_daily_gems',
      timestamp: clock.now(),
    });
  },

  upgradeLobby: () => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'upgrade_lobby',
      timestamp: clock.now(),
    });
  },

  upgradeWarehouse: () => {
    const state = get();
    const nextLevel = (state.warehouseLevel ?? 0) + 1;
    const cost = WAREHOUSE_UPGRADE_COSTS[nextLevel];
    if (cost) {
      if (cost.currency === 'coins' && state.balance < cost.amount) {
        state.showInsufficientResources({ currency: 'coins', need: cost.amount, have: state.balance });
        return;
      }
      if (cost.currency === 'gems' && state.gems < cost.amount) {
        state.showInsufficientResources({ currency: 'gems', need: cost.amount, have: state.gems });
        return;
      }
    }
    executeCommand(get, set, {
      id: uuid(),
      type: 'upgrade_warehouse',
      timestamp: clock.now(),
    });
  },

  dismissWarehouseFullNotice: () => set({ warehouseFullNotice: false, warehouseFullDailyTask: null }),
  dismissWarehouseFullDailyTask: () => set({ warehouseFullDailyTask: null }),

  expandHotel: () => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'expand_hotel',
      timestamp: clock.now(),
    });
  },

  claimDailyReward: (stage: 1 | 2) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'claim_daily_reward',
      stage,
      timestamp: clock.now(),
    });
  },

  claimDailyTask: (taskKey, taskTitle) => {
    const COLORS = ['green', 'blue', 'yellow', 'purple', 'red'] as const;
    const MATERIAL_TYPES = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'] as const;
    const taskConfig = DAILY_TASKS.find((t) => t.key === taskKey);
    if (!taskConfig) return;
    const state = get();
    const tokenColor = COLORS[Math.floor(Math.random() * COLORS.length)];
    const materialType = taskConfig.rewards.hasMaterials
      ? (state.dailyTasks.dailyMaterialType ?? MATERIAL_TYPES[Math.floor(Math.random() * MATERIAL_TYPES.length)])
      : undefined;
    const multiplier = getCoinMultiplier(state.playerLevel);
    const doubleMultiplier = state.dailyTasks.doubleRewardActive ? 2 : 1;
    const timestamp = clock.now();
    const dateStr = new Date(timestamp).toISOString().slice(0, 10);
    const tokenCount = getDailyTokenCount(taskKey, dateStr) * doubleMultiplier;
    const coins = taskConfig.rewards.baseCoins * multiplier * doubleMultiplier;
    const matCount = taskConfig.rewards.hasMaterials
      ? getMaterialCount(state.playerLevel) * doubleMultiplier
      : undefined;
    const ok = executeCommand(get, set, {
      id: uuid(),
      type: 'claim_daily_task',
      taskKey,
      tokenColor,
      materialType,
      timestamp,
    });
    if (ok) {
      set({
        pendingTaskReward: { taskTitle, coins, gems: taskConfig.rewards.gems, tokenCount, tokenColor, matCount, materialType },
        weeklyTokenCount: get().weeklyTokenCount + tokenCount,
      });
    } else if (taskConfig.rewards.hasMaterials && get().warehouseFullNotice) {
      set({ warehouseFullDailyTask: { taskKey, taskTitle } });
    }
  },

  claimDailyTaskWithoutMaterials: () => {
    const pending = get().warehouseFullDailyTask;
    if (!pending) return;
    const { taskKey, taskTitle } = pending;
    set({ warehouseFullNotice: false, warehouseFullDailyTask: null });
    const COLORS = ['green', 'blue', 'yellow', 'purple', 'red'] as const;
    const taskConfig = DAILY_TASKS.find((t) => t.key === taskKey);
    if (!taskConfig) return;
    const state = get();
    const tokenColor = COLORS[Math.floor(Math.random() * COLORS.length)];
    const multiplier = getCoinMultiplier(state.playerLevel);
    const doubleMultiplier = state.dailyTasks.doubleRewardActive ? 2 : 1;
    const timestamp = clock.now();
    const dateStr = new Date(timestamp).toISOString().slice(0, 10);
    const tokenCount = getDailyTokenCount(taskKey, dateStr) * doubleMultiplier;
    const coins = taskConfig.rewards.baseCoins * multiplier * doubleMultiplier;
    const ok = executeCommand(get, set, {
      id: uuid(),
      type: 'claim_daily_task',
      taskKey,
      tokenColor,
      materialType: undefined,
      timestamp,
    });
    if (ok) {
      set({
        pendingTaskReward: { taskTitle, coins, gems: taskConfig.rewards.gems, tokenCount, tokenColor, matCount: undefined, materialType: undefined },
        weeklyTokenCount: get().weeklyTokenCount + tokenCount,
      });
    }
  },

  claimTutorialTask: (taskIndex) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'claim_tutorial_task',
      taskIndex,
      timestamp: clock.now(),
    });
  },

  claimTutorialFinal: () => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'claim_tutorial_final',
      timestamp: clock.now(),
    });
  },

  recordInviteSent: () => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'record_invite_sent',
      timestamp: clock.now(),
    });
  },

  dismissLevelUp: () => {
    set((state) => ({ levelUpQueue: state.levelUpQueue.slice(1) }));
  },

  setToolInventory: (tools) => set((cur) => ({ tools: { ...cur.tools, ...tools } })),

  setLastSyncAt: (ts) => set({ lastSyncAt: ts }),

  hydrate: (state) => set({
    isHydrated: true,
    balance: state.balance,
    gems: state.gems ?? 20,
    floors: state.floors,
    commandQueue: state.commandQueue,
    workers: state.workers ?? [],
    hotelCapacity: state.hotelCapacity ?? 10,
    lobbyVisitors: state.lobbyVisitors ?? [],
    lobbyCapacity: state.lobbyCapacity ?? 10,
    elevatorLevel: state.elevatorLevel ?? 1,
    warehouseLevel: state.warehouseLevel ?? 0,
    elevatorFloor: state.elevatorFloor ?? 0,
    dailyTips: state.dailyTips ?? 0,
    dailyGemsCollected: state.dailyGemsCollected ?? 0,
    dailyTipsStage1Claimed: state.dailyTipsStage1Claimed ?? state.dailyTipsRewardClaimed ?? false,
    dailyTipsStage2Claimed: state.dailyTipsStage2Claimed ?? false,
    lastDailyReset: state.lastDailyReset ?? 0,
    nextVisitorAt: state.nextVisitorAt ?? 0,
    dailyFillLobbyUses: state.dailyFillLobbyUses ?? 0,
    lastAckCursor: state.lastAckCursor ?? 0,
    stateVersion: state.stateVersion ?? 0,
    playerLevel: state.playerLevel ?? 1,
    playerXp: state.playerXp ?? 0,
    tools: state.tools ?? { briks: 1, glass: 1, nails: 1, screw: 1, wood: 1, cement: 1 },
    underConstruction: state.underConstruction ?? [],
    openedFloorTypes: state.openedFloorTypes ?? {},
    stats: state.stats ?? { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0 },
    achievementQueue: state.achievementQueue ?? [],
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
    dailyTasks: state.dailyTasks ?? { progress: { visitorsLifted: 0, vipsLifted: 0, goodsBought: 0, residentsAdded: 0, gemsPurchased: 0, goodsCollected: 0, floorsBuilt: 0, floorsStarted: 0, residentsEvicted: 0, goodsListed: 0 }, claimed: [], doubleRewardActive: false },
    floorStars: state.floorStars ?? {},
    tutorialProgress: state.tutorialProgress ?? { coinsCollected: 0, visitorsLifted: 0, workersHired: 0, floorsBuilt: 0, dailyTasksClaimed: 0, elevatorUpgraded: 0, lobbyUpgraded: 0, floorUpgraded: 0, inviteSent: 0, businessUpgraded: 0 },
    tutorialTasks: state.tutorialTasks ?? { currentIndex: 0, snapshot: {}, claimedFinal: false },
    businessmanTask: state.businessmanTask ?? null,
    businessmanTaskCooldownUntil: state.businessmanTaskCooldownUntil ?? 0,
  }),

  reconcile: (serverState, newVersion, ackCursor, acceptedIds, sentIds, playerLevel, playerXp, failedIds = new Set<string>()) => set((cur) => {
    // Commands that remain pending after this reconcile: already-queued commands minus
    // those the server confirmed as accepted.  Rejected offline commands stay in the queue
    // so they are automatically retried on the next sync cycle.
    const pendingQueue = cur.commandQueue.filter((cmd) => {
      if (acceptedIds.has(cmd.id)) return false;
      // Visitor-session commands from before the daily reset can never succeed
      // (lobby is cleared on reset). Drop them to prevent permanent queue bloat.
      if (
        (cmd.type === 'lift_visitor' || cmd.type === 'collect_tip' || cmd.type === 'spawn_visitor') &&
        cmd.timestamp < serverState.lastDailyReset
      ) return false;
      return true;
    });

    // deliver_all commands that were just acked by the server this cycle but FAILED —
    // the server rejected them (e.g. not enough gems / no visitors) and returned the
    // pre-delivery state.  We re-apply their optimistic effects so the lobby stays
    // empty and hotel workers don't vanish until the user explicitly retries.
    const failedDeliverAlls = cur.commandQueue.filter(
      (cmd) => cmd.type === 'deliver_all' && failedIds.has(cmd.id),
    ) as Extract<Command, { type: 'deliver_all' }>[];

    const workers = (() => {
      // Re-apply pending worker commands over server state to preserve optimistic effects.
      // Without this, a stale sync response (stateVersion bumped by lobby visitors while
      // a hire was in-flight) triggers a reconcile that rolls back the optimistic hire,
      // causing the "better candidate" badge to flicker incorrectly.
      // Also re-apply failed deliver_all commands to preserve optimistic hotel workers.
      const pendingWorkerCmds = [
        ...pendingQueue.filter(
          (cmd) => cmd.type === 'assign_worker' || cmd.type === 'fire_worker' ||
            cmd.type === 'evict_worker' || cmd.type === 'fire_and_evict_worker' ||
            cmd.type === 'evict_low_level_workers' || cmd.type === 'upgrade_to_specialist' ||
            cmd.type === 'deliver_all',
        ),
        ...failedDeliverAlls,
      ];
      if (pendingWorkerCmds.length === 0) return serverState.workers;
      let workers = serverState.workers;
      let floors = serverState.floors;
      for (const cmd of pendingWorkerCmds) {
        const result = processCommand(
          { ...serverState, workers, floors, commandQueue: [] },
          cmd, gameConfig, cmd.timestamp,
        );
        if (result.success) {
          workers = result.state.workers;
          floors = result.state.floors;
        }
      }
      // Guard against over-capacity: server may have generated workers to fill hotel
      // slots it thought were free (visitor lifts run before the fire_worker commands
      // reach the server). Re-applying those fires above can push unemployed count
      // above hotelCapacity. Trim excess server-generated workers (those absent from
      // the pre-reconcile local state) so the occupancy display stays within bounds.
      const cap = serverState.hotelCapacity;
      const unemployed = workers.filter((w) => w.assignedFloorId === null);
      if (unemployed.length > cap) {
        const localIds = new Set(cur.workers.map((w) => w.id));
        const assigned = workers.filter((w) => w.assignedFloorId !== null);
        const localUnemployed = unemployed.filter((w) => localIds.has(w.id));
        const serverNew = unemployed.filter((w) => !localIds.has(w.id));
        const keepCount = Math.max(0, cap - localUnemployed.length);
        workers = [...localUnemployed, ...serverNew.slice(0, keepCount), ...assigned];
      }
      return workers;
    })();

    // Floors with a pending open_floor in the queue (not yet confirmed by server).
    // This covers both truly-unsent commands AND sent-but-rejected commands that we
    // kept in the queue for retry — the user already sees the floor as open locally,
    // so we preserve that state until the server confirms or definitively rejects it.
    const pendingOpenFloorIds = new Set<number>(
      pendingQueue
        .filter((cmd) => cmd.type === 'open_floor')
        .map((cmd) => (cmd as Extract<Command, { type: 'open_floor' }>).floorId),
    );

    const tools = (() => {
      // Start from server-confirmed tools, then re-apply any pending shop_purchase
      // effects that the server hasn't confirmed yet (e.g. a purchase that was
      // rejected alongside a failed open_floor — the purchase stays in the retry
      // queue and its optimistic tool bonus must remain visible to the player).
      let t = serverState.tools ?? cur.tools ?? { briks: 0, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 };
      for (const cmd of pendingQueue) {
        if (cmd.type === 'shop_purchase') {
          const sp = cmd as Extract<Command, { type: 'shop_purchase' }>;
          t = {
            briks:  (t.briks  ?? 0) + (sp.tools.briks  ?? 0),
            glass:  (t.glass  ?? 0) + (sp.tools.glass  ?? 0),
            nails:  (t.nails  ?? 0) + (sp.tools.nails  ?? 0),
            screw:  (t.screw  ?? 0) + (sp.tools.screw  ?? 0),
            wood:   (t.wood   ?? 0) + (sp.tools.wood   ?? 0),
            cement: (t.cement ?? 0) + (sp.tools.cement ?? 0),
          };
        }
      }
      return t;
    })();

    // Build the set of visitor IDs that were explicitly delivered so they can be
    // stripped from the client's current lobby during this reconcile.
    const deliveredVisitorIds = new Set<string>([
      ...pendingQueue
        .filter((cmd) => cmd.type === 'deliver_all')
        .flatMap((cmd) => (cmd as Extract<Command, { type: 'deliver_all' }>).deliveredVisitorIds ?? []),
      ...failedDeliverAlls
        .flatMap((cmd) => cmd.deliveredVisitorIds ?? []),
      ...pendingQueue
        .filter((cmd) => cmd.type === 'collect_tip')
        .map((cmd) => (cmd as Extract<Command, { type: 'collect_tip' }>).visitorId)
        .filter((id): id is string => id != null),
      // Persistent IDs that survived a clearAckedCommands cycle (deliver_all was
      // pruned from the queue before the server bumped stateVersion).
      ...cur.pendingDeliveredVisitorIds,
    ]);
    // Lobby visitors are entirely client-managed: the client generates spawn_visitor
    // commands and tracks visitors locally. The server processes those commands for
    // collect_tip/deliver_all validation, but its lobbyVisitors snapshot is always
    // behind the client's optimistic state. Using it as the reconcile baseline causes
    // "ghost" visitors to reappear after delivery. Instead, keep the client's current
    // lobby and only strip out visitors that were explicitly delivered.
    const nextPendingDeliveredVisitorIds = cur.pendingDeliveredVisitorIds.filter(
      (id) => serverState.lobbyVisitors.some((sv) => sv.id === id),
    );
    const lobbyVisitors = cur.lobbyVisitors.filter(
      (lv) => !deliveredVisitorIds.has(lv.id),
    );

    return {
      isHydrated: true,
      balance: serverState.balance,
      gems: serverState.gems,
      workers,
      hotelCapacity: serverState.hotelCapacity + pendingQueue.filter(
        (cmd) => cmd.type === 'expand_hotel',
      ).length,
      lobbyVisitors,
      lobbyCapacity: serverState.lobbyCapacity,
      elevatorLevel: serverState.elevatorLevel,
      warehouseLevel: serverState.warehouseLevel ?? 0,
      elevatorFloor: serverState.elevatorFloor,
      dailyTips: serverState.dailyTips,
      dailyGemsCollected: serverState.dailyGemsCollected,
      dailyTipsStage1Claimed: serverState.dailyTipsStage1Claimed ?? (serverState as any).dailyTipsRewardClaimed ?? false,
      dailyTipsStage2Claimed: serverState.dailyTipsStage2Claimed ?? false,
      lastDailyReset: serverState.lastDailyReset,
      // Keep the client's nextVisitorAt: it reflects spawn_visitor commands that
      // were already applied optimistically and is always ahead of the server's
      // snapshot. Using the server value would reset the timer to a past timestamp
      // and cause an immediate double-spawn on the next render cycle.
      nextVisitorAt: cur.nextVisitorAt,
      dailyFillLobbyUses: serverState.dailyFillLobbyUses ?? 0,
      stateVersion: newVersion,
      lastAckCursor: ackCursor,
      commandQueue: pendingQueue,
      playerLevel: playerLevel != null ? Math.max(playerLevel, cur.playerLevel) : cur.playerLevel,
      playerXp: (() => {
        if (playerLevel == null) return cur.playerXp;
        if (playerLevel > cur.playerLevel) return playerXp ?? 0;
        if (playerLevel < cur.playerLevel) return cur.playerXp;
        return Math.max(playerXp ?? 0, cur.playerXp);
      })(),
      tools,
      underConstruction: (() => {
        const serverUc = (serverState.underConstruction ?? [])
          .filter((uc) => !pendingOpenFloorIds.has(uc.floorId))
          .map((uc) => {
            const local = cur.underConstruction.find((u) => u.floorId === uc.floorId);
            return local?.selectedFloorType ? { ...uc, selectedFloorType: local.selectedFloorType } : uc;
          });
        // Re-apply pending buy_floor commands whose effects the server hasn't confirmed
        // yet.  Without this a reconcile triggered by an unrelated stateVersion bump
        // (e.g. elevator activity) wipes the optimistic underConstruction entry and the
        // floor disappears from the UI until the next successful sync.
        const serverUcIds = new Set(serverUc.map((uc) => uc.floorId));
        const serverFloorIds = new Set((serverState.floors ?? []).map((f) => f.id));
        for (const cmd of pendingQueue) {
          if (cmd.type !== 'buy_floor') continue;
          const buyCmd = cmd as Extract<Command, { type: 'buy_floor' }>;
          if (serverUcIds.has(buyCmd.floorId) || serverFloorIds.has(buyCmd.floorId)) continue;
          const unlockConfig = gameConfig.floorUnlocks?.find((f) => f.floorId === buyCmd.floorId);
          if (!unlockConfig) continue;
          const local = cur.underConstruction.find((u) => u.floorId === buyCmd.floorId);
          serverUc.push({
            floorId: buyCmd.floorId,
            startedAt: buyCmd.timestamp,
            durationMs: unlockConfig.constructionDurationMs,
            requiredTools: buyCmd.requiredTools.map(({ tool }) => ({ tool, count: unlockConfig.requiredToolCount })),
            selectedFloorType: local?.selectedFloorType ?? null,
          });
        }
        return serverUc;
      })(),
      openedFloorTypes: (() => {
        const base = serverState.openedFloorTypes ?? {};
        // Pending open_floor commands must survive reconcile so subsequent open_floor
        // commands for other floors compute the correct tier.
        const extra: Record<string, string> = {};
        for (const cmd of pendingQueue) {
          if (cmd.type === 'open_floor') {
            extra[String((cmd as Extract<Command, { type: 'open_floor' }>).floorId)] =
              (cmd as Extract<Command, { type: 'open_floor' }>).floorType;
          }
        }
        return { ...base, ...extra };
      })(),
      floors: (() => {
        const base = serverState.floors;
        const extra: typeof base = [];
        for (const cmd of pendingQueue) {
          if (cmd.type === 'open_floor') {
            const f = cur.floors.find((fl) => fl.id === (cmd as Extract<Command, { type: 'open_floor' }>).floorId);
            if (f && !base.some((b) => b.id === (cmd as Extract<Command, { type: 'open_floor' }>).floorId)) extra.push(f);
          }
        }
        let merged = extra.length > 0 ? [...base, ...extra] : base;

        // Re-apply pending floor production commands so optimistic collect/list/buy
        // effects survive reconcile while the server hasn't confirmed them yet.
        const pendingProdCmds = pendingQueue.filter(
          (cmd) => cmd.type === 'collect' || cmd.type === 'list' || cmd.type === 'buy' ||
                   cmd.type === 'collect_all' || cmd.type === 'list_all' || cmd.type === 'buy_all',
        );
        if (pendingProdCmds.length > 0) {
          let workingState = { ...serverState, floors: merged, commandQueue: [] as Command[] };
          for (const cmd of pendingProdCmds) {
            const result = processCommand(workingState, cmd, gameConfig, cmd.timestamp);
            if (result.success) workingState = result.state;
          }
          merged = workingState.floors;
        }

        // During the collect onboarding steps, preserve READY_TO_COLLECT on the
        // initial tutorial slots so the server's IDLE doesn't wipe our forced state.
        const onboardingStep = useOnboardingStore.getState().step;
        if (onboardingStep === 'collect_slot_1' || onboardingStep === 'collect_slot_2') {
          return merged.map((floor) => {
            if (floor.id !== 2 && floor.id !== 3) return floor;
            const local = cur.floors.find((f) => f.id === floor.id);
            if (!local) return floor;
            return {
              ...floor,
              productions: floor.productions.map((prod, i) => {
                if (i !== 0) return prod;
                const localProd = local.productions[0];
                if ((localProd?.stage === 'SELLING' || localProd?.stage === 'READY_TO_COLLECT') && prod.stage === 'IDLE') return localProd;
                return prod;
              }),
            };
          });
        }
        return merged;
      })(),
      stats: serverState.stats ?? { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0 },
      tokens:     serverState.tokens     ?? cur.tokens,
      businessUpgrades: serverState.businessUpgrades ?? cur.businessUpgrades ?? { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 },
      vehicles: serverState.vehicles ?? cur.vehicles ?? { taxi: 0, forklift: 0, armored_truck: 0, delivery_truck: 0, bus: 0 },
      coinBoostPercent:   serverState.coinBoostPercent   ?? 0,
      xpBoostPercent:     serverState.xpBoostPercent     ?? 0,
      coinBoostExpiresAt: serverState.coinBoostExpiresAt ?? 0,
      xpBoostExpiresAt:   serverState.xpBoostExpiresAt   ?? 0,
      floorStars: (() => {
        const base = serverState.floorStars ?? cur.floorStars ?? {};
        const pending: Record<string, number> = {};
        for (const cmd of pendingQueue) {
          if (cmd.type === 'upgrade_floor') {
            const key = String((cmd as Extract<typeof cmd, { type: 'upgrade_floor' }>).floorId);
            pending[key] = Math.min(5, (pending[key] ?? base[key] ?? 0) + 1);
          }
        }
        return Object.keys(pending).length > 0 ? { ...base, ...pending } : base;
      })(),
      dailyTasks: (() => {
        const base = serverState.dailyTasks ?? cur.dailyTasks;
        const pendingClaims = pendingQueue
          .filter((cmd) => cmd.type === 'claim_daily_task')
          .map((cmd) => (cmd as Extract<typeof cmd, { type: 'claim_daily_task' }>).taskKey);
        if (pendingClaims.length === 0) return base;
        return { ...base, claimed: [...new Set([...base.claimed, ...pendingClaims])] };
      })(),
      tutorialProgress: serverState.tutorialProgress ?? cur.tutorialProgress,
      tutorialTasks: serverState.tutorialTasks ?? cur.tutorialTasks,
      businessmanTask: (() => {
        // If the client has an active task and it was NOT explicitly ended by an
        // acknowledged command, preserve it even if the server has a different task.
        // This protects offline progress from being wiped by reconcile divergence.
        const wasExplicitlyEnded = cur.commandQueue.some(
          (cmd) => acceptedIds.has(cmd.id) &&
            (cmd.type === 'cancel_businessman_task' || cmd.type === 'claim_businessman_task'),
        );
        let bt: typeof serverState.businessmanTask | null;
        if (!wasExplicitlyEnded && cur.businessmanTask?.status === 'active') {
          const clientTask = cur.businessmanTask;
          const serverTask = serverState.businessmanTask;
          const serverLastDailyReset = serverState.lastDailyReset ?? 0;
          if (clientTask.acceptedDayReset < serverLastDailyReset) {
            // Task was accepted before the daily reset that just fired — clear it
            // without cooldown (same as the stale-clear path in claim_businessman_task).
            bt = null;
          } else {
            // If server has the same task with matching status/type/threshold, use server's
            // version (it has the correct progressAtStart from when it processed accept).
            // If statuses diverge (server=available, client=active — accept still pending),
            // keep the client's active task to preserve the correct progressAtStart.
            bt = (serverTask && serverTask.status === clientTask.status &&
                  serverTask.taskType === clientTask.taskType && serverTask.threshold === clientTask.threshold)
              ? serverTask
              : clientTask;
          }
        } else {
          bt = serverState.businessmanTask ?? null;
        }
        for (const cmd of pendingQueue) {
          if ((cmd.type === 'collect_tip' || cmd.type === 'deliver_all' || cmd.type === 'fill_and_deliver_5x') && (cmd as any).businessmanTask && !bt) {
            bt = { ...(cmd as any).businessmanTask, status: 'available' };
          } else if (cmd.type === 'accept_businessman_task' && bt?.status === 'available') {
            const sp = serverState.dailyTasks?.progress as Record<string, number> | undefined;
            const progressAtStart = sp?.[bt.taskType] ?? 0;
            bt = { ...bt, status: 'active', progressAtStart, acceptedDayReset: serverState.lastDailyReset ?? 0 };
          } else if (cmd.type === 'cancel_businessman_task') {
            bt = null;
          } else if (cmd.type === 'claim_businessman_task') {
            bt = null;
          }
        }
        return bt;
      })(),
      businessmanTaskCooldownUntil: serverState.businessmanTaskCooldownUntil ?? cur.businessmanTaskCooldownUntil ?? 0,
      locallyGrantedAchievements: new Set<string>(),
      // If the server rejected any deliver_all commands, log them and show the
      // existing InsufficientResourcesModal when the failure is clearly gem-related
      // (server returned 0 gems while client had ≥1 optimistically).
      failedCommandLog: failedDeliverAlls.length > 0
        ? [
            ...cur.failedCommandLog.slice(-19),
            ...failedDeliverAlls.map((cmd) => ({
              id: cmd.id,
              type: 'deliver_all' as const,
              error: 'server_rejected',
              timestamp: Date.now(),
            })),
          ]
        : cur.failedCommandLog,
      insufficientResources: failedDeliverAlls.length > 0 && serverState.gems < 1
        ? { currency: 'gems' as const, need: 1, have: serverState.gems }
        : cur.insufficientResources,
      pendingDeliveredVisitorIds: nextPendingDeliveredVisitorIds,
    };
  }),

  clearAckedCommands: (ackCursor, acceptedIds, playerLevel, playerXp, serverLastDailyReset) => set((cur) => ({
    lastAckCursor: ackCursor,
    playerLevel: playerLevel ?? cur.playerLevel,
    playerXp: playerXp ?? cur.playerXp,
    // Keep lastDailyReset in sync with the server so that claim_businessman_task
    // correctly detects a stale task right after midnight (before any lobby command
    // fires checkDailyReset on the client).
    lastDailyReset: Math.max(cur.lastDailyReset, serverLastDailyReset ?? 0),
    commandQueue: cur.commandQueue.filter((cmd) => {
      if (acceptedIds.has(cmd.id)) return false;
      // Visitor-session commands from before the daily reset can never succeed
      // (lobby is cleared on reset). Drop them to prevent permanent queue bloat.
      // Use serverLastDailyReset (from the sync response) — it's authoritative
      // and avoids device-clock drift (device may still be on the previous day).
      if (cmd.type === 'lift_visitor' || cmd.type === 'collect_tip' || cmd.type === 'spawn_visitor') {
        const resetThreshold = serverLastDailyReset ?? cur.lastDailyReset;
        if (cmd.timestamp < resetThreshold) return false;
      }
      return true;
    }),
  })),

  buyVehicle: (vehicleType) => {
    executeCommand(get, set, { id: uuid(), type: 'buy_vehicle', vehicleType, timestamp: Date.now() });
  },
  buyFloor: (floorId) => {
    const TOOLS: ToolKey[] = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'];
    const unlock = gameConfig.floorUnlocks.find((f) => f.floorId === floorId);
    const slots = unlock?.requiredToolSlots ?? 1;
    const shuffled = [...TOOLS];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const requiredTools = shuffled.slice(0, slots).map((tool) => ({ tool }));
    const isOnboarding = useOnboardingStore.getState().step === 'buy_floor';
    executeCommand(get, set, {
      id: uuid(),
      type: 'buy_floor',
      floorId,
      requiredTools,
      timestamp: clock.now(),
      freeFloor: isOnboarding || undefined,
    });
  },

  selectFloorType: (floorId, floorType) => {
    executeCommand(get, set, {
      id: uuid(),
      type: 'select_floor_type',
      floorId,
      floorType,
      timestamp: clock.now(),
    });
    advanceOnboardingIfStep('choose_floor_type');
  },

  openFloor: (floorId, floorType) => {
    const isOnboarding = useOnboardingStore.getState().step === 'open_business';
    executeCommand(get, set, {
      id: uuid(),
      type: 'open_floor',
      floorId,
      floorType,
      timestamp: clock.now(),
      freeOpen: isOnboarding || undefined,
    });
    advanceOnboardingIfStep('open_business');
  },

  clearFailedCommandLog: () => set({ failedCommandLog: [] }),
}));

export function useBalance(): number {
  return useGameStore((state) => state.balance);
}

export function useFloor(floorId: number): Floor {
  return useGameStore((state) => state.floors.find(f => f.id === floorId)!);
}

export function useVisitors() {
  return useGameStore((state) => state.lobbyVisitors);
}

export function useLobbyState() {
  return useGameStore(useShallow((state) => ({
    lobbyVisitors: state.lobbyVisitors,
    lobbyCapacity: state.lobbyCapacity,
    elevatorLevel: state.elevatorLevel,
    elevatorFloor: state.elevatorFloor,
    dailyTips: state.dailyTips,
    dailyGemsCollected: state.dailyGemsCollected,
    dailyTipsStage1Claimed: state.dailyTipsStage1Claimed,
    dailyTipsStage2Claimed: state.dailyTipsStage2Claimed,
    nextVisitorAt: state.nextVisitorAt,
    gems: state.gems,
    dailyFillLobbyUses: state.dailyFillLobbyUses,
    floorsCount: state.floors.length + 1, // +1 for hotel floor (floor 1)
  })));
}

export function useTutorialTaskStore() {
  return useGameStore(useShallow((s) => {
    const { currentIndex, snapshot, claimedFinal } = s.tutorialTasks;
    const progress = s.tutorialProgress;
    const currentTask: TutorialTaskConfig | null = TUTORIAL_TASKS[currentIndex] ?? null;
    const delta = currentTask
      ? getTutorialDelta(progress as TutorialProgressState, snapshot, currentTask.progressSource)
      : 0;
    const isComplete = currentTask !== null && delta >= currentTask.threshold;
    const allDone = currentIndex >= TUTORIAL_TASKS.length;
    return { currentTask, delta, currentIndex, isComplete, allDone, claimedFinal };
  }));
}
