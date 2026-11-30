import type { GameState, BusinessmanTask, BusinessmanTaskType, BusinessmanTaskReward, ToolKey, TokenColor } from '../types';

export const BUSINESSMAN_TASK_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour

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
): BusinessmanTask {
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

  const COIN_MULTIPLIERS: Record<BusinessmanTaskType, number> = {
    visitorsLifted: 8,
    vipsLifted:     40,
    goodsCollected: 12,
    goodsListed:    12,
    goodsBought:    18,
    residentsAdded: 40,
  };

  let reward: BusinessmanTaskReward;
  if (rewardType === 'coins') {
    reward = { type: 'coins', amount: threshold * COIN_MULTIPLIERS[taskType] * playerLevel };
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
 * Validate a businessman task payload from a client command.
 * Returns false if any field is out of range (possible tampering).
 */
export function isValidBusinessmanTask(
  task: BusinessmanTask,
  playerLevel: number,
  floorsCount: number,
): boolean {
  if (!TASK_TYPES.includes(task.taskType)) return false;
  const tierIndex = getTierIndex(task.taskType, playerLevel, floorsCount);
  const validThresholds = THRESHOLDS[task.taskType][tierIndex];
  if (!(validThresholds as readonly number[]).includes(task.threshold)) return false;

  const reward = task.reward;
  if (reward.type === 'gems') {
    if (reward.amount < 1 || reward.amount > 3) return false;
  } else if (reward.type === 'coinBoost' || reward.type === 'xpBoost') {
    if (reward.durationMs !== 3_600_000) return false;
  } else if (reward.type === 'material') {
    if (reward.count < 1 || reward.count > 3) return false;
  } else if (reward.type === 'token') {
    if (reward.count < 1 || reward.count > 3) return false;
  } else if (reward.type === 'coins') {
    const multipliers: Record<BusinessmanTaskType, number> = {
      visitorsLifted: 8,
      vipsLifted:     40,
      goodsCollected: 12,
      goodsListed:    12,
      goodsBought:    18,
      residentsAdded: 40,
    };
    const expected = task.threshold * multipliers[task.taskType] * playerLevel;
    if (reward.amount !== expected) return false;
  }

  return true;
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
