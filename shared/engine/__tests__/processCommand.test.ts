import { processCommand } from '../processCommand';
import { createInitialState, gameConfig } from '../../config/gameConfig';
import type { GameState, GameConfig, Command, Worker } from '../../types';
import { WAREHOUSE_MAX_LEVEL } from '../../config/warehouseUpgradeConfig';
import { DAILY_TASKS } from '../../config/dailyTasksConfig';

const testConfig: GameConfig = {
  floorTypes: {
    green: {
      shirtColor: '#62B23F', accent: '#4E9A2E',
      businesses: [
        { name: 'Coffee Shop',   dreamJobs: ['coffee_shop', 'bookstore'] },
        { name: 'Coffee Shop 2', dreamJobs: ['coffee_shop', 'bookstore'] },
      ],
    },
  },
  floors: [
    { id: 1, slots: 2, floorType: 'green', availableTypes: ['coffee_shop', 'bookstore'] },
  ],
  productionTypes: {
    coffee_shop: { buyCost: 10, deliveryDuration: 5000, sellDuration: 10000, batchValue: 25 },
    bookstore: { buyCost: 50, deliveryDuration: 15000, sellDuration: 30000, batchValue: 120 },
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
  floorUnlocks: [
    {
      floorId: 5,
      price: 10,
      currency: 'gems' as const,
      constructionDurationMs: 60000,
      requiredToolSlots: 1,
      requiredToolCount: 1,
    },
    {
      floorId: 6,
      price: 50,
      currency: 'coins' as const,
      constructionDurationMs: 60000,
      requiredToolSlots: 1,
      requiredToolCount: 2,
    },
  ],
};

function makeWorker(overrides?: Partial<Worker>): Worker {
  return {
    id: 'w1', name: 'Test', female: false, floorType: 'green',
    dreamJob: 'coffee_shop', level: 5, hairColor: '#5C3A22',
    assignedFloorId: null, assignedSlotIdx: null,
    isSpecialist: false,
    ...overrides,
  };
}

function makeState(overrides?: Partial<GameState>): GameState {
  return { ...createInitialState(testConfig), ...overrides };
}

function stateWithWorker(slotIdx = 0): GameState {
  return makeState({
    workers: [makeWorker({ assignedFloorId: 1, assignedSlotIdx: slotIdx })],
  });
}

function buyCmd(overrides?: Partial<Extract<Command, { type: 'buy' }>>): Command {
  return { id: 'cmd-1', type: 'buy', floorId: 1, slotIdx: 0, typeId: 'coffee_shop', timestamp: 1000, ...overrides };
}

function stateWithTwoWorkers(): GameState {
  return makeState({
    workers: [
      makeWorker({ id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0 }),
      makeWorker({ id: 'w2', assignedFloorId: 1, assignedSlotIdx: 1 }),
    ],
  });
}

function listCmd(overrides?: Partial<Extract<Command, { type: 'list' }>>): Command {
  return { id: 'cmd-2', type: 'list', floorId: 1, slotIdx: 0, timestamp: 7000, ...overrides };
}

function collectCmd(overrides?: Partial<Extract<Command, { type: 'collect' }>>): Command {
  return { id: 'cmd-3', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 18000, ...overrides };
}

function assignCmd(overrides?: Record<string, unknown>): Command {
  return { id: 'cmd-a', type: 'assign_worker', workerId: 'w1', floorId: 1, slotIdx: 0, timestamp: 1000, ...overrides } as Command;
}

function fireCmd(overrides?: Record<string, unknown>): Command {
  return { id: 'cmd-f', type: 'fire_worker', workerId: 'w1', timestamp: 1000, ...overrides } as Command;
}

function evictCmd(overrides?: Record<string, unknown>): Command {
  return { id: 'cmd-e', type: 'evict_worker', workerId: 'w1', timestamp: 1000, ...overrides } as Command;
}

describe('processCommand', () => {
  describe('buy command', () => {
    it('succeeds on IDLE slot with sufficient balance', () => {
      const state = stateWithWorker();
      const result = processCommand(state, buyCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      // buyCost=10, worker level=5, discount=5%, effective=floor(10*0.95)=9
      expect(result.state.balance).toBe(91);
      expect(result.state.floors[0].productions[0].stage).toBe('DELIVERING');
      expect(result.state.floors[0].productions[0].typeId).toBe('coffee_shop');
      expect(result.state.floors[0].productions[0].stageStartedAt).toBe(1000);
    });

    it('fails with insufficient balance', () => {
      const state = stateWithWorker();
      state.balance = 5;
      const result = processCommand(state, buyCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.state.balance).toBe(5);
    });

    it('fails when slot is not IDLE', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 500 };
      const result = processCommand(state, buyCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails when typeId is not available on the floor', () => {
      const result = processCommand(
        stateWithWorker(),
        buyCmd({ typeId: 'electronics' }),
        testConfig,
        1000,
      );
      expect(result.success).toBe(false);
    });

    it('fails when typeId does not exist in config', () => {
      const result = processCommand(
        stateWithWorker(),
        buyCmd({ typeId: 'nonexistent' }),
        testConfig,
        1000,
      );
      expect(result.success).toBe(false);
    });

    it('rejects type change on slot with permanent typeId', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 };
      const result = processCommand(state, buyCmd({ typeId: 'bookstore' }), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('accepts repeat buy with same typeId after collect', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 };
      const result = processCommand(state, buyCmd({ typeId: 'coffee_shop' }), testConfig, 1000);
      expect(result.success).toBe(true);
    });

    it('does not mutate the original state', () => {
      const state = stateWithWorker();
      const originalBalance = state.balance;
      processCommand(state, buyCmd(), testConfig, 1000);
      expect(state.balance).toBe(originalBalance);
    });

    it('fails for nonexistent floor', () => {
      const result = processCommand(stateWithWorker(), buyCmd({ floorId: 99 }), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails for nonexistent slot index', () => {
      const result = processCommand(stateWithWorker(), buyCmd({ slotIdx: 99 }), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails when another slot on the same floor has an active delivery', () => {
      const state = stateWithTwoWorkers();
      // slot 1: bookstore deliveryDuration=15000, started=1000, now=5000 → remaining=11000
      state.floors[0].productions[1] = { typeId: 'bookstore', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, buyCmd({ slotIdx: 0 }), testConfig, 5000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Another delivery in progress on this floor');
    });

    it('succeeds when another slot delivery timer has expired', () => {
      const state = stateWithTwoWorkers();
      // slot 1: bookstore deliveryDuration=15000, started=1000, now=20000 → remaining=-4000 (expired)
      state.floors[0].productions[1] = { typeId: 'bookstore', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, buyCmd({ slotIdx: 0 }), testConfig, 20000);
      expect(result.success).toBe(true);
      expect(result.state.floors[0].productions[0].stage).toBe('DELIVERING');
    });

    it('succeeds when another slot delivery timer is exactly at zero', () => {
      const state = stateWithTwoWorkers();
      // slot 1: bookstore deliveryDuration=15000, started=1000, now=16000 → remaining=0 (exactly expired)
      state.floors[0].productions[1] = { typeId: 'bookstore', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, buyCmd({ slotIdx: 0 }), testConfig, 16000);
      expect(result.success).toBe(true);
      expect(result.state.floors[0].productions[0].stage).toBe('DELIVERING');
    });

    it('blocks buy on slot 1 when slot 0 is actively delivering', () => {
      const state = stateWithTwoWorkers();
      // slot 0: coffee_shop deliveryDuration=5000, started=1000, now=4000 → remaining=2000
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(
        state,
        buyCmd({ slotIdx: 1, typeId: 'bookstore' }),
        testConfig,
        4000,
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe('Another delivery in progress on this floor');
    });
  });

  describe('list command', () => {
    it('succeeds when delivery timer elapsed', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, listCmd({ timestamp: 7000 }), testConfig, 7000);
      expect(result.success).toBe(true);
      expect(result.state.floors[0].productions[0].stage).toBe('SELLING');
      expect(result.state.floors[0].productions[0].stageStartedAt).toBe(7000);
    });

    it('succeeds when delivery timer exactly elapsed', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, listCmd({ timestamp: 6000 }), testConfig, 6000);
      expect(result.success).toBe(true);
    });

    it('fails when delivery timer not elapsed', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, listCmd({ timestamp: 3000 }), testConfig, 3000);
      expect(result.success).toBe(false);
    });

    it('fails when stage is not DELIVERING', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 };
      const result = processCommand(state, listCmd(), testConfig, 7000);
      expect(result.success).toBe(false);
    });

    it('does not change balance', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, listCmd({ timestamp: 7000 }), testConfig, 7000);
      expect(result.state.balance).toBe(state.balance);
    });
  });

  describe('collect command', () => {
    it('succeeds when sell timer elapsed', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 7000 };
      const result = processCommand(state, collectCmd({ timestamp: 18000 }), testConfig, 18000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(150);
      expect(result.state.floors[0].productions[0].stage).toBe('IDLE');
      expect(result.state.floors[0].productions[0].typeId).toBe('coffee_shop');
    });

    it('fails when sell timer not elapsed', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 7000 };
      const result = processCommand(state, collectCmd({ timestamp: 10000 }), testConfig, 10000);
      expect(result.success).toBe(false);
    });

    it('fails when stage is not SELLING', () => {
      const state = stateWithWorker();
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, collectCmd(), testConfig, 18000);
      expect(result.success).toBe(false);
    });
  });

  describe('full cycle', () => {
    it('completes IDLE -> buy -> list -> collect -> IDLE', () => {
      let state = stateWithWorker();

      // Buy: buyCost=10, level=5, discount=5%, effective=floor(10*0.95)=9, balance=100-9=91
      const r1 = processCommand(state, buyCmd({ timestamp: 1000 }), testConfig, 1000);
      expect(r1.success).toBe(true);
      expect(r1.state.balance).toBe(91);
      expect(r1.state.floors[0].productions[0].stage).toBe('DELIVERING');
      state = r1.state;

      const r2 = processCommand(state, listCmd({ timestamp: 7000 }), testConfig, 7000);
      expect(r2.success).toBe(true);
      expect(r2.state.floors[0].productions[0].stage).toBe('SELLING');
      state = r2.state;

      // Collect: dream job match (green+coffee_shop), 2x multiplier, revenue=25*2=50, balance=91+50=141
      const r3 = processCommand(state, collectCmd({ timestamp: 18000 }), testConfig, 18000);
      expect(r3.success).toBe(true);
      expect(r3.state.balance).toBe(141);
      expect(r3.state.floors[0].productions[0].stage).toBe('IDLE');
      expect(r3.state.floors[0].productions[0].typeId).toBe('coffee_shop');
    });
  });

  describe('assign_worker command', () => {
    it('assigns unemployed worker to empty slot', () => {
      const state = makeState({ workers: [makeWorker()] });
      const result = processCommand(state, assignCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.workers[0].assignedFloorId).toBe(1);
      expect(result.state.workers[0].assignedSlotIdx).toBe(0);
    });

    it('fails if worker is already assigned', () => {
      const state = makeState({
        workers: [makeWorker({ assignedFloorId: 1, assignedSlotIdx: 1 })],
      });
      const result = processCommand(state, assignCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails if slot already has a worker', () => {
      const state = makeState({
        workers: [
          makeWorker({ id: 'w1' }),
          makeWorker({ id: 'w2', assignedFloorId: 1, assignedSlotIdx: 0 }),
        ],
      });
      const result = processCommand(state, assignCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails if worker does not exist', () => {
      const state = makeState({ workers: [] });
      const result = processCommand(state, assignCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });
  });

  describe('fire_worker command', () => {
    it('returns assigned worker to hotel when slot is IDLE', () => {
      const state = makeState({
        workers: [makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      const result = processCommand(state, fireCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.workers[0].assignedFloorId).toBeNull();
      expect(result.state.workers[0].assignedSlotIdx).toBeNull();
    });

    it('fails if slot is DELIVERING', () => {
      const state = makeState({
        workers: [makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 500 };
      const result = processCommand(state, fireCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails if slot is SELLING', () => {
      const state = makeState({
        workers: [makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 500 };
      const result = processCommand(state, fireCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });

    it('fails if worker is not assigned', () => {
      const state = makeState({ workers: [makeWorker()] });
      const result = processCommand(state, fireCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });
  });

  describe('evict_worker command', () => {
    it('removes unemployed worker from state', () => {
      const state = makeState({ workers: [makeWorker()] });
      const result = processCommand(state, evictCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.workers).toHaveLength(0);
    });

    it('fails if worker is assigned', () => {
      const state = makeState({
        workers: [makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      const result = processCommand(state, evictCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
    });
  });

  function evictLowLevelCmd(): Command {
    return { id: 'cmd-ell', type: 'evict_low_level_workers', timestamp: 1000 } as Command;
  }

  describe('evict_low_level_workers command', () => {
    it('removes all unassigned workers with level < 9 and deducts 1 gem', () => {
      const state = makeState({
        gems: 3,
        workers: [
          makeWorker({ id: 'w1', level: 5, assignedFloorId: null }),
          makeWorker({ id: 'w2', level: 8, assignedFloorId: null }),
          makeWorker({ id: 'w3', level: 9, assignedFloorId: null }),
        ],
      });
      const result = processCommand(state, evictLowLevelCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.gems).toBe(2);
      expect(result.state.workers.map(w => w.id)).toEqual(['w3']);
    });

    it('keeps assigned workers even if level < 9', () => {
      const state = makeState({
        gems: 1,
        workers: [
          makeWorker({ id: 'w1', level: 3, assignedFloorId: 1, assignedSlotIdx: 0 }),
          makeWorker({ id: 'w2', level: 2, assignedFloorId: null }),
        ],
      });
      const result = processCommand(state, evictLowLevelCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.workers.map(w => w.id)).toEqual(['w1']);
    });

    it('fails when gems < 1', () => {
      const state = makeState({
        gems: 0,
        workers: [makeWorker({ id: 'w1', level: 5, assignedFloorId: null })],
      });
      const result = processCommand(state, evictLowLevelCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.state.workers).toHaveLength(1);
      expect(result.state.gems).toBe(0);
    });
  });

  describe('buy with worker checks', () => {
    it('fails if no worker on slot', () => {
      const state = makeState({ workers: [] });
      const result = processCommand(state, buyCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('No worker assigned to slot');
    });

    it('applies floor discount from worker levels', () => {
      const state = makeState({
        workers: [
          makeWorker({ id: 'w1', level: 5, assignedFloorId: 1, assignedSlotIdx: 0 }),
          makeWorker({ id: 'w2', level: 5, assignedFloorId: 1, assignedSlotIdx: 1 }),
        ],
      });
      // buyCost=10, discount=(5+5)*1%=10%, effective=9
      const result = processCommand(state, buyCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(91); // 100 - 9
    });
  });

  describe('collect with worker multiplier', () => {
    it('applies 2x multiplier for dream job match', () => {
      const state = makeState({
        workers: [makeWorker({ floorType: 'green', dreamJob: 'coffee_shop', assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 1000 };
      const result = processCommand(state, collectCmd({ timestamp: 12000 }), testConfig, 12000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(150); // 100 + 25*2
    });

    it('applies 1.3x multiplier for matching floor type', () => {
      const state = makeState({
        workers: [makeWorker({ floorType: 'green', dreamJob: 'bookstore', assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 1000 };
      const result = processCommand(state, collectCmd({ timestamp: 12000 }), testConfig, 12000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(132); // 100 + floor(25*1.3) = 100 + 32
    });

    it('applies 1x multiplier for wrong floor type', () => {
      const state = makeState({
        workers: [makeWorker({ floorType: 'blue', assignedFloorId: 1, assignedSlotIdx: 0 })],
      });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 1000 };
      const result = processCommand(state, collectCmd({ timestamp: 12000 }), testConfig, 12000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(125); // 100 + 25*1
    });

    it('fails if no worker on slot', () => {
      const state = makeState({ workers: [] });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 1000 };
      const result = processCommand(state, collectCmd({ timestamp: 12000 }), testConfig, 12000);
      expect(result.success).toBe(false);
    });
  });

  describe('list with worker checks', () => {
    it('fails if no worker on slot', () => {
      const state = makeState({ workers: [] });
      state.floors[0].productions[0] = { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 1000 };
      const result = processCommand(state, listCmd({ timestamp: 7000 }), testConfig, 7000);
      expect(result.success).toBe(false);
    });
  });
});

describe('buy_floor command', () => {
  function buyFloorCmd(overrides?: Partial<Extract<Command, { type: 'buy_floor' }>>): Command {
    return {
      id: 'bf-1', type: 'buy_floor', timestamp: 1000,
      floorId: 5, requiredTools: [{ tool: 'briks' }],
      ...overrides,
    } as Command;
  }

  it('deducts gems and sets underConstruction', () => {
    const state = makeState({ gems: 20 });
    const result = processCommand(state, buyFloorCmd(), testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(10);
    expect(result.state.underConstruction).toMatchObject([{
      floorId: 5, requiredTools: [{ tool: 'briks', count: 1 }], durationMs: 60000,
    }]);
  });

  it('fails when gems are insufficient', () => {
    const state = makeState({ gems: 5 });
    const result = processCommand(state, buyFloorCmd(), testConfig, 1000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });

  it('is idempotent when floor is already under construction', () => {
    const state = makeState({
      gems: 20,
      underConstruction: [{
        floorId: 5, startedAt: 0, durationMs: 60000,
        requiredTools: [{ tool: 'briks', count: 1 }], selectedFloorType: null,
      }],
    });
    const result = processCommand(state, buyFloorCmd(), testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.underConstruction).toHaveLength(1); // not doubled
  });

  it('fails for unknown floor id', () => {
    const state = makeState({ gems: 20 });
    const result = processCommand(state, buyFloorCmd({ floorId: 99 }), testConfig, 1000);
    expect(result.success).toBe(false);
  });

  it('deducts balance and sets underConstruction for coins currency', () => {
    const state = makeState({ balance: 100 });
    const result = processCommand(state, {
      id: 'bf-2', type: 'buy_floor', timestamp: 1000,
      floorId: 6, requiredTools: [{ tool: 'glass' }],
    } as Command, testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(50);
    expect(result.state.underConstruction).toMatchObject([{ floorId: 6, requiredTools: [{ tool: 'glass', count: 2 }] }]);
  });

  it('fails with insufficient balance for coins currency', () => {
    const state = makeState({ balance: 10 });
    const result = processCommand(state, {
      id: 'bf-3', type: 'buy_floor', timestamp: 1000,
      floorId: 6, requiredTools: [{ tool: 'glass' }],
    } as Command, testConfig, 1000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient balance');
  });
});

describe('stats tracking', () => {
  const worker = makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 });

  it('increments totalBought on successful buy', () => {
    const state = makeState({
      balance: 1000,
      workers: [worker],
      stats: { totalBought: 5, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
    });
    const cmd: Command = { id: 'b1', type: 'buy', floorId: 1, slotIdx: 0, typeId: 'coffee_shop', timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.stats.totalBought).toBe(6);
    expect(result.state.stats.totalListed).toBe(0);
    expect(result.state.stats.totalCollected).toBe(0);
  });

  it('increments totalListed on successful list', () => {
    const state = makeState({
      balance: 1000,
      workers: [worker],
      floors: [{
        id: 1,
        productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 0 }, { typeId: 'bookstore', stage: 'IDLE', stageStartedAt: 0 }],
      }],
      stats: { totalBought: 0, totalListed: 3, totalCollected: 0, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
    });
    const cmd: Command = { id: 'l1', type: 'list', floorId: 1, slotIdx: 0, timestamp: 10000 };
    const result = processCommand(state, cmd, testConfig, 10000);
    expect(result.success).toBe(true);
    expect(result.state.stats.totalListed).toBe(4);
    expect(result.state.stats.totalBought).toBe(0);
    expect(result.state.stats.totalCollected).toBe(0);
  });

  it('increments totalCollected on successful collect', () => {
    const state = makeState({
      balance: 0,
      workers: [worker],
      floors: [{
        id: 1,
        productions: [{ typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 }, { typeId: 'bookstore', stage: 'IDLE', stageStartedAt: 0 }],
      }],
      stats: { totalBought: 0, totalListed: 0, totalCollected: 7, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
    });
    const cmd: Command = { id: 'c1', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 15000 };
    const result = processCommand(state, cmd, testConfig, 15000);
    expect(result.success).toBe(true);
    expect(result.state.stats.totalCollected).toBe(8);
    expect(result.state.stats.totalBought).toBe(0);
    expect(result.state.stats.totalListed).toBe(0);
  });

  it('does not increment stats on failed command', () => {
    const state = makeState({
      balance: 0,  // insufficient balance
      workers: [worker],
      stats: { totalBought: 5, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
    });
    const cmd: Command = { id: 'b2', type: 'buy', floorId: 1, slotIdx: 0, typeId: 'coffee_shop', timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
    expect(result.state.stats.totalBought).toBe(5);
  });
});

describe('open_floor command', () => {
  function openFloorCmd(overrides?: Partial<Extract<Command, { type: 'open_floor' }>>): Command {
    return {
      id: 'of-1', type: 'open_floor', timestamp: 62000,
      floorId: 5, floorType: 'green',
      ...overrides,
    } as Command;
  }

  const stateUnderConstruction: Partial<GameState> = {
    gems: 10,
    tools: { briks: 2, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 },
    underConstruction: [{
      floorId: 5, startedAt: 1000, durationMs: 60000,
      requiredTools: [{ tool: 'briks', count: 1 }], selectedFloorType: null,
    }],
  };

  it('adds new floor, deducts tool, clears underConstruction', () => {
    const state = makeState(stateUnderConstruction);
    const result = processCommand(state, openFloorCmd(), testConfig, 62000);
    expect(result.success).toBe(true);
    expect(result.state.floors).toHaveLength(2);
    expect(result.state.floors[1].id).toBe(5);
    expect(result.state.tools.briks).toBe(1);
    expect(result.state.underConstruction).toHaveLength(0);
    expect(result.state.openedFloorTypes['5']).toBe('green');
  });

  it('new floor has 2 productions from the selected business tier', () => {
    const state = makeState(stateUnderConstruction);
    const result = processCommand(state, openFloorCmd(), testConfig, 62000);
    const newFloor = result.state.floors.find((f) => f.id === 5)!;
    expect(newFloor.productions.map((p) => p.typeId)).toEqual(['coffee_shop', 'bookstore']);
  });

  it('fails when timer not complete', () => {
    const state = makeState(stateUnderConstruction);
    const result = processCommand(state, openFloorCmd({ timestamp: 30000 }), testConfig, 30000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Construction not complete');
  });

  it('fails when tools insufficient', () => {
    const state = makeState({
      tools: { briks: 0, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 },
      underConstruction: stateUnderConstruction.underConstruction,
    });
    const result = processCommand(state, openFloorCmd(), testConfig, 62000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient tools');
  });

  it('fails when no floor under construction', () => {
    const state = makeState({ underConstruction: [] });
    const result = processCommand(state, openFloorCmd(), testConfig, 62000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Floor not under construction');
  });
});

describe('exchange gems', () => {
  it('exchanges gems for coins at 1000 coins per gem', () => {
    const state = makeState({ gems: 10, balance: 500 });
    const cmd: Command = { id: 'e1', type: 'exchange_gems', gems: 3, timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(7);
    expect(result.state.balance).toBe(3500);
  });

  it('fails when gems are insufficient', () => {
    const state = makeState({ gems: 2, balance: 500 });
    const cmd: Command = { id: 'e2', type: 'exchange_gems', gems: 5, timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
    expect(result.state.gems).toBe(2);
    expect(result.state.balance).toBe(500);
  });
});

describe('speed_up_construction', () => {
  const ucEntry: GameState['underConstruction'][0] = {
    floorId: 5,
    startedAt: 0,
    durationMs: 3_600_000,        // 1 hour
    requiredTools: [{ tool: 'briks', count: 1 }],
    selectedFloorType: null,
  };

  function speedUpCmd(overrides?: Partial<Extract<Command, { type: 'speed_up_construction' }>>): Command {
    return { id: 'su-1', type: 'speed_up_construction', timestamp: 1_800_000, floorId: 5, ...overrides } as Command;
  }

  it('deducts 1 gem per hour remaining and marks construction complete', () => {
    // 1 hour total, 30 min elapsed → 30 min left → ceil(0.5h) = 1 gem
    const state = makeState({ gems: 5, underConstruction: [ucEntry] });
    const result = processCommand(state, speedUpCmd({ timestamp: 1_800_000 }), testConfig, 1_800_000);
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(4);
    // construction entry startedAt set so timestamp - startedAt >= durationMs
    const uc = result.state.underConstruction.find((u) => u.floorId === 5)!;
    expect(uc.startedAt + uc.durationMs).toBeLessThanOrEqual(1_800_000);
  });

  it('charges 2 gems when more than 1 hour remains', () => {
    // 0 elapsed of 2h total → ceil(2) = 2 gems
    const twoHourUc = { ...ucEntry, durationMs: 2 * 3_600_000 };
    const state = makeState({ gems: 10, underConstruction: [twoHourUc] });
    const result = processCommand(state, speedUpCmd({ timestamp: 0 }), testConfig, 0);
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(8);
  });

  it('charges minimum 1 gem when less than 1 minute remains', () => {
    const almostDoneUc = { ...ucEntry, startedAt: 0, durationMs: 30_000 }; // 30 seconds
    const state = makeState({ gems: 3, underConstruction: [almostDoneUc] });
    const result = processCommand(state, speedUpCmd({ timestamp: 0 }), testConfig, 0);
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(2);
  });

  it('fails when floor is not under construction', () => {
    const state = makeState({ gems: 5, underConstruction: [] });
    const result = processCommand(state, speedUpCmd(), testConfig, 1_800_000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Floor not under construction');
  });

  it('fails when construction already complete', () => {
    // timestamp >= startedAt + durationMs → already done
    const state = makeState({ gems: 5, underConstruction: [ucEntry] });
    const result = processCommand(state, speedUpCmd({ timestamp: 4_000_000 }), testConfig, 4_000_000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Construction already complete');
  });

  it('fails when insufficient gems', () => {
    const state = makeState({ gems: 0, underConstruction: [ucEntry] });
    const result = processCommand(state, speedUpCmd({ timestamp: 1_800_000 }), testConfig, 1_800_000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
    expect(result.state.gems).toBe(0);
  });
});

function speedUpDeliveryCmd(
  overrides?: Partial<Extract<Command, { type: 'speed_up_delivery' }>>,
): Command {
  return {
    id: 'cmd-sud',
    type: 'speed_up_delivery',
    floorId: 1,
    slotIdx: 0,
    timestamp: 3000,
    ...overrides,
  } as Command;
}

// Local config with a 2-hour delivery duration for cost formula tests
const longDeliveryConfig: GameConfig = {
  ...testConfig,
  productionTypes: {
    ...testConfig.productionTypes,
    coffee_shop: { ...testConfig.productionTypes.coffee_shop, deliveryDuration: 7_200_000 },
  },
};

// ---- helpers needed for these tests ----
function stateWithAssignedWorker(overrides?: Partial<Worker>): GameState {
  const worker = makeWorker({
    id: 'w-specialist', assignedFloorId: 1, assignedSlotIdx: 0,
    floorType: 'green', dreamJob: 'coffee_shop', level: 9,
    isSpecialist: false,
    ...overrides,
  });
  return makeState({ workers: [worker], gems: 50 });
}

describe('upgrade_to_specialist', () => {
  it('converts eligible level-9 dream-job worker to specialist, costs 10 gems', () => {
    const state = stateWithAssignedWorker();
    // worker is at slot 0 which has typeId 'coffee_shop' = dreamJob → mood 'good'
    // We need a production in place so mood resolves to 'good':
    const stateWithProd: GameState = {
      ...state,
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE', stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'upgrade_to_specialist', workerId: 'w-specialist', timestamp: 1000 };
    const result = processCommand(stateWithProd, cmd, testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.workers[0].isSpecialist).toBe(true);
    expect(result.state.gems).toBe(40);
  });

  it('fails if worker is already a specialist', () => {
    const state = stateWithAssignedWorker({ isSpecialist: true });
    const stateWithProd: GameState = {
      ...state,
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE', stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'upgrade_to_specialist', workerId: 'w-specialist', timestamp: 1000 };
    const result = processCommand(stateWithProd, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
  });

  it('fails if worker is not level 9', () => {
    const state = stateWithAssignedWorker({ level: 5 });
    const stateWithProd: GameState = {
      ...state,
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE', stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'upgrade_to_specialist', workerId: 'w-specialist', timestamp: 1000 };
    const result = processCommand(stateWithProd, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
  });

  it('fails if insufficient gems', () => {
    const state = { ...stateWithAssignedWorker(), gems: 5 };
    const stateWithProd: GameState = {
      ...state,
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE', stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'upgrade_to_specialist', workerId: 'w-specialist', timestamp: 1000 };
    const result = processCommand(stateWithProd, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
  });
});

describe('fire_and_evict_worker', () => {
  it('removes assigned worker permanently', () => {
    const worker = makeWorker({ id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0 });
    const state: GameState = {
      ...makeState({ workers: [worker] }),
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE', stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'fire_and_evict_worker', workerId: 'w1', timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(true);
    expect(result.state.workers).toHaveLength(0);
  });

  it('fails if worker is delivering', () => {
    const worker = makeWorker({ id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0 });
    const state: GameState = {
      ...makeState({ workers: [worker] }),
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 500 },
        { typeId: 'bookstore',   stage: 'IDLE',       stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'fire_and_evict_worker', workerId: 'w1', timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
  });

  it('fails if worker is selling', () => {
    const worker = makeWorker({ id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0 });
    const state: GameState = {
      ...makeState({ workers: [worker] }),
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 500 },
        { typeId: 'bookstore',   stage: 'IDLE',    stageStartedAt: 0 },
      ]}],
    };
    const cmd: Command = { id: 'c1', type: 'fire_and_evict_worker', workerId: 'w1', timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
  });

  it('fails if worker not assigned', () => {
    const worker = makeWorker({ id: 'w1' });
    const state = makeState({ workers: [worker] });
    const cmd: Command = { id: 'c1', type: 'fire_and_evict_worker', workerId: 'w1', timestamp: 1000 };
    const result = processCommand(state, cmd, testConfig, 1000);
    expect(result.success).toBe(false);
  });
});

describe('specialist bonus in collect', () => {
  it('applies 9% bonus when one specialist is on the floor', () => {
    const worker = makeWorker({
      id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0,
      floorType: 'green', dreamJob: 'coffee_shop',
      isSpecialist: true,
    });
    const state: GameState = {
      ...makeState({ workers: [worker] }),
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE',    stageStartedAt: 0 },
      ]}],
    };
    // coffee_shop batchValue=25, worker mood='good' → multiplier=2.0, specialist bonus=0.09
    // revenue = floor(25 * 2.0 * 1.09) = floor(54.5) = 54
    const cmd: Command = { id: 'c1', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 20000 };
    const result = processCommand(state, cmd, testConfig, 20000);
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(state.balance + 54);
  });

  it('no bonus when worker is not a specialist', () => {
    const worker = makeWorker({
      id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0,
      floorType: 'green', dreamJob: 'coffee_shop',
      isSpecialist: false,
    });
    const state: GameState = {
      ...makeState({ workers: [worker] }),
      floors: [{ id: 1, productions: [
        { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 },
        { typeId: 'bookstore',   stage: 'IDLE',    stageStartedAt: 0 },
      ]}],
    };
    // revenue = floor(25 * 2.0 * 1.0) = 50
    const cmd: Command = { id: 'c1', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 20000 };
    const result = processCommand(state, cmd, testConfig, 20000);
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(state.balance + 50);
  });
});

describe('collect with coinBonusPercent', () => {
  it('applies coinBonusPercent to collect revenue', () => {
    const worker = makeWorker({ floorType: 'green', dreamJob: 'coffee_shop', assignedFloorId: 1, assignedSlotIdx: 0 });
    // worker mood = good → workerMultiplier = 2.0, specialistBonusPercent = 0
    const state: GameState = {
      ...createInitialState(testConfig),
      balance: 0,
      coinBonusPercent: 50,
      xpBonusPercent: 0,
      workers: [worker],
      stats: { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
      floors: [{
        id: 1,
        productions: [
          { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 },
          { typeId: null, stage: 'IDLE', stageStartedAt: 0 },
        ],
      }],
    };
    // batchValue=25, coinMultiplier=1+(50+0)/100=1.5, workerMultiplier=2.0
    // revenue = floor(25 * 1.5 * 2.0) = floor(75) = 75
    const cmd = { id: 'c1', type: 'collect' as const, floorId: 1, slotIdx: 0, timestamp: 100_000 };
    const result = processCommand(state, cmd, testConfig, 100_000, 1, { coinPercent: 50, xpPercent: 0 });
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(75);
  });

  it('returns xpGained based on xpBonusPercent not coinDelta', () => {
    const worker = makeWorker({ floorType: 'green', dreamJob: 'coffee_shop', assignedFloorId: 1, assignedSlotIdx: 0 });
    const state: GameState = {
      ...createInitialState(testConfig),
      balance: 0,
      coinBonusPercent: 50,
      xpBonusPercent: 20,
      workers: [worker],
      stats: { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
      floors: [{
        id: 1,
        productions: [
          { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 },
          { typeId: null, stage: 'IDLE', stageStartedAt: 0 },
        ],
      }],
    };
    // xpMultiplier = 1 + 20/100 = 1.2, workerMultiplier = 2.0
    // xpGained = floor(25 * 1.2 * 2.0) = floor(60) = 60
    const cmd = { id: 'c1', type: 'collect' as const, floorId: 1, slotIdx: 0, timestamp: 100_000 };
    const result = processCommand(state, cmd, testConfig, 100_000, 1, { coinPercent: 50, xpPercent: 20 });
    expect(result.success).toBe(true);
    expect(result.xpGained).toBe(60);
    // coin delta = 75 (from coinBonus=50%), but xpGained = 60 (from xpBonus=20%)
    expect(result.state.balance).toBe(75);
  });

  it('works with default bonuses (zero) — same as before', () => {
    const worker = makeWorker({ floorType: 'green', dreamJob: 'coffee_shop', assignedFloorId: 1, assignedSlotIdx: 0 });
    const state: GameState = {
      ...createInitialState(testConfig),
      balance: 0,
      workers: [worker],
      stats: { totalBought: 0, totalListed: 0, totalCollected: 0, totalPassengersLifted: 0, totalFloorsOpened: 0, totalTokensClaimed: 0 },
      floors: [{
        id: 1,
        productions: [
          { typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 },
          { typeId: null, stage: 'IDLE', stageStartedAt: 0 },
        ],
      }],
    };
    // batchValue=25, no bonus, workerMultiplier=2.0 → floor(25 * 1.0 * 2.0) = 50
    const cmd = { id: 'c1', type: 'collect' as const, floorId: 1, slotIdx: 0, timestamp: 100_000 };
    const result = processCommand(state, cmd, testConfig, 100_000);
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(50);
    expect(result.xpGained).toBe(50);
  });
});

describe('speed_up_delivery command', () => {
  it('succeeds, deducts gems, and sets stageStartedAt to now - deliveryDuration', () => {
    const state = { ...stateWithWorker(), gems: 5 };
    state.floors[0].productions[0] = {
      typeId: 'coffee_shop',
      stage: 'DELIVERING',
      stageStartedAt: 1000,
    };
    // coffee_shop deliveryDuration=5000, now=3000, timeLeft=5000-(3000-1000)=3000ms (<1h) → cost=1
    const result = processCommand(state, speedUpDeliveryCmd(), testConfig, 3000);
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(4);
    expect(result.state.floors[0].productions[0].stageStartedAt).toBe(3000 - 5000); // -2000
  });

  it('fails when slot is not DELIVERING', () => {
    const state = { ...stateWithWorker(), gems: 5 };
    // slot is IDLE by default from createInitialState
    const result = processCommand(state, speedUpDeliveryCmd(), testConfig, 3000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Not delivering');
  });

  it('fails when delivery timer has already expired', () => {
    const state = { ...stateWithWorker(), gems: 5 };
    state.floors[0].productions[0] = {
      typeId: 'coffee_shop',
      stage: 'DELIVERING',
      stageStartedAt: 1000,
    };
    // coffee_shop deliveryDuration=5000, now=7000, timeLeft=5000-(7000-1000)=-1000 ≤ 0
    const result = processCommand(
      state,
      speedUpDeliveryCmd({ timestamp: 7000 }),
      testConfig,
      7000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Delivery already complete');
  });

  it('fails with insufficient gems', () => {
    const state = { ...stateWithWorker(), gems: 0 };
    state.floors[0].productions[0] = {
      typeId: 'coffee_shop',
      stage: 'DELIVERING',
      stageStartedAt: 1000,
    };
    const result = processCommand(state, speedUpDeliveryCmd(), testConfig, 3000);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });

  it('costs 1 gem when less than 1 hour remains (30 min)', () => {
    const state = { ...stateWithWorker(), gems: 5 };
    const now = 10_000_000;
    // deliveryDuration=7_200_000, elapsed=5_400_000, timeLeft=1_800_000 (30min) → ceil(0.5)=1
    state.floors[0].productions[0] = {
      typeId: 'coffee_shop',
      stage: 'DELIVERING',
      stageStartedAt: now - 5_400_000,
    };
    const result = processCommand(
      state,
      speedUpDeliveryCmd({ timestamp: now }),
      longDeliveryConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(4); // 5 - 1
  });

  it('costs 2 gems when just over 1 hour remains (61 min)', () => {
    const state = { ...stateWithWorker(), gems: 5 };
    const now = 10_000_000;
    // deliveryDuration=7_200_000, elapsed=3_540_000, timeLeft=3_660_000 (61min) → ceil(1.0167)=2
    state.floors[0].productions[0] = {
      typeId: 'coffee_shop',
      stage: 'DELIVERING',
      stageStartedAt: now - 3_540_000,
    };
    const result = processCommand(
      state,
      speedUpDeliveryCmd({ timestamp: now }),
      longDeliveryConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(3); // 5 - 2
  });

  it('costs 1 gem when exactly 1 hour remains', () => {
    const state = { ...stateWithWorker(), gems: 5 };
    const now = 10_000_000;
    // deliveryDuration=7_200_000, elapsed=3_600_000, timeLeft=3_600_000 (60min exactly) → ceil(1.0)=1
    state.floors[0].productions[0] = {
      typeId: 'coffee_shop',
      stage: 'DELIVERING',
      stageStartedAt: now - 3_600_000,
    };
    const result = processCommand(
      state,
      speedUpDeliveryCmd({ timestamp: now }),
      longDeliveryConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(4); // 5 - 1
  });
});

// ── Bulk action helpers ──────────────────────────────────────────────────────

const twoFloorConfig: GameConfig = {
  ...testConfig,
  floors: [
    { id: 1, slots: 1, floorType: 'green', availableTypes: ['coffee_shop'] },
    { id: 2, slots: 1, floorType: 'green', availableTypes: ['coffee_shop'] },
  ],
};

function twoFloorState(overrides?: Partial<GameState>): GameState {
  return {
    ...createInitialState(twoFloorConfig),
    floors: [
      { id: 1, productions: [{ typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 }] },
      { id: 2, productions: [{ typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 }] },
    ],
    workers: [
      makeWorker({ id: 'w1', assignedFloorId: 1, assignedSlotIdx: 0 }),
      makeWorker({ id: 'w2', assignedFloorId: 2, assignedSlotIdx: 0 }),
    ],
    gems: 5,
    balance: 500,
    ...overrides,
  };
}

describe('collect_all command', () => {
  it('collects from all ready floors and deducts 1 gem', () => {
    const state = twoFloorState({
      floors: [
        { id: 1, productions: [{ typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 }] },
        { id: 2, productions: [{ typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 }] },
      ],
      gems: 3,
    });
    const now = 20000; // > sellDuration (10000)
    const result = processCommand(
      state,
      { id: 'x', type: 'collect_all', timestamp: now },
      twoFloorConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(2);
    expect(result.state.floors[0].productions[0].stage).toBe('IDLE');
    expect(result.state.floors[1].productions[0].stage).toBe('IDLE');
    expect(result.state.balance).toBeGreaterThan(state.balance);
  });

  it('returns error when gems < 1', () => {
    const state = twoFloorState({ gems: 0 });
    const result = processCommand(
      state,
      { id: 'x', type: 'collect_all', timestamp: 20000 },
      twoFloorConfig,
      20000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });

  it('skips slots that are not yet ready to collect', () => {
    const state = twoFloorState({
      floors: [
        { id: 1, productions: [{ typeId: 'coffee_shop', stage: 'SELLING', stageStartedAt: 0 }] },
        { id: 2, productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 0 }] },
      ],
      gems: 3,
    });
    const now = 20000;
    const result = processCommand(
      state,
      { id: 'x', type: 'collect_all', timestamp: now },
      twoFloorConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(2);
    expect(result.state.floors[0].productions[0].stage).toBe('IDLE');
    expect(result.state.floors[1].productions[0].stage).toBe('DELIVERING');
  });
});

describe('list_all command', () => {
  it('lists all ready-to-list floors and deducts 1 gem', () => {
    const state = twoFloorState({
      floors: [
        { id: 1, productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 0 }] },
        { id: 2, productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 0 }] },
      ],
      gems: 3,
    });
    const now = 6000; // > deliveryDuration (5000)
    const result = processCommand(
      state,
      { id: 'x', type: 'list_all', timestamp: now },
      twoFloorConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(2);
    expect(result.state.floors[0].productions[0].stage).toBe('SELLING');
    expect(result.state.floors[1].productions[0].stage).toBe('SELLING');
  });

  it('returns error when gems < 1', () => {
    const state = twoFloorState({ gems: 0 });
    const result = processCommand(
      state,
      { id: 'x', type: 'list_all', timestamp: 6000 },
      twoFloorConfig,
      6000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });

  it('skips floors whose delivery is not yet complete', () => {
    const state = twoFloorState({
      floors: [
        { id: 1, productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 0 }] },
        { id: 2, productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 4000 }] },
      ],
      gems: 3,
    });
    const now = 6000; // floor 1: 6000-0=6000 > 5000 ✓; floor 2: 6000-4000=2000 < 5000 ✗
    const result = processCommand(
      state,
      { id: 'x', type: 'list_all', timestamp: now },
      twoFloorConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.floors[0].productions[0].stage).toBe('SELLING');
    expect(result.state.floors[1].productions[0].stage).toBe('DELIVERING');
  });
});

describe('upgrade_business_category', () => {
  it('upgrades from level 0 to 1, deducts coins and tokens', () => {
    const state = makeState({ balance: 10_000, tokens: { green: 5, blue: 0, yellow: 0, purple: 0, red: 0 } });
    const result = processCommand(
      state,
      { id: 'u1', type: 'upgrade_business_category', floorType: 'green', timestamp: 1000 },
      testConfig, 1000,
    );
    expect(result.success).toBe(true);
    expect(result.state.balance).toBe(9_000);         // 10_000 − 1_000
    expect(result.state.tokens.green).toBe(2);         // 5 − 3
    expect(result.state.businessUpgrades.green).toBe(1);
  });

  it('fails when balance is insufficient for coin cost', () => {
    const state = makeState({ balance: 500, tokens: { green: 10, blue: 0, yellow: 0, purple: 0, red: 0 } });
    const result = processCommand(
      state,
      { id: 'u2', type: 'upgrade_business_category', floorType: 'green', timestamp: 1000 },
      testConfig, 1000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient balance');
  });

  it('fails when token balance is insufficient', () => {
    const state = makeState({ balance: 10_000, tokens: { green: 1, blue: 0, yellow: 0, purple: 0, red: 0 } });
    const result = processCommand(
      state,
      { id: 'u3', type: 'upgrade_business_category', floorType: 'green', timestamp: 1000 },
      testConfig, 1000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient tokens');
  });

  it('level 5 upgrade costs gems (no tokens)', () => {
    const state = makeState({
      gems: 100,
      tokens: { green: 10, blue: 0, yellow: 0, purple: 0, red: 0 },
      businessUpgrades: { green: 4, blue: 0, yellow: 0, purple: 0, red: 0 },
    });
    const result = processCommand(
      state,
      { id: 'u4', type: 'upgrade_business_category', floorType: 'green', timestamp: 1000 },
      testConfig, 1000,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(50);               // 100 − 50 gems
    expect(result.state.businessUpgrades.green).toBe(5);
    expect(result.state.tokens.green).toBe(10);       // tokens unchanged
  });

  it('fails on gem cost when gems insufficient', () => {
    const state = makeState({
      gems: 10,
      businessUpgrades: { green: 4, blue: 0, yellow: 0, purple: 0, red: 0 },
    });
    const result = processCommand(
      state,
      { id: 'u5', type: 'upgrade_business_category', floorType: 'green', timestamp: 1000 },
      testConfig, 1000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });

  it('fails when already at max level 40', () => {
    const state = makeState({
      businessUpgrades: { green: 40, blue: 0, yellow: 0, purple: 0, red: 0 },
    });
    const result = processCommand(
      state,
      { id: 'u6', type: 'upgrade_business_category', floorType: 'green', timestamp: 1000 },
      testConfig, 1000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Max level reached');
  });

  it('category bonus applies to collect revenue on matching floor type', () => {
    // Level 2 on green = +10% profit
    const state: GameState = {
      ...stateWithWorker(),
      balance: 0,
      businessUpgrades: { green: 2, blue: 0, yellow: 0, purple: 0, red: 0 },
      floors: [{
        id: 1,
        productions: [{
          typeId: 'coffee_shop',
          stage: 'SELLING',
          stageStartedAt: 0,
        }],
      }],
    };
    const result = processCommand(
      state,
      { id: 'c1', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 20_000 },
      testConfig, 20_000,
    );
    expect(result.success).toBe(true);
    // batchValue=25, workerMultiplier for dream job = 2x, categoryBonus=10%
    // revenue = floor(25 * 1.10 * 2) = floor(55) = 55
    expect(result.state.balance).toBeGreaterThan(0);
    // Without bonus: floor(25 * 1.0 * 2) = 50. With +10%: floor(25 * 1.1 * 2) = 55
    expect(result.state.balance).toBe(55);
  });
});

describe('buy_all command', () => {
  it('buys all eligible idle slots and deducts 1 gem', () => {
    const state = twoFloorState({ balance: 1000, gems: 3 });
    const now = 1000;
    const result = processCommand(
      state,
      { id: 'x', type: 'buy_all', timestamp: now },
      twoFloorConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(2);
    expect(result.state.floors[0].productions[0].stage).toBe('DELIVERING');
    expect(result.state.floors[1].productions[0].stage).toBe('DELIVERING');
    expect(result.state.balance).toBe(1000 - 9 * 2); // 2 × effective cost 9 (buyCost 10, 5% level-5 discount)
  });

  it('returns error when gems < 1', () => {
    const state = twoFloorState({ gems: 0, balance: 1000 });
    const result = processCommand(
      state,
      { id: 'x', type: 'buy_all', timestamp: 1000 },
      twoFloorConfig,
      1000,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });

  it('skips floor whose slot is already delivering (pre-filter)', () => {
    const state = twoFloorState({
      floors: [
        // floor 1: already delivering (active), so buy is blocked
        { id: 1, productions: [{ typeId: 'coffee_shop', stage: 'DELIVERING', stageStartedAt: 0 }] },
        // floor 2: idle, eligible
        { id: 2, productions: [{ typeId: 'coffee_shop', stage: 'IDLE', stageStartedAt: 0 }] },
      ],
      balance: 1000,
      gems: 3,
    });
    const now = 1000; // 1000 - 0 = 1000 < deliveryDuration 5000 → active delivery on floor 1
    const result = processCommand(
      state,
      { id: 'x', type: 'buy_all', timestamp: now },
      twoFloorConfig,
      now,
    );
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(2);
    expect(result.state.floors[0].productions[0].stage).toBe('DELIVERING'); // unchanged
    expect(result.state.floors[1].productions[0].stage).toBe('DELIVERING'); // bought
  });
});

describe('floor star multipliers', () => {
  describe('buy command with stars', () => {
    it('multiplies buyCost by star cost multiplier (3★ = ×2.5)', () => {
      // coffee_shop buyCost=10, star-3 cost multiplier=2.5 → floor(10*2.5*0.95)=23
      const state = makeState({ balance: 100, floorStars: { '1': 3 } });
      const worker = makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 });
      const s = { ...state, workers: [worker] };
      const result = processCommand(s, buyCmd({ typeId: 'coffee_shop' }), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(77); // 100 - floor(10 * 2.5 * 0.95)
    });

    it('no multiplier when floorStars not set (0★)', () => {
      const state = makeState({ balance: 100 });
      const worker = makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 });
      const s = { ...state, workers: [worker] };
      const result = processCommand(s, buyCmd({ typeId: 'coffee_shop' }), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(91); // 100 - floor(10 * 0.95)
    });
  });

  describe('collect command with stars', () => {
    it('multiplies batchValue by star value multiplier (2★ = ×3)', () => {
      // coffee_shop batchValue=25, star-2 value=3, workerMultiplier=2.0 (good mood) → revenue=150
      const state = makeState({ floorStars: { '1': 2 } });
      const worker = makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 });
      const s = {
        ...state,
        workers: [worker],
        floors: [{
          id: 1,
          productions: [{
            typeId: 'coffee_shop',
            stage: 'SELLING' as const,
            stageStartedAt: 0,
          }, state.floors[0].productions[1]],
        }],
      };
      const result = processCommand(
        s,
        { id: 'c1', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 100_000 },
        testConfig, 100_000,
      );
      expect(result.success).toBe(true);
      expect(result.state.balance).toBe(s.balance + 150);
    });

    it('respects extended sellDuration (1★ = ×1.5 → 15000ms)', () => {
      // coffee_shop sellDuration=10000, star-1 time=1.5 → effectiveSellDuration=15000
      // at t=12000 (elapsed 12000ms) — not done yet
      const state = makeState({ floorStars: { '1': 1 } });
      const worker = makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 });
      const s = {
        ...state,
        workers: [worker],
        floors: [{
          id: 1,
          productions: [{
            typeId: 'coffee_shop',
            stage: 'SELLING' as const,
            stageStartedAt: 0,
          }, state.floors[0].productions[1]],
        }],
      };
      const result = processCommand(
        s,
        { id: 'c2', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 12_000 },
        testConfig, 12_000,
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe('Sale not complete');
    });

    it('collect succeeds after extended sellDuration elapsed', () => {
      const state = makeState({ floorStars: { '1': 1 } });
      const worker = makeWorker({ assignedFloorId: 1, assignedSlotIdx: 0 });
      const s = {
        ...state,
        workers: [worker],
        floors: [{
          id: 1,
          productions: [{
            typeId: 'coffee_shop',
            stage: 'SELLING' as const,
            stageStartedAt: 0,
          }, state.floors[0].productions[1]],
        }],
      };
      const result = processCommand(
        s,
        { id: 'c3', type: 'collect', floorId: 1, slotIdx: 0, timestamp: 15_001 },
        testConfig, 15_001,
      );
      expect(result.success).toBe(true);
    });
  });

  describe('upgrade_floor', () => {
    function upgradeCmd(floorId = 1): Command {
      return { id: 'uf1', type: 'upgrade_floor', floorId, timestamp: 1000 };
    }

    it('upgrades 0★ → 1★, deducts gems and tokens', () => {
      const state = makeState({
        gems: 50,
        tokens: { green: 5, blue: 0, yellow: 0, purple: 0, red: 0 },
      });
      const result = processCommand(state, upgradeCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.gems).toBe(40);              // 50 - 10
      expect(result.state.tokens.green).toBe(4);       // 5 - 1
      expect(result.state.floorStars?.['1']).toBe(1);
    });

    it('upgrades 1★ → 2★ using second cost entry', () => {
      const state = makeState({
        gems: 50,
        tokens: { green: 5, blue: 0, yellow: 0, purple: 0, red: 0 },
        floorStars: { '1': 1 },
      });
      const result = processCommand(state, upgradeCmd(), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.gems).toBe(30);              // 50 - 20
      expect(result.state.tokens.green).toBe(3);       // 5 - 2
      expect(result.state.floorStars?.['1']).toBe(2);
    });

    it('fails when gems insufficient', () => {
      const state = makeState({
        gems: 5,
        tokens: { green: 5, blue: 0, yellow: 0, purple: 0, red: 0 },
      });
      const result = processCommand(state, upgradeCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Insufficient gems');
    });

    it('fails when tokens insufficient', () => {
      const state = makeState({
        gems: 50,
        tokens: { green: 0, blue: 0, yellow: 0, purple: 0, red: 0 },
      });
      const result = processCommand(state, upgradeCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Insufficient tokens');
    });

    it('fails when already at 5★', () => {
      const state = makeState({
        gems: 200,
        tokens: { green: 10, blue: 0, yellow: 0, purple: 0, red: 0 },
        floorStars: { '1': 5 },
      });
      const result = processCommand(state, upgradeCmd(), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Floor already at max stars');
    });

    it('fails when floor does not exist', () => {
      const state = makeState({ gems: 50, tokens: { green: 5, blue: 0, yellow: 0, purple: 0, red: 0 } });
      const result = processCommand(state, upgradeCmd(99), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Floor not found');
    });
  });
});

describe('upgrade_warehouse command', () => {
  const baseState = createInitialState(gameConfig);

  it('increments warehouseLevel and deducts coins at level 0→1', () => {
    const state = { ...baseState, balance: 20_000, warehouseLevel: 0 };
    const result = processCommand(
      state,
      { id: '1', type: 'upgrade_warehouse', timestamp: 0 },
      gameConfig, 0, 1, { coinPercent: 0, xpPercent: 0 },
    );
    expect(result.success).toBe(true);
    expect(result.state.warehouseLevel).toBe(1);
    expect(result.state.balance).toBe(0);
  });

  it('increments warehouseLevel and deducts gems at level 1→2', () => {
    const state = { ...baseState, balance: 0, gems: 20, warehouseLevel: 1 };
    const result = processCommand(
      state,
      { id: '1', type: 'upgrade_warehouse', timestamp: 0 },
      gameConfig, 0, 1, { coinPercent: 0, xpPercent: 0 },
    );
    expect(result.success).toBe(true);
    expect(result.state.warehouseLevel).toBe(2);
    expect(result.state.gems).toBe(0);
  });

  it('fails with insufficient coins', () => {
    const state = { ...baseState, balance: 100, warehouseLevel: 0 };
    const result = processCommand(
      state,
      { id: '1', type: 'upgrade_warehouse', timestamp: 0 },
      gameConfig, 0, 1, { coinPercent: 0, xpPercent: 0 },
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient coins');
  });

  it('fails when already at max level', () => {
    const state = { ...baseState, balance: 999_999_999_999, warehouseLevel: WAREHOUSE_MAX_LEVEL };
    const result = processCommand(
      state,
      { id: '1', type: 'upgrade_warehouse', timestamp: 0 },
      gameConfig, 0, 1, { coinPercent: 0, xpPercent: 0 },
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('Max warehouse level reached');
  });
});

describe('warehouse capacity enforcement in claim_daily_task', () => {
  it('blocks material reward when warehouse is full', () => {
    // Fill the warehouse to exactly capacity at level 0 (cap = 30)
    const state: GameState = {
      ...createInitialState(gameConfig),
      warehouseLevel: 0,
      tools: { briks: 30, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 },
      dailyTasks: {
        ...createInitialState(gameConfig).dailyTasks,
        progress: {
          ...createInitialState(gameConfig).dailyTasks.progress,
          floorsStarted: 1, // satisfy build_floor task threshold (progressSource: floorsStarted, threshold: 1)
        },
        claimed: [],
      },
    };
    // Find a daily task that awards materials
    const matTask = DAILY_TASKS.find((t) => t.key === 'build_floor');
    if (!matTask) return; // skip if no such task in config

    const result = processCommand(
      state,
      { id: '1', type: 'claim_daily_task', taskKey: matTask.key, materialType: 'briks', tokenColor: 'green', timestamp: state.lastDailyReset + 1 },
      gameConfig, state.lastDailyReset + 1, 1, { coinPercent: 0, xpPercent: 0 },
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('WAREHOUSE_FULL');
  });

  it('allows material reward when warehouse has space', () => {
    const state: GameState = {
      ...createInitialState(gameConfig),
      warehouseLevel: 0,
      tools: { briks: 0, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 },
      dailyTasks: {
        ...createInitialState(gameConfig).dailyTasks,
        progress: {
          ...createInitialState(gameConfig).dailyTasks.progress,
          floorsStarted: 1,
        },
        claimed: [],
      },
    };
    const matTask = DAILY_TASKS.find((t) => t.key === 'build_floor');
    if (!matTask) return;

    const result = processCommand(
      state,
      { id: '1', type: 'claim_daily_task', taskKey: matTask.key, materialType: 'briks', tokenColor: 'green', timestamp: state.lastDailyReset + 1 },
      gameConfig, state.lastDailyReset + 1, 1, { coinPercent: 0, xpPercent: 0 },
    );
    expect(result.success).toBe(true);
  });

  describe('buy_vehicle', () => {
    function buyVehicleCmd(vehicleType: string, id = 'bv-1'): Command {
      return { id, type: 'buy_vehicle', vehicleType, timestamp: 1000 } as Command;
    }

    it('deducts gems and increments vehicle count', () => {
      const state = makeState({ gems: 1_000 });
      const result = processCommand(state, buyVehicleCmd('taxi'), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.gems).toBe(0);
      expect(result.state.vehicles?.taxi).toBe(1);
    });

    it('fails when insufficient gems', () => {
      const state = makeState({ gems: 500 });
      const result = processCommand(state, buyVehicleCmd('taxi'), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Insufficient gems');
    });

    it('fails when vehicle count is already 10', () => {
      const state = makeState({ gems: 2_500, vehicles: { taxi: 10, forklift: 0, armored_truck: 0, delivery_truck: 0, bus: 0 } });
      const result = processCommand(state, buyVehicleCmd('taxi'), testConfig, 1000);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Max vehicles reached');
    });

    it('armored_truck costs 2500 gems', () => {
      const state = makeState({ gems: 2_500 });
      const result = processCommand(state, buyVehicleCmd('armored_truck'), testConfig, 1000);
      expect(result.success).toBe(true);
      expect(result.state.gems).toBe(0);
      expect(result.state.vehicles?.armored_truck).toBe(1);
    });
  });

  describe('vehicle bonus integration — production', () => {
    const vehicleBonuses = {
      baseCoinBoostPercent: 25,
      baseXpBoostPercent: 50,
      salesSpeedPercent: 5,
      deliverySpeedPercent: 5,
      xpPerSell: 25_000,
      xpPerBuy: 25_000,
      xpPerVisitor: 0,
      tipPercent: 0,
      extraLobbyCapacity: 0,
      extraGemExchangeLimit: 0,
    };

    it('handleCollect: armored truck boosts base revenue', () => {
      const s = stateWithWorker();
      const after_buy = processCommand(s, buyCmd({ timestamp: 0 }), testConfig, 0);
      const after_list = processCommand(after_buy.state, listCmd({ timestamp: 5001 }), testConfig, 5001);
      const resultWithBoost = processCommand(
        after_list.state,
        collectCmd({ timestamp: 15002 }),
        testConfig, 15002, 1,
        { coinPercent: 0, xpPercent: 0, ...vehicleBonuses },
      );
      const resultNoBoost = processCommand(
        after_list.state,
        collectCmd({ timestamp: 15002 }),
        testConfig, 15002, 1,
        { coinPercent: 0, xpPercent: 0 },
      );
      expect(resultWithBoost.success).toBe(true);
      // With 25% baseCoinBoostPercent, revenue should exceed no-boost revenue
      expect(resultWithBoost.state.balance).toBeGreaterThan(resultNoBoost.state.balance);
    });

    it('handleCollect: forklift reduces required sell time', () => {
      const s = stateWithWorker();
      const after_buy = processCommand(s, buyCmd({ timestamp: 0 }), testConfig, 0);
      const after_list = processCommand(after_buy.state, listCmd({ timestamp: 5001 }), testConfig, 5001);
      const result = processCommand(
        after_list.state,
        collectCmd({ timestamp: 14502 }),
        testConfig, 14502, 1,
        { coinPercent: 0, xpPercent: 0, ...vehicleBonuses },
      );
      expect(result.success).toBe(true);
    });

    it('handleCollect: without forklift bonus, 9501ms is too early', () => {
      const s = stateWithWorker();
      const after_buy = processCommand(s, buyCmd({ timestamp: 0 }), testConfig, 0);
      const after_list = processCommand(after_buy.state, listCmd({ timestamp: 5001 }), testConfig, 5001);
      const result = processCommand(
        after_list.state,
        collectCmd({ timestamp: 14502 }),
        testConfig, 14502, 1,
        { coinPercent: 0, xpPercent: 0 },
      );
      expect(result.success).toBe(false);
    });

    it('handleList: forklift xpPerSell added to xpGained', () => {
      const s = stateWithWorker();
      const after_buy = processCommand(s, buyCmd({ timestamp: 0 }), testConfig, 0);
      const result = processCommand(
        after_buy.state,
        listCmd({ timestamp: 5001 }),
        testConfig, 5001, 1,
        { coinPercent: 0, xpPercent: 0, ...vehicleBonuses },
      );
      expect(result.success).toBe(true);
      // base list XP (10) + xpPerSell bonus (25_000)
      expect(result.xpGained).toBe(25_010);
    });

    it('handleList: delivery truck reduces required delivery time', () => {
      const s = stateWithWorker();
      const after_buy = processCommand(s, buyCmd({ timestamp: 0 }), testConfig, 0);
      const result = processCommand(
        after_buy.state,
        listCmd({ timestamp: 4751 }),
        testConfig, 4751, 1,
        { coinPercent: 0, xpPercent: 0, ...vehicleBonuses },
      );
      expect(result.success).toBe(true);
    });

    it('handleList: without delivery truck, 4751ms is too early', () => {
      const s = stateWithWorker();
      const after_buy = processCommand(s, buyCmd({ timestamp: 0 }), testConfig, 0);
      const result = processCommand(
        after_buy.state,
        listCmd({ timestamp: 4751 }),
        testConfig, 4751, 1,
        { coinPercent: 0, xpPercent: 0 },
      );
      expect(result.success).toBe(false);
    });

    it('handleBuy: delivery truck xpPerBuy added to xpGained', () => {
      const s = stateWithWorker();
      const result = processCommand(
        s,
        buyCmd({ timestamp: 1000 }),
        testConfig, 1000, 1,
        { coinPercent: 0, xpPercent: 0, ...vehicleBonuses },
      );
      expect(result.success).toBe(true);
      // effectiveCost = floor(10 * 0.95) = 9; xpPerBuy bonus = 25_000; total = 25_009
      expect(result.xpGained).toBe(25_009);
    });
  });
});

describe('buy_boost command', () => {
  const baseState = () => ({
    ...makeState(),
    gems: 100,
    coinBoostPercent: 0,
    xpBoostPercent: 0,
    coinBoostExpiresAt: 0,
    xpBoostExpiresAt: 0,
  });

  // DURATION_MS = 30 * 60 * 60 * 1000 = 108_000_000 (matches boostConfig)
  const BOOST_DURATION = 108_000_000;
  const coinCmd = (overrides = {}): Command => ({
    type: 'buy_boost',
    boostType: 'coin',
    percent: 50,
    durationMs: BOOST_DURATION,
    gemCost: 5, // coin_50 package
    timestamp: 1_000_000,
    id: 'test-boost-1',
    ...overrides,
  } as Command);

  it('deducts gems and sets coinBoostPercent + coinBoostExpiresAt', () => {
    const now = 1_000_000;
    const result = processCommand(baseState(), coinCmd(), gameConfig, now, 1, { coinPercent: 0, xpPercent: 0 });
    expect(result.success).toBe(true);
    expect(result.state.gems).toBe(95);                           // 100 - gemCost 5
    expect(result.state.coinBoostPercent).toBe(50);
    expect(result.state.coinBoostExpiresAt).toBe(now + BOOST_DURATION);
    expect(result.state.xpBoostPercent).toBe(0);                  // unaffected
  });

  it('caps coinBoostPercent at 300 when stacking', () => {
    const now = 2_000_000;
    const state = { ...baseState(), coinBoostPercent: 200, coinBoostExpiresAt: now + 1_000 };
    // coin_200 package: gemCost 50
    const result = processCommand(state, coinCmd({ percent: 200, gemCost: 50 }), gameConfig, now, 1, { coinPercent: 0, xpPercent: 0 });
    expect(result.state.coinBoostPercent).toBe(300);
  });

  it('extends coinBoostExpiresAt when boost is still active', () => {
    const now = 5_000_000;
    const existing = now + 10_000_000;
    const state = { ...baseState(), coinBoostPercent: 50, coinBoostExpiresAt: existing };
    const result = processCommand(state, coinCmd({ percent: 50, durationMs: BOOST_DURATION, gemCost: 5 }), gameConfig, now, 1, { coinPercent: 0, xpPercent: 0 });
    expect(result.state.coinBoostExpiresAt).toBe(existing + BOOST_DURATION);
  });

  it('resets timer base to now when existing boost is already expired', () => {
    const now = 5_000_000;
    const state = { ...baseState(), coinBoostPercent: 50, coinBoostExpiresAt: now - 1_000 };
    const result = processCommand(state, coinCmd({ percent: 50, durationMs: BOOST_DURATION, gemCost: 5 }), gameConfig, now, 1, { coinPercent: 0, xpPercent: 0 });
    expect(result.state.coinBoostExpiresAt).toBe(now + BOOST_DURATION);
    expect(result.state.coinBoostPercent).toBe(50); // reset, not accumulated
  });

  it('handles xp boost independently from coin boost', () => {
    const now = 1_000_000;
    // xp_50 package: gemCost 2
    const result = processCommand(baseState(), { ...coinCmd(), boostType: 'xp', gemCost: 2 } as Command, gameConfig, now, 1, { coinPercent: 0, xpPercent: 0 });
    expect(result.state.xpBoostPercent).toBe(50);
    expect(result.state.xpBoostExpiresAt).toBe(now + BOOST_DURATION);
    expect(result.state.coinBoostPercent).toBe(0);
  });

  it('fails with Insufficient gems when balance too low', () => {
    const state = { ...baseState(), gems: 0 };
    const result = processCommand(state, coinCmd({ gemCost: 10 }), gameConfig, 1_000_000, 1, { coinPercent: 0, xpPercent: 0 });
    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient gems');
  });
});
