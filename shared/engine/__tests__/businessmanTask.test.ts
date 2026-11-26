import { processCommand } from '../processCommand';
import { createInitialState } from '../../config/gameConfig';
import type { GameState, GameConfig, BusinessmanTask } from '../../types';
import { generateBusinessmanTask } from '../../config/businessmanTaskConfig';

const now = Date.now();

const testConfig: GameConfig = {
  floorTypes: {
    green: {
      shirtColor: '#62B23F', accent: '#4E9A2E',
      businesses: [
        { name: 'Coffee Shop', dreamJobs: ['coffee_shop', 'bookstore'] },
      ],
    },
  },
  floors: [
    { id: 1, slots: 2, floorType: 'green', availableTypes: ['coffee_shop', 'bookstore'] },
  ],
  productionTypes: {
    coffee_shop: { buyCost: 10, deliveryDuration: 5000, sellDuration: 10000, batchValue: 25 },
    bookstore:   { buyCost: 50, deliveryDuration: 15000, sellDuration: 30000, batchValue: 120 },
  },
  startingBalance: 100,
  hotelCapacity: 10,
  lobbyConfig: {
    visitorSpawnInterval: 120_000,
    dailyTipsBaseTarget: 10_000,
    dailyTipsStage1Reward: 2,
    dailyTipsStage2Reward: 3,
    dailyGemLimitBase: 15,
    guestTipBase: 10,
    businessmanFallbackBase: 100,
    deliverySpeedBonus: 0.05,
    sellSpeedBonus: 0.05,
    elevatorUpgradeBaseCost: 3,
    lobbyUpgradeBaseCost: 5,
    lobbyUpgradeSeats: 3,
    defaultLobbyCapacity: 10,
  },
  floorUnlocks: [],
};

const playerLevel = 5;
const bonuses = { coinPercent: 0, xpPercent: 0 };
// gem limit = dailyGemLimitBase(15) + playerLevel(5) = 20
const gemLimit = testConfig.lobbyConfig.dailyGemLimitBase + playerLevel;

function makeState(overrides?: Partial<GameState>): GameState {
  return { ...createInitialState(testConfig), ...overrides };
}

function makeDailyTasks(progressOverrides?: Partial<{
  visitorsLifted: number;
  vipsLifted: number;
  goodsBought: number;
  residentsAdded: number;
  gemsPurchased: number;
  goodsCollected: number;
  floorsBuilt: number;
  floorsStarted: number;
  residentsEvicted: number;
  goodsListed: number;
}>) {
  return {
    progress: {
      visitorsLifted: 0, vipsLifted: 0, goodsBought: 0, residentsAdded: 0,
      gemsPurchased: 0, goodsCollected: 0, floorsBuilt: 0, floorsStarted: 0,
      residentsEvicted: 0, goodsListed: 0,
      ...progressOverrides,
    },
    claimed: [] as string[],
    doubleRewardActive: false as const,
  };
}

const availableTask: BusinessmanTask = {
  taskType: 'visitorsLifted',
  threshold: 50,
  progressAtStart: 0,
  acceptedDayReset: 0,
  reward: { type: 'gems', amount: 1 },
  status: 'available',
};

const activeTask: BusinessmanTask = {
  taskType: 'visitorsLifted',
  threshold: 50,
  progressAtStart: 0,
  acceptedDayReset: 0,
  reward: { type: 'gems', amount: 1 },
  status: 'active',
};

// ─── collect_tip ─────────────────────────────────────────────────────────────

describe('collect_tip businessman task', () => {
  it('gems exhausted + task payload → sets businessmanTask as available, no coins', () => {
    const task = generateBusinessmanTask(5, 8, () => 0);
    const state = makeState({
      dailyGemsCollected: gemLimit,
      lobbyVisitors: [{ id: 'v1', role: 'businessman', isVip: false, targetFloor: 1 }],
      elevatorFloor: 1,
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'collect_tip', timestamp: now, businessmanTask: task },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.businessmanTask?.status).toBe('available');
    expect(result.state.balance).toBe(state.balance); // no coins given
  });

  it('gems exhausted + task payload + task already active → no new task, coins given', () => {
    const task = generateBusinessmanTask(5, 8, () => 0);
    const state = makeState({
      dailyGemsCollected: gemLimit,
      businessmanTask: activeTask,
      lobbyVisitors: [{ id: 'v1', role: 'businessman', isVip: false, targetFloor: 1 }],
      elevatorFloor: 1,
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'collect_tip', timestamp: now, businessmanTask: task },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    // task unchanged
    expect(result.state.businessmanTask).toEqual(activeTask);
    // coins given instead
    expect(result.state.balance).toBeGreaterThan(state.balance);
  });

  it('gems not exhausted → gives gem, task payload ignored', () => {
    const task = generateBusinessmanTask(5, 8, () => 0);
    const state = makeState({
      dailyGemsCollected: 0,
      lobbyVisitors: [{ id: 'v1', role: 'businessman', isVip: false, targetFloor: 1 }],
      elevatorFloor: 1,
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'collect_tip', timestamp: now, businessmanTask: task },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.state.gems).toBe(state.gems + 1);
    expect(result.state.businessmanTask).toBeNull();
  });
});

// ─── accept_businessman_task ──────────────────────────────────────────────────

describe('accept_businessman_task', () => {
  it('available task → status active, progressAtStart set, acceptedDayReset = lastDailyReset', () => {
    const state = makeState({
      businessmanTask: availableTask,
      dailyTasks: makeDailyTasks({ visitorsLifted: 42 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'accept_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.businessmanTask?.status).toBe('active');
    expect(result.state.businessmanTask?.progressAtStart).toBe(42);
    expect(result.state.businessmanTask?.acceptedDayReset).toBe(state.lastDailyReset);
  });

  it('no task → returns failure', () => {
    const state = makeState({ businessmanTask: null });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'accept_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(false);
  });

  it('already active task → returns failure', () => {
    const state = makeState({ businessmanTask: activeTask });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'accept_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(false);
  });
});

// ─── cancel_businessman_task ──────────────────────────────────────────────────

describe('cancel_businessman_task', () => {
  it('active task → task cleared', () => {
    const state = makeState({ businessmanTask: activeTask });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'cancel_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.businessmanTask).toBeNull();
  });

  it('no task → still succeeds, state unchanged', () => {
    const state = makeState({ businessmanTask: null });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'cancel_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.businessmanTask).toBeNull();
  });
});

// ─── claim_businessman_task ───────────────────────────────────────────────────

describe('claim_businessman_task', () => {
  it('sufficient progress + gem reward → gems applied, task cleared', () => {
    const task: BusinessmanTask = {
      taskType: 'visitorsLifted',
      threshold: 10,
      progressAtStart: 0,
      acceptedDayReset: 0,
      reward: { type: 'gems', amount: 2 },
      status: 'active',
    };
    const state = makeState({
      businessmanTask: task,
      dailyTasks: makeDailyTasks({ visitorsLifted: 15 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(state.gems + 2);
    expect(result.state.businessmanTask).toBeNull();
  });

  it('sufficient progress + coins reward → balance increased, task cleared', () => {
    const task: BusinessmanTask = {
      taskType: 'visitorsLifted',
      threshold: 10,
      progressAtStart: 5,
      acceptedDayReset: 0,
      reward: { type: 'coins', amount: 500 },
      status: 'active',
    };
    const state = makeState({
      businessmanTask: task,
      dailyTasks: makeDailyTasks({ visitorsLifted: 20 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(state.balance + 500);
    expect(result.state.businessmanTask).toBeNull();
  });

  it('insufficient progress → returns failure, task unchanged', () => {
    const task: BusinessmanTask = {
      taskType: 'visitorsLifted',
      threshold: 10,
      progressAtStart: 0,
      acceptedDayReset: 0,
      reward: { type: 'gems', amount: 2 },
      status: 'active',
    };
    const state = makeState({
      businessmanTask: task,
      dailyTasks: makeDailyTasks({ visitorsLifted: 5 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(false);
    expect(result.state.businessmanTask).toEqual(task);
  });

  it('daily reset happened after accept → task cleared, no reward', () => {
    const task: BusinessmanTask = {
      taskType: 'visitorsLifted',
      threshold: 10,
      progressAtStart: 50,
      acceptedDayReset: now - 100_000,
      reward: { type: 'gems', amount: 2 },
      status: 'active',
    };
    const newDailyReset = now - 50_000;
    const state = makeState({
      businessmanTask: task,
      lastDailyReset: newDailyReset,
      dailyTasks: makeDailyTasks({ visitorsLifted: 5 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.businessmanTask).toBeNull();
    expect(result.state.gems).toBe(state.gems); // no reward
  });

  it('no task → returns failure', () => {
    const state = makeState({ businessmanTask: null });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(false);
  });

  it('available (not yet accepted) task → returns failure', () => {
    const state = makeState({ businessmanTask: availableTask });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(false);
  });

  it('xp reward → xpGained returned, task cleared, state unchanged (no playerXp)', () => {
    const task: BusinessmanTask = {
      taskType: 'residentsAdded',
      threshold: 5,
      progressAtStart: 0,
      acceptedDayReset: 0,
      reward: { type: 'xp', percent: 1 },
      status: 'active',
    };
    const state = makeState({
      businessmanTask: task,
      dailyTasks: makeDailyTasks({ residentsAdded: 10 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.xpGained).toBeGreaterThan(0);
    expect(result.state.businessmanTask).toBeNull();
  });

  it('material reward → tools count increased, task cleared', () => {
    const task: BusinessmanTask = {
      taskType: 'goodsCollected',
      threshold: 5,
      progressAtStart: 0,
      acceptedDayReset: 0,
      reward: { type: 'material', tool: 'briks', count: 2 },
      status: 'active',
    };
    const state = makeState({
      businessmanTask: task,
      dailyTasks: makeDailyTasks({ goodsCollected: 10 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.tools.briks).toBe(state.tools.briks + 2);
    expect(result.state.businessmanTask).toBeNull();
  });

  it('token reward → token count increased, task cleared', () => {
    const task: BusinessmanTask = {
      taskType: 'vipsLifted',
      threshold: 5,
      progressAtStart: 0,
      acceptedDayReset: 0,
      reward: { type: 'token', color: 'blue', count: 1 },
      status: 'active',
    };
    const state = makeState({
      businessmanTask: task,
      dailyTasks: makeDailyTasks({ vipsLifted: 10 }),
    });
    const result = processCommand(
      state,
      { id: 'cmd1', type: 'claim_businessman_task', timestamp: now },
      testConfig, now, playerLevel, bonuses,
    );
    expect(result.success).toBe(true);
    expect(result.state.tokens.blue).toBe(state.tokens.blue + 1);
    expect(result.state.businessmanTask).toBeNull();
  });
});
