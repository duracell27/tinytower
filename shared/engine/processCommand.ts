import type { GameState, Command, GameConfig, Worker } from '../types';
import { BOOST_PACKAGES } from '../config/boostConfig';
import { BUSINESSMAN_TASK_COOLDOWN_MS } from '../config/businessmanTaskConfig';
import { getWorkerForSlot, getFloorDiscount, getRevenueMultiplier, getFloorSpecialistBonus, getWorkerMood, SPECIALIST_UPGRADE_COST } from './workerUtils';
import { processLobbyCommand } from './lobbyCommands';
import { DAILY_TASKS, getCoinMultiplier, getMaterialCount, getTaskProgress } from '../config/dailyTasksConfig';
import { BUSINESS_UPGRADE_COSTS } from '../config/businessUpgradeCosts';
import { FLOOR_STAR_MULTIPLIERS, FLOOR_UPGRADE_COSTS } from '../config/floorUpgradeConfig';
import {
  WAREHOUSE_UPGRADE_COSTS,
  WAREHOUSE_MAX_LEVEL,
  warehouseCapacity,
} from '../config/warehouseUpgradeConfig';
import { TUTORIAL_TASKS, FINAL_REWARD, getTutorialDelta } from '../config/tutorialTasksConfig';
import { getDailyTokenCount } from '../utils/dailyTokenReward';
import { VEHICLE_CONFIG } from '../config/vehicleConfig';
import { getBusinessmanTaskProgress } from '../config/businessmanTaskConfig';
import { xpForLevel } from './xp';

export interface ProcessResult {
  success: boolean;
  state: GameState;
  error?: string;
  xpGained?: number;
}

function toolsTotal(tools: GameState['tools']): number {
  return (tools.briks ?? 0) + (tools.glass ?? 0) + (tools.nails ?? 0)
       + (tools.screw ?? 0) + (tools.wood  ?? 0) + (tools.cement ?? 0);
}

export function processCommand(
  state: GameState,
  command: Command,
  config: GameConfig,
  now: number,
  playerLevel: number = 1,
  bonuses: {
    coinPercent: number;
    xpPercent: number;
    baseCoinBoostPercent?: number;
    baseXpBoostPercent?: number;
    salesSpeedPercent?: number;
    deliverySpeedPercent?: number;
    xpPerSell?: number;
    xpPerBuy?: number;
    xpPerVisitor?: number;
    tipPercent?: number;
    extraLobbyCapacity?: number;
    extraGemExchangeLimit?: number;
    extraHotelCapacity?: number;
  } = { coinPercent: 0, xpPercent: 0 },
): ProcessResult {
  switch (command.type) {
    case 'assign_worker':
      return handleAssignWorker(state, command);
    case 'fire_worker':
      return handleFireWorker(state, command, config, now);
    case 'evict_worker':
      return handleEvictWorker(state, command);
    case 'upgrade_to_specialist':
      return handleUpgradeToSpecialist(state, command, config);
    case 'fire_and_evict_worker':
      return handleFireAndEvictWorker(state, command, config, now);
    case 'buy':
    case 'list':
    case 'collect':
      return processProductionCommand(state, command, config, now, bonuses);
    case 'buy_floor':
      return handleBuyFloor(state, command, config);
    case 'select_floor_type':
      return handleSelectFloorType(state, command);
    case 'open_floor':
      return handleOpenFloor(state, command, config);
    case 'exchange_gems':
      return handleExchangeGems(state, command);
    case 'speed_up_construction':
      return handleSpeedUpConstruction(state, command, config);
    case 'speed_up_delivery':
      return handleSpeedUpDelivery(state, command, config, now);
    case 'spawn_visitor':
    case 'lift_visitor':
    case 'collect_tip':
    case 'deliver_all':
    case 'upgrade_elevator':
    case 'upgrade_lobby':
    case 'claim_daily_reward':
    case 'expand_hotel':
    case 'fill_lobby':
    case 'evict_low_level_workers':
    case 'buy_daily_gems':
    case 'fill_and_deliver_5x':
      return processLobbyCommand(state, command, config, playerLevel, {
        tipPercent: (bonuses.tipPercent ?? 0) + (bonuses.coinPercent ?? 0),
        extraLobbyCapacity: bonuses.extraLobbyCapacity,
        extraGemExchangeLimit: bonuses.extraGemExchangeLimit,
        extraHotelCapacity: bonuses.extraHotelCapacity,
        xpPerVisitor: bonuses.xpPerVisitor,
        xpPercent: bonuses.xpPercent,
      });
    case 'upgrade_warehouse': {
      const nextLevel = (state.warehouseLevel ?? 0) + 1;
      if (nextLevel > WAREHOUSE_MAX_LEVEL) {
        return { success: false, state, error: 'Max warehouse level reached' };
      }
      const cost = WAREHOUSE_UPGRADE_COSTS[nextLevel]!;
      if (cost.currency === 'coins') {
        if (state.balance < cost.amount) {
          return { success: false, state, error: 'Insufficient coins' };
        }
        return {
          success: true,
          state: { ...state, balance: state.balance - cost.amount, warehouseLevel: nextLevel },
        };
      } else {
        if (state.gems < cost.amount) {
          return { success: false, state, error: 'Insufficient gems' };
        }
        return {
          success: true,
          state: { ...state, gems: state.gems - cost.amount, warehouseLevel: nextLevel },
        };
      }
    }
    case 'dev_add_gems':
      return { success: true, state: { ...state, gems: state.gems + command.amount } };
    case 'shop_purchase':
      return { success: false, state, error: 'shop_purchase is not processed server-side; use PaymentsService' };
    case 'collect_all':
      return handleCollectAll(state, config, now, bonuses);
    case 'list_all':
      return handleListAll(state, config, now, bonuses);
    case 'buy_all':
      return handleBuyAll(state, config, now, bonuses);
    case 'claim_daily_task':
      return handleClaimDailyTask(state, command, playerLevel);
    case 'upgrade_business_category':
      return handleUpgradeBusinessCategory(state, command);
    case 'upgrade_floor':
      return handleUpgradeFloor(state, command, config);
    case 'claim_tutorial_task':
      return handleClaimTutorialTask(state, command, playerLevel);
    case 'claim_tutorial_final':
      return handleClaimTutorialFinal(state);
    case 'record_invite_sent':
      return {
        success: true,
        state: {
          ...state,
          tutorialProgress: {
            ...state.tutorialProgress,
            inviteSent: (state.tutorialProgress.inviteSent ?? 0) + 1,
          },
        },
      };
    case 'buy_vehicle': {
      const vType = command.vehicleType;
      const currentCount = state.vehicles?.[vType] ?? 0;
      if (currentCount >= 10) {
        return { success: false, state, error: 'Max vehicles reached' };
      }
      const cost = VEHICLE_CONFIG[vType].gemCost;
      if (state.gems < cost) {
        return { success: false, state, error: 'Insufficient gems' };
      }
      return {
        success: true,
        state: {
          ...state,
          gems: state.gems - cost,
          vehicles: {
            ...(state.vehicles ?? { taxi: 0, forklift: 0, armored_truck: 0, delivery_truck: 0, bus: 0 }),
            [vType]: currentCount + 1,
          },
        },
      };
    }
    case 'buy_boost':
      return handleBuyBoost(state, command, now);
    case 'accept_businessman_task': {
      if (!state.businessmanTask || state.businessmanTask.status !== 'available') {
        return { success: false, state };
      }
      const progressAtStart = getBusinessmanTaskProgress(state, state.businessmanTask.taskType);
      return {
        success: true,
        state: {
          ...state,
          businessmanTask: {
            ...state.businessmanTask,
            status: 'active',
            progressAtStart,
            acceptedDayReset: state.lastDailyReset,
          },
        },
      };
    }
    case 'cancel_businessman_task': {
      if (!state.businessmanTask) {
        return { success: true, state }; // idempotent: no task to cancel, no cooldown
      }
      return { success: true, state: { ...state, businessmanTask: null, businessmanTaskCooldownUntil: now + BUSINESSMAN_TASK_COOLDOWN_MS } };
    }
    case 'claim_businessman_task': {
      if (!state.businessmanTask || state.businessmanTask.status !== 'active') {
        return { success: false, state };
      }
      const task = state.businessmanTask;
      // If daily reset happened after task was accepted → stale clear, no reward
      if (state.lastDailyReset > task.acceptedDayReset) {
        return { success: true, state: { ...state, businessmanTask: null } };
      }
      const currentProgress = getBusinessmanTaskProgress(state, task.taskType);
      if (currentProgress - task.progressAtStart < task.threshold) {
        return { success: false, state };
      }
      // Apply reward
      const reward = task.reward;
      let newState = { ...state, businessmanTask: null, businessmanTaskCooldownUntil: now + BUSINESSMAN_TASK_COOLDOWN_MS };
      if (reward.type === 'coins') {
        newState = { ...newState, balance: newState.balance + reward.amount };
      } else if (reward.type === 'gems') {
        newState = { ...newState, gems: newState.gems + reward.amount };
      } else if (reward.type === 'coinBoost') {
        const active = now < newState.coinBoostExpiresAt;
        const coinBoostPercent = Math.min(300, (active ? newState.coinBoostPercent : 0) + reward.percent);
        const coinBoostExpiresAt = Math.max(now, newState.coinBoostExpiresAt) + reward.durationMs;
        newState = { ...newState, coinBoostPercent, coinBoostExpiresAt };
      } else if (reward.type === 'xpBoost') {
        const active = now < newState.xpBoostExpiresAt;
        const xpBoostPercent = Math.min(300, (active ? newState.xpBoostPercent : 0) + reward.percent);
        const xpBoostExpiresAt = Math.max(now, newState.xpBoostExpiresAt) + reward.durationMs;
        newState = { ...newState, xpBoostPercent, xpBoostExpiresAt };
      } else if (reward.type === 'xp') {
        const xpGain = Math.floor(xpForLevel(playerLevel) * 0.01 * (1 + (bonuses.xpPercent ?? 0) / 100));
        return { success: true, state: { ...newState }, xpGained: xpGain };
      } else if (reward.type === 'material') {
        newState = { ...newState, tools: { ...newState.tools, [reward.tool]: (newState.tools[reward.tool] ?? 0) + reward.count } };
      } else if (reward.type === 'token') {
        newState = { ...newState, tokens: { ...newState.tokens, [reward.color]: (newState.tokens[reward.color] ?? 0) + reward.count } };
      }
      return { success: true, state: newState };
    }
    default:
      const exhaustive: never = command;
      return { success: false, state, error: `Unknown command type: ${(exhaustive as any).type}` };
  }
}

const COINS_PER_GEM = 1000;

function handleExchangeGems(
  state: GameState,
  command: Extract<Command, { type: 'exchange_gems' }>,
): ProcessResult {
  if (state.gems < command.gems) return { success: false, state, error: 'Insufficient gems' };
  return {
    success: true,
    state: {
      ...state,
      gems: state.gems - command.gems,
      balance: state.balance + command.gems * COINS_PER_GEM,
    },
  };
}

const MS_PER_HOUR = 3_600_000;

// Returns true only when the player has no opened dynamic floors yet (onboarding first floor).
function isInitialOnboarding(state: GameState, config: GameConfig): boolean {
  const staticFloorIds = new Set(config.floors.map((f) => f.id));
  return !state.floors.some((f) => !staticFloorIds.has(f.id));
}

function handleSpeedUpConstruction(
  state: GameState,
  command: Extract<Command, { type: 'speed_up_construction' }>,
  config: GameConfig,
): ProcessResult {
  const uc = state.underConstruction.find((u) => u.floorId === command.floorId);
  if (!uc) return { success: false, state, error: 'Floor not under construction' };

  const timeLeft = uc.startedAt + uc.durationMs - command.timestamp;
  if (timeLeft <= 0) return { success: false, state, error: 'Construction already complete' };

  if (command.freeSpeedup && !isInitialOnboarding(state, config)) {
    return { success: false, state, error: 'Free speedup not allowed outside onboarding' };
  }

  const cost = command.freeSpeedup ? 0 : Math.max(1, Math.ceil(timeLeft / MS_PER_HOUR));
  if (cost > 0 && state.gems < cost) return { success: false, state, error: 'Insufficient gems' };

  const updatedUc = { ...uc, startedAt: command.timestamp - uc.durationMs };
  return {
    success: true,
    state: {
      ...state,
      gems: state.gems - cost,
      underConstruction: state.underConstruction.map((u) =>
        u.floorId === command.floorId ? updatedUc : u,
      ),
    },
  };
}

function handleSpeedUpDelivery(
  state: GameState,
  command: Extract<Command, { type: 'speed_up_delivery' }>,
  config: GameConfig,
  now: number,
): ProcessResult {
  const floorIdx = state.floors.findIndex((f) => f.id === command.floorId);
  if (floorIdx === -1) return { success: false, state, error: 'Floor not found' };

  const production = state.floors[floorIdx].productions[command.slotIdx];
  if (!production) return { success: false, state, error: 'Slot not found' };
  if (production.stage !== 'DELIVERING') return { success: false, state, error: 'Not delivering' };
  if (!production.typeId) return { success: false, state, error: 'No type assigned' };

  const typeConfig = config.productionTypes[production.typeId];
  if (!typeConfig) return { success: false, state, error: 'Unknown production type' };

  const timeLeft = typeConfig.deliveryDuration - (now - production.stageStartedAt);
  if (timeLeft <= 0) return { success: false, state, error: 'Delivery already complete' };

  const cost = Math.max(1, Math.ceil(timeLeft / MS_PER_HOUR));
  if (state.gems < cost) return { success: false, state, error: 'Insufficient gems' };

  return {
    success: true,
    state: {
      ...state,
      gems: state.gems - cost,
      floors: updateProduction(state.floors, floorIdx, command.slotIdx, {
        ...production,
        stageStartedAt: now - typeConfig.deliveryDuration,
      }),
    },
  };
}

function handleBuyFloor(
  state: GameState,
  command: Extract<Command, { type: 'buy_floor' }>,
  config: GameConfig,
): ProcessResult {
  const unlockConfig = config.floorUnlocks?.find((f) => f.floorId === command.floorId);
  if (!unlockConfig) return { success: false, state, error: 'Floor not available for purchase' };

  const newUc = {
    floorId: command.floorId,
    startedAt: command.timestamp,
    durationMs: unlockConfig.constructionDurationMs,
    requiredTools: command.requiredTools.map(({ tool }) => ({ tool, count: unlockConfig.requiredToolCount })),
    selectedFloorType: null,
  };

  if (command.freeFloor) {
    if (!isInitialOnboarding(state, config) || state.underConstruction.length > 0) {
      return { success: false, state, error: 'Free floor not allowed outside onboarding' };
    }
    // During onboarding the floor may already exist or be under construction — skip adding it again.
    const alreadyPresent =
      state.underConstruction.some((uc) => uc.floorId === command.floorId) ||
      state.floors.some((f) => f.id === command.floorId);
    if (alreadyPresent) return { success: true, state };
    return { success: true, state: { ...state, underConstruction: [...state.underConstruction, newUc] } };
  }

  // Idempotent: if the floor was already started (e.g. accepted in a previous sync but the
  // client retried due to the intermediate-batch acceptedCommandIds bug), accept silently so
  // the command is acked and pruned from the queue without double-charging the player.
  if (state.underConstruction.some((uc) => uc.floorId === command.floorId)) return { success: true, state };
  if (state.floors.some((f) => f.id === command.floorId)) return { success: true, state };
  const dailyTasksWithFloor = command.timestamp >= state.lastDailyReset ? {
    ...state.dailyTasks,
    progress: { ...state.dailyTasks.progress, floorsStarted: (state.dailyTasks.progress.floorsStarted ?? 0) + 1 },
  } : state.dailyTasks;

  if (unlockConfig.currency === 'gems') {
    if (state.gems < unlockConfig.price) return { success: false, state, error: 'Insufficient gems' };
    return {
      success: true,
      state: {
        ...state,
        gems: state.gems - unlockConfig.price,
        underConstruction: [...state.underConstruction, newUc],
        dailyTasks: dailyTasksWithFloor,
        tutorialProgress: {
          ...state.tutorialProgress,
          floorsBuilt: (state.tutorialProgress.floorsBuilt ?? 0) + 1,
        },
      },
    };
  }
  if (state.balance < unlockConfig.price) return { success: false, state, error: 'Insufficient balance' };
  return {
    success: true,
    state: {
      ...state,
      balance: state.balance - unlockConfig.price,
      underConstruction: [...state.underConstruction, newUc],
      dailyTasks: dailyTasksWithFloor,
      tutorialProgress: {
        ...state.tutorialProgress,
        floorsBuilt: (state.tutorialProgress.floorsBuilt ?? 0) + 1,
      },
    },
  };
}

function handleSelectFloorType(
  state: GameState,
  command: Extract<Command, { type: 'select_floor_type' }>,
): ProcessResult {
  const idx = state.underConstruction.findIndex((uc) => uc.floorId === command.floorId);
  if (idx === -1) return { success: false, state, error: 'Floor not under construction' };
  const updated = state.underConstruction.map((uc) =>
    uc.floorId === command.floorId ? { ...uc, selectedFloorType: command.floorType } : uc,
  );
  return { success: true, state: { ...state, underConstruction: updated } };
}

function handleOpenFloor(
  state: GameState,
  command: Extract<Command, { type: 'open_floor' }>,
  config: GameConfig,
): ProcessResult {
  const uc = state.underConstruction.find((u) => u.floorId === command.floorId);
  if (!uc) return { success: false, state, error: 'Floor not under construction' };
  if (command.freeOpen && !isInitialOnboarding(state, config)) {
    return { success: false, state, error: 'Free open not allowed outside onboarding' };
  }
  if (!command.freeOpen && command.timestamp - uc.startedAt < uc.durationMs) return { success: false, state, error: 'Construction not complete' };

  const currentTools = state.tools ?? { briks: 0, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 };
  if (!command.freeOpen) {
    const hasAllTools = uc.requiredTools.every(({ tool, count }) => (currentTools[tool] ?? 0) >= count);
    if (!hasAllTools) return { success: false, state, error: 'Insufficient tools' };
  }

  const floorTypeConfig = config.floorTypes[command.floorType];
  if (!floorTypeConfig) return { success: false, state, error: 'Unknown floor type' };

  // Tier = position of this floor among ALL floors of the same type sorted by floorId
  // (static built + dynamic opened + pending with type selected + current floor).
  // Lower floorIds always get lower tiers regardless of open order.
  const allOfTypeSorted = [
    ...config.floors
      .filter((f) => f.floorType === command.floorType && state.floors.some((sf) => sf.id === f.id))
      .map((f) => f.id),
    ...Object.entries(state.openedFloorTypes ?? {})
      .filter(([, t]) => t === command.floorType)
      .map(([id]) => Number(id)),
    ...state.underConstruction
      .filter((u) => u.selectedFloorType === command.floorType && u.floorId !== command.floorId)
      .map((u) => u.floorId),
    command.floorId,
  ].sort((a, b) => a - b);
  const tier = allOfTypeSorted.indexOf(command.floorId);
  const business = floorTypeConfig.businesses[tier];
  if (!business) return { success: false, state, error: 'All businesses of this type already built' };

  const newFloor = {
    id: command.floorId,
    productions: business.dreamJobs.map((typeId) => ({
      typeId,
      stage: 'IDLE' as const,
      stageStartedAt: 0,
    })),
  };

  const updatedTools = { ...currentTools };
  for (const { tool, count } of uc.requiredTools) {
    updatedTools[tool] = updatedTools[tool] - count;
  }

  return {
    success: true,
    state: {
      ...state,
      tools: updatedTools,
      floors: [...state.floors, newFloor],
      lobbyCapacity: Math.min(50, state.lobbyCapacity + 1),
      openedFloorTypes: {
        ...(state.openedFloorTypes ?? {}),
        [String(command.floorId)]: command.floorType,
      },
      underConstruction: state.underConstruction.filter((u) => u.floorId !== command.floorId),
      dailyTasks: command.timestamp >= state.lastDailyReset ? {
        ...state.dailyTasks,
        progress: { ...state.dailyTasks.progress, floorsBuilt: state.dailyTasks.progress.floorsBuilt + 1 },
      } : state.dailyTasks,
    },
  };
}

function handleAssignWorker(
  state: GameState,
  command: Extract<Command, { type: 'assign_worker' }>,
): ProcessResult {
  const worker = state.workers.find((w) => w.id === command.workerId);
  if (!worker) return { success: false, state, error: 'Worker not found' };
  if (worker.assignedFloorId !== null) return { success: false, state, error: 'Worker already assigned' };

  const floorIdx = state.floors.findIndex((f) => f.id === command.floorId);
  if (floorIdx === -1) return { success: false, state, error: 'Floor not found' };
  if (!state.floors[floorIdx].productions[command.slotIdx]) return { success: false, state, error: 'Slot not found' };

  const existing = getWorkerForSlot(state.workers, command.floorId, command.slotIdx);
  if (existing) return { success: false, state, error: 'Slot already has a worker' };

  return {
    success: true,
    state: {
      ...state,
      workers: state.workers.map((w) =>
        w.id === command.workerId
          ? { ...w, assignedFloorId: command.floorId, assignedSlotIdx: command.slotIdx }
          : w,
      ),
      tutorialProgress: {
        ...state.tutorialProgress,
        workersHired: (state.tutorialProgress.workersHired ?? 0) + 1,
      },
    },
  };
}

function handleFireWorker(
  state: GameState,
  command: Extract<Command, { type: 'fire_worker' }>,
  config: GameConfig,
  now: number,
): ProcessResult {
  const worker = state.workers.find((w) => w.id === command.workerId);
  if (!worker) return { success: false, state, error: 'Worker not found' };
  if (worker.assignedFloorId === null) return { success: false, state, error: 'Worker is not assigned' };

  const floorIdx = state.floors.findIndex((f) => f.id === worker.assignedFloorId);
  if (floorIdx === -1) return { success: false, state, error: 'Floor not found' };

  const slotIdx = worker.assignedSlotIdx!;
  const production = state.floors[floorIdx].productions[slotIdx];
  let floors = state.floors;

  if (production && (production.stage === 'DELIVERING' || production.stage === 'SELLING')) {
    const typeConfig = production.typeId ? config.productionTypes[production.typeId] : null;
    if (typeConfig) {
      const floorId = state.floors[floorIdx].id;
      const starMult = getFloorStarMultiplier(state, floorId);
      const duration = production.stage === 'DELIVERING'
        ? typeConfig.deliveryDuration
        : typeConfig.sellDuration * starMult.time;
      if (duration - (now - production.stageStartedAt) > 0) {
        return { success: false, state, error: 'Cannot fire during active production' };
      }
      // Delivery/selling done — reset slot so quick actions don't show stale state
      floors = updateProduction(state.floors, floorIdx, slotIdx, {
        ...production,
        stage: 'IDLE',
        stageStartedAt: 0,
      });
    }
  }

  if (production && production.stage === 'READY_TO_LIST') {
    floors = updateProduction(floors, floorIdx, slotIdx, {
      ...production,
      stage: 'IDLE',
      stageStartedAt: 0,
    });
  }

  return {
    success: true,
    state: {
      ...state,
      floors,
      workers: state.workers.map((w) =>
        w.id === command.workerId
          ? { ...w, assignedFloorId: null, assignedSlotIdx: null }
          : w,
      ),
    },
  };
}

function handleEvictWorker(
  state: GameState,
  command: Extract<Command, { type: 'evict_worker' }>,
): ProcessResult {
  const worker = state.workers.find((w) => w.id === command.workerId);
  if (!worker) return { success: false, state, error: 'Worker not found' };
  if (worker.assignedFloorId !== null) return { success: false, state, error: 'Cannot evict assigned worker' };

  return {
    success: true,
    state: {
      ...state,
      workers: state.workers.filter((w) => w.id !== command.workerId),
      dailyTasks: command.timestamp >= state.lastDailyReset ? {
        ...state.dailyTasks,
        progress: { ...state.dailyTasks.progress, residentsEvicted: state.dailyTasks.progress.residentsEvicted + 1 },
      } : state.dailyTasks,
    },
  };
}

function handleClaimDailyTask(
  state: GameState,
  command: Extract<Command, { type: 'claim_daily_task' }>,
  playerLevel: number,
): ProcessResult {
  const taskConfig = DAILY_TASKS.find((t) => t.key === command.taskKey);
  if (!taskConfig) return { success: false, state, error: 'Unknown task' };
  if (state.dailyTasks.claimed.includes(command.taskKey)) {
    return { success: false, state, error: 'Already claimed' };
  }

  const progress = getTaskProgress(state, taskConfig);
  if (progress < taskConfig.threshold) {
    return { success: false, state, error: 'Task not complete' };
  }

  const multiplier = getCoinMultiplier(playerLevel);
  const doubleMultiplier = state.dailyTasks.doubleRewardActive ? 2 : 1;
  const coins = taskConfig.rewards.baseCoins * multiplier * doubleMultiplier;

  let tools = state.tools;
  if (taskConfig.rewards.hasMaterials && command.materialType) {
    const matCount = getMaterialCount(playerLevel) * doubleMultiplier;
    const cap = warehouseCapacity(state.warehouseLevel ?? 0);
    if (toolsTotal(state.tools) + matCount > cap) {
      return { success: false, state, error: 'WAREHOUSE_FULL' };
    }
    tools = { ...tools, [command.materialType]: (tools[command.materialType] ?? 0) + matCount };
  }

  const dateStr = new Date(command.timestamp).toISOString().slice(0, 10);
  const tokenCount = getDailyTokenCount(command.taskKey, dateStr) * doubleMultiplier;
  const tokens = {
    ...state.tokens,
    [command.tokenColor]: state.tokens[command.tokenColor] + tokenCount,
  };

  return {
    success: true,
    state: {
      ...state,
      balance: state.balance + coins,
      gems: state.gems + taskConfig.rewards.gems,
      tools,
      tokens,
      dailyTasks: {
        ...state.dailyTasks,
        claimed: [...state.dailyTasks.claimed, command.taskKey],
      },
      tutorialProgress: {
        ...state.tutorialProgress,
        dailyTasksClaimed: (state.tutorialProgress.dailyTasksClaimed ?? 0) + 1,
      },
    },
  };
}

function processProductionCommand(
  state: GameState,
  command: Extract<Command, { type: 'buy' | 'list' | 'collect' }>,
  config: GameConfig,
  now: number,
  bonuses: {
    coinPercent: number;
    xpPercent: number;
    baseCoinBoostPercent?: number;
    baseXpBoostPercent?: number;
    salesSpeedPercent?: number;
    deliverySpeedPercent?: number;
    xpPerSell?: number;
    xpPerBuy?: number;
    xpPerVisitor?: number;
    tipPercent?: number;
    extraLobbyCapacity?: number;
    extraGemExchangeLimit?: number;
  } = { coinPercent: 0, xpPercent: 0 },
): ProcessResult {
  const floorIdx = state.floors.findIndex((f) => f.id === command.floorId);
  if (floorIdx === -1) return { success: false, state, error: 'Floor not found' };

  const floor = state.floors[floorIdx];
  const production = floor.productions[command.slotIdx];
  if (!production) return { success: false, state, error: 'Slot not found' };

  const worker = getWorkerForSlot(state.workers, command.floorId, command.slotIdx);
  if (!worker) return { success: false, state, error: 'No worker assigned to slot' };

  switch (command.type) {
    case 'buy':
      return handleBuy(state, command, config, now, floorIdx, command.slotIdx, production, worker, bonuses);
    case 'list':
      return handleList(state, config, now, floorIdx, command.slotIdx, production, bonuses);
    case 'collect':
      return handleCollect(state, config, now, floorIdx, command.slotIdx, production, worker, bonuses);
  }
}

function resolveFloorType(state: GameState, config: GameConfig, floorId: number): string {
  const staticConfig = config.floors.find((f) => f.id === floorId);
  if (staticConfig) return staticConfig.floorType;
  return state.openedFloorTypes?.[String(floorId)] ?? '';
}

function resolveAvailableTypes(state: GameState, config: GameConfig, floorId: number): string[] {
  const staticConfig = config.floors.find((f) => f.id === floorId);
  if (staticConfig) return staticConfig.availableTypes;
  const floor = state.floors.find((f) => f.id === floorId);
  return floor?.productions.map((p) => p.typeId).filter((id): id is string => id !== null) ?? [];
}

function getFloorStarMultiplier(state: GameState, floorId: number) {
  const stars = state.floorStars?.[String(floorId)] ?? 0;
  return FLOOR_STAR_MULTIPLIERS[stars] ?? FLOOR_STAR_MULTIPLIERS[0];
}

function handleBuy(
  state: GameState,
  command: Extract<Command, { type: 'buy' }>,
  config: GameConfig,
  now: number,
  floorIdx: number,
  slotIdx: number,
  production: GameState['floors'][0]['productions'][0],
  worker: Worker,
  bonuses: { xpPerBuy?: number; xpPercent?: number } = {},
): ProcessResult {
  if (production.stage !== 'IDLE') {
    return { success: false, state, error: 'Production not idle' };
  }

  // Block buy if another slot on this floor has an active delivery
  const hasActiveDelivery = state.floors[floorIdx].productions.some((p, i) => {
    if (i === slotIdx) return false;
    if (p.stage !== 'DELIVERING' || !p.typeId) return false;
    const tc = config.productionTypes[p.typeId];
    return tc ? (now - p.stageStartedAt) < tc.deliveryDuration : false;
  });
  if (hasActiveDelivery) {
    return { success: false, state, error: 'Another delivery in progress on this floor' };
  }

  if (production.typeId !== null && production.typeId !== command.typeId) {
    return { success: false, state, error: 'Cannot change production type' };
  }

  const typeConfig = config.productionTypes[command.typeId];
  if (!typeConfig) return { success: false, state, error: 'Unknown production type' };

  const availableTypes = resolveAvailableTypes(state, config, state.floors[floorIdx].id);
  if (!availableTypes.includes(command.typeId)) {
    return { success: false, state, error: 'Type not available on this floor' };
  }

  const discount = getFloorDiscount(state.workers, command.floorId);
  const starMult = getFloorStarMultiplier(state, command.floorId);
  const effectiveCost = Math.floor(typeConfig.buyCost * starMult.cost * (1 - discount));

  if (state.balance < effectiveCost) {
    return { success: false, state, error: 'Insufficient balance' };
  }

  return {
    success: true,
    xpGained: Math.floor(effectiveCost * (1 + (bonuses.xpPercent ?? 0) / 100)) + Math.floor((bonuses.xpPerBuy ?? 0) * (1 + (bonuses.xpPercent ?? 0) / 100)),
    state: {
      ...state,
      balance: state.balance - effectiveCost,
      floors: updateProduction(state.floors, floorIdx, slotIdx, {
        typeId: command.typeId,
        stage: 'DELIVERING',
        stageStartedAt: now,
      }),
      stats: { ...state.stats, totalBought: state.stats.totalBought + 1 },
      dailyTasks: now >= state.lastDailyReset ? {
        ...state.dailyTasks,
        progress: { ...state.dailyTasks.progress, goodsBought: state.dailyTasks.progress.goodsBought + 1 },
      } : state.dailyTasks,
    },
  };
}

function handleList(
  state: GameState,
  config: GameConfig,
  now: number,
  floorIdx: number,
  slotIdx: number,
  production: GameState['floors'][0]['productions'][0],
  bonuses: { deliverySpeedPercent?: number; xpPerSell?: number; xpPercent?: number } = {},
): ProcessResult {
  if (production.stage !== 'DELIVERING') {
    return { success: false, state, error: 'Production not delivering' };
  }

  if (!production.typeId) return { success: false, state, error: 'No type assigned' };

  const typeConfig = config.productionTypes[production.typeId];
  if (!typeConfig) return { success: false, state, error: 'Unknown production type' };

  const effectiveDeliveryDuration = Math.max(
    1_000,
    typeConfig.deliveryDuration * (1 - (bonuses.deliverySpeedPercent ?? 0) / 100),
  );
  if (now - production.stageStartedAt < effectiveDeliveryDuration) {
    return { success: false, state, error: 'Delivery not complete' };
  }

  return {
    success: true,
    xpGained: Math.floor(10 * (1 + (bonuses.xpPercent ?? 0) / 100)) + Math.floor((bonuses.xpPerSell ?? 0) * (1 + (bonuses.xpPercent ?? 0) / 100)),
    state: {
      ...state,
      floors: updateProduction(state.floors, floorIdx, slotIdx, {
        ...production,
        stage: 'SELLING',
        stageStartedAt: now,
      }),
      stats: { ...state.stats, totalListed: state.stats.totalListed + 1 },
      dailyTasks: now >= state.lastDailyReset ? {
        ...state.dailyTasks,
        progress: { ...state.dailyTasks.progress, goodsListed: state.dailyTasks.progress.goodsListed + 1 },
      } : state.dailyTasks,
    },
  };
}

function handleCollect(
  state: GameState,
  config: GameConfig,
  now: number,
  floorIdx: number,
  slotIdx: number,
  production: GameState['floors'][0]['productions'][0],
  worker: Worker,
  bonuses: { coinPercent: number; xpPercent: number; baseCoinBoostPercent?: number; baseXpBoostPercent?: number; salesSpeedPercent?: number } = { coinPercent: 0, xpPercent: 0 },
): ProcessResult {
  if (production.stage !== 'SELLING') {
    return { success: false, state, error: 'Production not selling' };
  }

  if (!production.typeId) return { success: false, state, error: 'No type assigned' };

  const typeConfig = config.productionTypes[production.typeId];
  if (!typeConfig) return { success: false, state, error: 'Unknown production type' };

  const floorId = state.floors[floorIdx].id;
  const starMult = getFloorStarMultiplier(state, floorId);
  const effectiveSellDuration = Math.max(
    1_000,
    typeConfig.sellDuration * starMult.time * (1 - (bonuses.salesSpeedPercent ?? 0) / 100),
  );
  if (now - production.stageStartedAt < effectiveSellDuration) {
    return { success: false, state, error: 'Sale not complete' };
  }

  const floorType = resolveFloorType(state, config, floorId);
  const workerMultiplier = getRevenueMultiplier(worker, floorType, production.typeId);
  const specialistBonusPercent = Math.round(getFloorSpecialistBonus(state.workers, floorId) * 100);
  const categoryBonus = (state.businessUpgrades?.[floorType as keyof typeof state.businessUpgrades] ?? 0) * 5;

  const baseValueCoin = typeConfig.batchValue * (1 + (bonuses.baseCoinBoostPercent ?? 0) / 100);
  const coinMultiplier = 1 + (bonuses.coinPercent + specialistBonusPercent + categoryBonus) / 100;
  const revenue = Math.floor(baseValueCoin * starMult.value * coinMultiplier * workerMultiplier);

  const baseValueXp = typeConfig.batchValue * (1 + (bonuses.baseXpBoostPercent ?? 0) / 100);
  const xpMultiplier = 1 + (bonuses.xpPercent + categoryBonus) / 100;
  const xpGained = Math.floor(baseValueXp * starMult.value * xpMultiplier * workerMultiplier);

  return {
    success: true,
    xpGained,
    state: {
      ...state,
      balance: state.balance + revenue,
      floors: updateProduction(state.floors, floorIdx, slotIdx, {
        typeId: production.typeId,
        stage: 'IDLE',
        stageStartedAt: 0,
      }),
      stats: { ...state.stats, totalCollected: state.stats.totalCollected + 1 },
      dailyTasks: now >= state.lastDailyReset ? {
        ...state.dailyTasks,
        progress: { ...state.dailyTasks.progress, goodsCollected: state.dailyTasks.progress.goodsCollected + 1 },
      } : state.dailyTasks,
      tutorialProgress: {
        ...state.tutorialProgress,
        coinsCollected: (state.tutorialProgress.coinsCollected ?? 0) + 1,
      },
    },
  };
}

function handleCollectAll(
  state: GameState,
  config: GameConfig,
  now: number,
  bonuses: { coinPercent: number; xpPercent: number },
): ProcessResult {
  if (state.gems < 1) return { success: false, state, error: 'Insufficient gems' };
  let current: GameState = { ...state, gems: state.gems - 1 };
  let totalXp = 0;
  for (let fi = 0; fi < current.floors.length; fi++) {
    for (let si = 0; si < current.floors[fi].productions.length; si++) {
      const prod = current.floors[fi].productions[si];
      const worker = getWorkerForSlot(current.workers, current.floors[fi].id, si);
      if (!worker) continue;
      const result = handleCollect(current, config, now, fi, si, prod, worker, bonuses);
      if (result.success) {
        totalXp += result.xpGained ?? 0;
        current = result.state;
      }
    }
  }
  return { success: true, state: current, xpGained: totalXp };
}

function handleListAll(
  state: GameState,
  config: GameConfig,
  now: number,
  bonuses: Parameters<typeof handleList>[6] = {},
): ProcessResult {
  if (state.gems < 1) return { success: false, state, error: 'Insufficient gems' };
  let current: GameState = { ...state, gems: state.gems - 1 };
  for (let fi = 0; fi < current.floors.length; fi++) {
    for (let si = 0; si < current.floors[fi].productions.length; si++) {
      const prod = current.floors[fi].productions[si];
      const result = handleList(current, config, now, fi, si, prod, bonuses);
      if (result.success) {
        current = result.state;
      }
    }
  }
  return { success: true, state: current };
}

function handleBuyAll(
  state: GameState,
  config: GameConfig,
  now: number,
  bonuses: Parameters<typeof handleBuy>[8] = {},
): ProcessResult {
  if (state.gems < 1) return { success: false, state, error: 'Insufficient gems' };
  let current: GameState = { ...state, gems: state.gems - 1 };
  for (let fi = 0; fi < current.floors.length; fi++) {
    for (let si = 0; si < current.floors[fi].productions.length; si++) {
      const floor = current.floors[fi];
      const prod = floor.productions[si];
      if (prod.stage !== 'IDLE' || !prod.typeId) continue;
      const worker = getWorkerForSlot(current.workers, floor.id, si);
      if (!worker) continue;
      const fakeCmd: Extract<Command, { type: 'buy' }> = {
        id: '', type: 'buy', floorId: floor.id, slotIdx: si, typeId: prod.typeId, timestamp: now,
      };
      const result = handleBuy(current, fakeCmd, config, now, fi, si, prod, worker, bonuses);
      if (result.success) {
        current = result.state;
      }
    }
  }
  return { success: true, state: current };
}

function handleUpgradeToSpecialist(
  state: GameState,
  command: Extract<Command, { type: 'upgrade_to_specialist' }>,
  config: GameConfig,
): ProcessResult {
  const worker = state.workers.find((w) => w.id === command.workerId);
  if (!worker) return { success: false, state, error: 'Worker not found' };
  if (worker.assignedFloorId === null) return { success: false, state, error: 'Worker not assigned' };
  if (worker.level !== 9) return { success: false, state, error: 'Worker must be level 9' };
  if (worker.isSpecialist) return { success: false, state, error: 'Already a specialist' };
  if (state.gems < SPECIALIST_UPGRADE_COST) return { success: false, state, error: 'Insufficient gems' };

  const floorConfig = config.floors.find((f) => f.id === worker.assignedFloorId);
  const floorType = floorConfig?.floorType ?? state.openedFloorTypes?.[String(worker.assignedFloorId)] ?? '';
  const floor = state.floors.find((f) => f.id === worker.assignedFloorId);
  const production = floor?.productions[worker.assignedSlotIdx!];
  const mood = getWorkerMood(worker, floorType, production?.typeId ?? null);
  if (mood !== 'good') return { success: false, state, error: 'Worker not at dream job' };

  return {
    success: true,
    state: {
      ...state,
      gems: state.gems - SPECIALIST_UPGRADE_COST,
      workers: state.workers.map((w) =>
        w.id === command.workerId ? { ...w, isSpecialist: true } : w,
      ),
    },
  };
}

function handleFireAndEvictWorker(
  state: GameState,
  command: Extract<Command, { type: 'fire_and_evict_worker' }>,
  config: GameConfig,
  now: number,
): ProcessResult {
  const worker = state.workers.find((w) => w.id === command.workerId);
  if (!worker) return { success: false, state, error: 'Worker not found' };
  if (worker.assignedFloorId === null) return { success: false, state, error: 'Worker not assigned' };
  if (worker.assignedSlotIdx === null) return { success: false, state, error: 'Worker slot not assigned' };

  const floorIdx = state.floors.findIndex((f) => f.id === worker.assignedFloorId);
  if (floorIdx === -1) return { success: false, state, error: 'Floor not found' };

  const slotIdx = worker.assignedSlotIdx!;
  const production = state.floors[floorIdx].productions[slotIdx];
  let floors = state.floors;

  if (production && (production.stage === 'DELIVERING' || production.stage === 'SELLING')) {
    const typeConfig = production.typeId ? config.productionTypes[production.typeId] : null;
    if (typeConfig) {
      const floorId = state.floors[floorIdx].id;
      const starMult = getFloorStarMultiplier(state, floorId);
      const duration = production.stage === 'DELIVERING'
        ? typeConfig.deliveryDuration
        : typeConfig.sellDuration * starMult.time;
      if (duration - (now - production.stageStartedAt) > 0) {
        return { success: false, state, error: 'Cannot fire during active production' };
      }
      floors = updateProduction(state.floors, floorIdx, slotIdx, {
        ...production,
        stage: 'IDLE',
        stageStartedAt: 0,
      });
    }
  }

  if (production && production.stage === 'READY_TO_LIST') {
    floors = updateProduction(floors, floorIdx, slotIdx, {
      ...production,
      stage: 'IDLE',
      stageStartedAt: 0,
    });
  }

  return {
    success: true,
    state: {
      ...state,
      floors,
      workers: state.workers.filter((w) => w.id !== command.workerId),
    },
  };
}

function handleUpgradeBusinessCategory(
  state: GameState,
  command: Extract<Command, { type: 'upgrade_business_category' }>,
): ProcessResult {
  const { floorType } = command;
  const currentLevel = state.businessUpgrades?.[floorType] ?? 0;
  if (currentLevel >= 40) {
    return { success: false, state, error: 'Max level reached' };
  }
  const cost = BUSINESS_UPGRADE_COSTS[currentLevel];
  const upgradedBusinessUpgrades = {
    ...(state.businessUpgrades ?? { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 }),
    [floorType]: currentLevel + 1,
  };
  if (cost.kind === 'gems') {
    if (state.gems < cost.gems) {
      return { success: false, state, error: 'Insufficient gems' };
    }
    return {
      success: true,
      xpGained: 0,
      state: {
        ...state,
        gems: state.gems - cost.gems,
        businessUpgrades: upgradedBusinessUpgrades,
        tutorialProgress: {
          ...state.tutorialProgress,
          businessUpgraded: (state.tutorialProgress.businessUpgraded ?? 0) + 1,
        },
      },
    };
  }
  if (state.balance < cost.coins) {
    return { success: false, state, error: 'Insufficient balance' };
  }
  const tokenBalance = state.tokens?.[floorType] ?? 0;
  if (tokenBalance < cost.tokens) {
    return { success: false, state, error: 'Insufficient tokens' };
  }
  return {
    success: true,
    xpGained: 0,
    state: {
      ...state,
      balance: state.balance - cost.coins,
      tokens: { ...state.tokens, [floorType]: tokenBalance - cost.tokens },
      businessUpgrades: upgradedBusinessUpgrades,
      tutorialProgress: {
        ...state.tutorialProgress,
        businessUpgraded: (state.tutorialProgress.businessUpgraded ?? 0) + 1,
      },
    },
  };
}

function handleUpgradeFloor(
  state: GameState,
  command: Extract<Command, { type: 'upgrade_floor' }>,
  config: GameConfig,
): ProcessResult {
  const { floorId } = command;
  const floorExists = state.floors.some((f) => f.id === floorId);
  if (!floorExists) return { success: false, state, error: 'Floor not found' };

  const floorType = resolveFloorType(state, config, floorId);
  if (!floorType) return { success: false, state, error: 'Floor not open' };

  const currentStars = state.floorStars?.[String(floorId)] ?? 0;
  if (currentStars >= 5) return { success: false, state, error: 'Floor already at max stars' };

  const cost = FLOOR_UPGRADE_COSTS[currentStars];

  if (state.gems < cost.gems) return { success: false, state, error: 'Insufficient gems' };

  const tokenKey = floorType as keyof typeof state.tokens;
  const tokenBalance = state.tokens?.[tokenKey] ?? 0;
  if (tokenBalance < cost.tokens) return { success: false, state, error: 'Insufficient tokens' };

  return {
    success: true,
    state: {
      ...state,
      gems: state.gems - cost.gems,
      tokens: { ...state.tokens, [tokenKey]: tokenBalance - cost.tokens },
      floorStars: { ...state.floorStars, [String(floorId)]: currentStars + 1 },
      tutorialProgress: {
        ...state.tutorialProgress,
        floorUpgraded: (state.tutorialProgress.floorUpgraded ?? 0) + 1,
      },
    },
  };
}

function handleClaimTutorialTask(
  state: GameState,
  command: Extract<Command, { type: 'claim_tutorial_task' }>,
  _playerLevel: number,
): ProcessResult {
  const { taskIndex } = command;
  if (taskIndex !== state.tutorialTasks.currentIndex) {
    return { success: false, state, error: 'Wrong task index' };
  }
  const task = TUTORIAL_TASKS[taskIndex];
  if (!task) return { success: false, state, error: 'Unknown task index' };

  const delta = getTutorialDelta(
    state.tutorialProgress,
    state.tutorialTasks.snapshot,
    task.progressSource,
  );
  if (delta < task.threshold) {
    return { success: false, state, error: 'Task not complete' };
  }

  const nextIndex = taskIndex + 1;
  const nextTask = TUTORIAL_TASKS[nextIndex];
  const nextSnapshot = nextTask
    ? {
        ...state.tutorialTasks.snapshot,
        [nextTask.progressSource]: Math.max(
          0,
          (state.tutorialProgress[nextTask.progressSource] ?? 0) - nextTask.threshold,
        ),
      }
    : state.tutorialTasks.snapshot;

  return {
    success: true,
    state: {
      ...state,
      balance: state.balance + task.reward.coins,
      gems: state.gems + task.reward.gems,
      tutorialTasks: {
        ...state.tutorialTasks,
        currentIndex: nextIndex,
        snapshot: nextSnapshot,
      },
    },
  };
}

function handleClaimTutorialFinal(state: GameState): ProcessResult {
  if (state.tutorialTasks.currentIndex < TUTORIAL_TASKS.length) {
    return { success: false, state, error: 'Not all tasks complete' };
  }
  if (state.tutorialTasks.claimedFinal) {
    return { success: false, state, error: 'Already claimed' };
  }
  return {
    success: true,
    state: {
      ...state,
      balance: state.balance + FINAL_REWARD.coins,
      gems: state.gems + FINAL_REWARD.gems,
      tutorialTasks: { ...state.tutorialTasks, claimedFinal: true },
    },
  };
}

function handleBuyBoost(
  state: GameState,
  command: Extract<Command, { type: 'buy_boost' }>,
  now: number,
): ProcessResult {
  if (state.gems < command.gemCost) {
    return { success: false, state, error: 'Insufficient gems' };
  }

  const knownPkg = BOOST_PACKAGES.find(
    (p) => p.boostType === command.boostType && p.percent === command.percent && p.durationMs === command.durationMs && p.gemCost === command.gemCost
  );
  if (!knownPkg) {
    return { success: false, state, error: 'Invalid boost package' };
  }

  let { coinBoostPercent, xpBoostPercent, coinBoostExpiresAt, xpBoostExpiresAt } = state;

  if (command.boostType === 'coin') {
    const active = now < coinBoostExpiresAt;
    coinBoostPercent   = Math.min(300, (active ? coinBoostPercent : 0) + command.percent);
    coinBoostExpiresAt = Math.max(now, coinBoostExpiresAt) + command.durationMs;
  } else {
    const active = now < xpBoostExpiresAt;
    xpBoostPercent   = Math.min(300, (active ? xpBoostPercent : 0) + command.percent);
    xpBoostExpiresAt = Math.max(now, xpBoostExpiresAt) + command.durationMs;
  }

  return {
    success: true,
    state: {
      ...state,
      gems: state.gems - command.gemCost,
      coinBoostPercent,
      xpBoostPercent,
      coinBoostExpiresAt,
      xpBoostExpiresAt,
    },
  };
}

function updateProduction(
  floors: GameState['floors'],
  floorIdx: number,
  slotIdx: number,
  newProduction: GameState['floors'][0]['productions'][0],
): GameState['floors'] {
  return floors.map((floor, fi) => {
    if (fi !== floorIdx) return floor;
    return {
      ...floor,
      productions: floor.productions.map((prod, si) => {
        if (si !== slotIdx) return prod;
        return newProduction;
      }),
    };
  });
}
