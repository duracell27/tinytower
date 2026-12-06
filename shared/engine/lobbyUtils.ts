import type { GameState, GameConfig, Visitor, VisitorRole } from '../types';
import { HAIR_COLORS } from '../config/workerNames';
import { DAILY_TASKS, getTaskProgress } from '../config/dailyTasksConfig';
import { FLOOR_STAR_MULTIPLIERS } from '../config/floorUpgradeConfig';
import { warehouseCapacity } from '../config/warehouseUpgradeConfig';

function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function calculateTip(
  role: VisitorRole,
  targetFloor: number,
  elevatorLevel: number,
  config: GameConfig,
): number {
  if (role === 'businessman') {
    return config.lobbyConfig.businessmanFallbackBase * elevatorLevel * targetFloor;
  }
  return config.lobbyConfig.guestTipBase * elevatorLevel * targetFloor;
}

export function getDailyTipsTargets(
  elevatorLevel: number,
  lobbyCapacity: number,
  config: GameConfig,
): { stage1: number; stage2: number } {
  const stage1 = Math.round(config.lobbyConfig.dailyTipsBaseTarget * Math.sqrt(elevatorLevel * lobbyCapacity / 5));
  return { stage1, stage2: stage1 * 3 };
}

export function calculateElevatorUpgradeCost(currentLevel: number): number {
  return currentLevel + 1;
}

export function calculateLobbyUpgradeCost(): number {
  return 5;
}

export function getMaxElevatorLevel(floorCount: number): number {
  return floorCount;
}

export function getMaxLobbyCapacity(): number {
  return 50;
}

function getMidnightBefore(timestamp: number): number {
  const d = new Date(timestamp);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function checkDailyReset(state: GameState, commandTimestamp: number): GameState {
  if (state.lastDailyReset === 0) {
    return { ...state, lastDailyReset: getMidnightBefore(commandTimestamp) };
  }

  const nextMidnight = state.lastDailyReset + 24 * 60 * 60 * 1000;
  if (commandTimestamp >= nextMidnight) {
    const MATERIAL_TYPES = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'] as const;
    const visibleTaskKeys = new Set<string>(DAILY_TASKS.filter((t) => !t.hidden).map((t) => t.key));
    const completedCount = state.dailyTasks.claimed.filter((key) => visibleTaskKeys.has(key)).length;
    const dailyMaterialType = MATERIAL_TYPES[Math.floor(Math.random() * MATERIAL_TYPES.length)];

    return {
      ...state,
      dailyTips: 0,
      dailyGemsCollected: 0,
      dailyTipsStage1Claimed: false,
      dailyTipsStage2Claimed: false,
      dailyFillLobbyUses: 0,
      lastDailyReset: getMidnightBefore(commandTimestamp),
      businessmanTask: state.businessmanTask?.status === 'active' ? null : (state.businessmanTask ?? null),
      dailyTasks: {
        progress: {
          visitorsLifted: 0, vipsLifted: 0, goodsBought: 0, residentsAdded: 0,
          gemsPurchased: 0, goodsCollected: 0, floorsBuilt: 0, floorsStarted: 0, residentsEvicted: 0, goodsListed: 0,
        },
        claimed: [],
        doubleRewardActive: completedCount >= 7,
        dailyMaterialType,
      },
    };
  }

  return state;
}

export function generateRandomVisitorRole(
  state: GameState,
  config: GameConfig,
  now: number,
  playerLevel = 1,
  extraGemExchangeLimit = 0,
): { role: VisitorRole; targetFloor: number; isVip: boolean } {
  const totalFloors = state.floors.length + 1;
  const isVip = Math.random() < 0.02;

  // Check if stage is still actively running (not yet expired by wall clock)
  const isActiveDelivering = (p: { stage: string; typeId: string | null; stageStartedAt: number }) =>
    p.stage === 'DELIVERING' &&
    p.typeId != null &&
    now - p.stageStartedAt < (config.productionTypes[p.typeId]?.deliveryDuration ?? 0);

  const isActiveSelling = (floorId: number, p: { stage: string; typeId: string | null; stageStartedAt: number }) => {
    if (p.stage !== 'SELLING' || p.typeId == null) return false;
    const stars = state.floorStars?.[String(floorId)] ?? 0;
    const starMult = FLOOR_STAR_MULTIPLIERS[stars] ?? FLOOR_STAR_MULTIPLIERS[0];
    return now - p.stageStartedAt < (config.productionTypes[p.typeId]?.sellDuration ?? 0) * starMult.time;
  };

  const hasDelivering = state.floors.some((f) => f.productions.some(isActiveDelivering));
  const hasSelling = state.floors.some((f) => f.productions.some((p) => isActiveSelling(f.id, p)));

  const hotelOccupied = state.workers.filter((w) => w.assignedFloorId === null).length;
  const hotelFull = hotelOccupied >= state.hotelCapacity;
  const randomFloor = () =>
    hotelFull && totalFloors > 1
      ? 2 + Math.floor(Math.random() * (totalFloors - 1))
      : 1 + Math.floor(Math.random() * totalFloors);

  // When floors have empty worker slots and hotel has room, boost floor-1 chance to 25%
  // so players aren't stuck waiting for workers at high floor counts (1/N becomes too rare).
  const floorsNeedingWorkers = !hotelFull
    ? state.floors.filter(f => state.workers.filter(w => w.assignedFloorId === f.id).length < f.productions.length).length
    : 0;
  const randomFloorForGuest = (): number => {
    if (hotelFull && totalFloors > 1) return 2 + Math.floor(Math.random() * (totalFloors - 1));
    if (floorsNeedingWorkers > 0 && Math.random() < 0.10) return 1;
    return 1 + Math.floor(Math.random() * totalFloors);
  };

  const toolsTotal = (t: GameState['tools']) =>
    (t.briks ?? 0) + (t.glass ?? 0) + (t.nails ?? 0) + (t.screw ?? 0) + (t.wood ?? 0) + (t.cement ?? 0);
  const warehouseFull = toolsTotal(state.tools) >= warehouseCapacity(state.warehouseLevel ?? 0);

  // higher builder chance when a floor is actively under construction; skip if warehouse is full
  const builderChance = warehouseFull ? 0 : state.underConstruction.length > 0 ? 0.10 : 0.02;
  if (builderChance > 0 && Math.random() < builderChance) {
    return { role: 'builder', targetFloor: randomFloor(), isVip };
  }

  const gemLimit = config.lobbyConfig.dailyGemLimitBase + playerLevel + extraGemExchangeLimit;
  const hasGemsLeft = state.dailyGemsCollected < gemLimit;
  // businessman appears more often while daily gems are still available
  const businessmanChance = hasGemsLeft ? 0.15 : 0.05;

  let role: VisitorRole;
  const businessmanRoll = Math.random();

  if (businessmanRoll < businessmanChance) {
    role = 'businessman';
  } else {
    if (hasDelivering && hasSelling) {
      const r = Math.random();
      if (r < 0.50) role = 'guest';
      else if (r < 0.75) role = 'deliverer';
      else role = 'seller';
    } else if (hasDelivering) {
      role = Math.random() < 0.75 ? 'guest' : 'deliverer';
    } else if (hasSelling) {
      role = Math.random() < 0.75 ? 'guest' : 'seller';
    } else {
      role = 'guest';
    }
  }

  let targetFloor: number;
  if (role === 'businessman') {
    targetFloor = 2 + Math.floor(Math.random() * (totalFloors - 1));
  } else if (role === 'deliverer') {
    const deliveringFloors = state.floors.filter((f) => f.productions.some(isActiveDelivering));
    if (deliveringFloors.length === 0) {
      targetFloor = randomFloor();
    } else {
      targetFloor = deliveringFloors[Math.floor(Math.random() * deliveringFloors.length)].id;
    }
  } else if (role === 'seller') {
    const sellingFloors = state.floors.filter((f) => f.productions.some((p) => isActiveSelling(f.id, p)));
    if (sellingFloors.length === 0) {
      targetFloor = randomFloor();
    } else {
      targetFloor = sellingFloors[Math.floor(Math.random() * sellingFloors.length)].id;
    }
  } else {
    targetFloor = randomFloorForGuest();
  }

  return { role, targetFloor, isVip };
}

export function generateVisitorAppearance(): { id: string; hairColor: string; female: boolean } {
  return {
    id: uuid(),
    hairColor: HAIR_COLORS[Math.floor(Math.random() * HAIR_COLORS.length)],
    female: Math.random() < 0.5,
  };
}

export function getFillLobbyCost(uses: number): number {
  if (uses < 5)  return 1;
  if (uses < 10) return 2;
  if (uses < 15) return 3;
  return 5;
}

/** @deprecated use generateRandomVisitorRole + generateVisitorAppearance separately */
export function generateRandomVisitor(state: GameState, config: GameConfig, now = Date.now()): Visitor {
  const { role, targetFloor, isVip } = generateRandomVisitorRole(state, config, now, 1);
  return {
    ...generateVisitorAppearance(),
    role,
    isVip,
    targetFloor,
  };
}
