import type { GameState } from '../types';

export type BusinessmanTaskType =
  | 'visitorsLifted'
  | 'vipsLifted'
  | 'goodsCollected'
  | 'goodsListed'
  | 'goodsBought'
  | 'residentsAdded';

type ToolKey = 'briks' | 'glass' | 'nails' | 'screw' | 'wood' | 'cement';
type TokenColor = 'green' | 'blue' | 'yellow' | 'purple' | 'red';

export type BusinessmanTaskReward =
  | { type: 'coins'; amount: number }
  | { type: 'gems'; amount: number }
  | { type: 'coinBoost'; percent: 50; durationMs: number }
  | { type: 'xpBoost'; percent: 50; durationMs: number }
  | { type: 'xp'; percent: 1 }
  | { type: 'material'; tool: ToolKey; count: number }
  | { type: 'token'; color: TokenColor; count: number };

export interface BusinessmanTaskConfig {
  taskType: BusinessmanTaskType;
  threshold: number;
  progressAtStart: number;
  acceptedDayReset: number;
  reward: BusinessmanTaskReward;
  status: 'available' | 'active';
}

// Task type array — order is significant (index 0 = visitorsLifted)
const TASK_TYPES: BusinessmanTaskType[] = [
  'visitorsLifted',
  'vipsLifted',
  'goodsCollected',
  'goodsListed',
  'goodsBought',
  'residentsAdded',
];

// THRESHOLDS[taskType][tierIndex][variantIndex]
// tierIndex 0–3, variantIndex 0=easy, 1=medium, 2=hard
const THRESHOLDS: Record<BusinessmanTaskType, [[number, number, number], [number, number, number], [number, number, number], [number, number, number]]> = {
  visitorsLifted: [[100, 160, 250], [160, 260, 400], [260, 415, 650], [420, 600, 900]],
  vipsLifted:     [[8,   13,  20],  [13,  20,  32],  [20,  32,  50],  [32,  50,  80]],
  goodsCollected: [[32,  50,  80],  [50,  80,  130], [80,  130, 200], [210, 335, 525]],
  goodsListed:    [[20,  32,  50],  [32,  50,  80],  [50,  80,  130], [100, 160, 250]],
  goodsBought:    [[12,  20,  32],  [20,  32,  50],  [32,  50,  80],  [65,  100, 160]],
  residentsAdded: [[7,   11,  18],  [11,  18,  28],  [18,  28,  45],  [28,  45,  70]],
};

const TOOL_KEYS: ToolKey[] = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'];
const TOKEN_COLORS: TokenColor[] = ['green', 'blue', 'yellow', 'purple', 'red'];

function getTierIndex(
  taskType: BusinessmanTaskType,
  playerLevel: number,
  floorsCount: number,
): number {
  const usesLevel = taskType === 'visitorsLifted' || taskType === 'vipsLifted';
  const v = usesLevel ? playerLevel : floorsCount;
  return v <= 10 ? 0 : v <= 25 ? 1 : v <= 45 ? 2 : 3;
}

/**
 * Generate a businessman mini-task.
 * rand() is called exactly 3 times:
 *   1. taskType index
 *   2. variant index (easy / medium / hard)
 *   3. reward pool index
 */
export function generateBusinessmanTask(
  playerLevel: number,
  floorsCount: number,
  rand: () => number,
): BusinessmanTaskConfig {
  // Call 1: taskType
  const taskTypeIndex = Math.min(Math.floor(rand() * TASK_TYPES.length), TASK_TYPES.length - 1);
  const taskType = TASK_TYPES[taskTypeIndex];

  // Call 2: variant (0 = easy, 1 = medium, 2 = hard)
  const variantIndex = Math.min(Math.floor(rand() * 3), 2);

  const tierIndex = getTierIndex(taskType, playerLevel, floorsCount);
  const threshold = THRESHOLDS[taskType][tierIndex][variantIndex];

  // Build reward pool for this task type and tier
  let rewardPool: string[];
  if (taskType === 'visitorsLifted') {
    rewardPool = ['coins', 'coinBoost'];
  } else if (taskType === 'vipsLifted') {
    rewardPool = ['gems', 'xpBoost', 'token'];
  } else if (taskType === 'goodsCollected') {
    rewardPool = tierIndex >= 3
      ? ['coins', 'material', 'coinBoost', 'gems']
      : ['coins', 'material', 'coinBoost'];
  } else if (taskType === 'goodsListed') {
    rewardPool = tierIndex >= 3
      ? ['coins', 'material', 'coinBoost']
      : ['coins', 'material'];
  } else if (taskType === 'goodsBought') {
    rewardPool = tierIndex >= 3
      ? ['coins', 'material', 'gems']
      : ['coins', 'material'];
  } else {
    // residentsAdded
    rewardPool = tierIndex >= 3
      ? ['coins', 'xpBoost', 'xp', 'token']
      : ['coins', 'xpBoost'];
  }

  // Call 3: reward pool index
  const rewardIndex = Math.min(Math.floor(rand() * rewardPool.length), rewardPool.length - 1);
  const rewardType = rewardPool[rewardIndex];

  let reward: BusinessmanTaskReward;
  if (rewardType === 'coins') {
    reward = { type: 'coins', amount: threshold * 15 * playerLevel };
  } else if (rewardType === 'gems') {
    reward = { type: 'gems', amount: variantIndex + 1 };
  } else if (rewardType === 'coinBoost') {
    reward = { type: 'coinBoost', percent: 50, durationMs: 3_600_000 };
  } else if (rewardType === 'xpBoost') {
    reward = { type: 'xpBoost', percent: 50, durationMs: 3_600_000 };
  } else if (rewardType === 'xp') {
    reward = { type: 'xp', percent: 1 };
  } else if (rewardType === 'material') {
    reward = {
      type: 'material',
      tool: TOOL_KEYS[variantIndex % TOOL_KEYS.length],
      count: variantIndex + 1,
    };
  } else {
    // token
    reward = {
      type: 'token',
      color: TOKEN_COLORS[variantIndex % TOKEN_COLORS.length],
      count: variantIndex + 1,
    };
  }

  return {
    taskType,
    threshold,
    progressAtStart: 0,
    acceptedDayReset: 0,
    reward,
    status: 'available',
  };
}

/**
 * Get current progress for a businessman task type from game state.
 */
export function getBusinessmanTaskProgress(
  state: Pick<GameState, 'dailyTasks'>,
  taskType: BusinessmanTaskType,
): number {
  return state.dailyTasks.progress[taskType] ?? 0;
}
