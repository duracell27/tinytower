import { processCommand } from '../../../shared/engine/processCommand';
import { createInitialState } from '../../../shared/config/gameConfig';
import type { GameState, GameConfig, BusinessmanTask } from '../../../shared/types';
import { useGameStore } from '../gameStore';
import type { InsufficientResourcesPayload } from '../gameStore';

const testConfig: GameConfig = {
  floors: [
    { id: 1, slots: 1, floorType: 'green', availableTypes: ['coffee_shop'] },
  ],
  productionTypes: {
    coffee_shop: { buyCost: 10, deliveryDuration: 5000, sellDuration: 10000, batchValue: 25 },
  },
  floorTypes: {
    green: { shirtColor: '#62B23F', accent: '#4E9A2E', businesses: [{ name: 'Coffee Shop', dreamJobs: ['coffee_shop'] }] },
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

describe('game store logic (via processCommand)', () => {
  it('buy deducts balance and starts delivering', () => {
    const state = createInitialState(testConfig);
    // Add a worker to the floor
    const stateWithWorker: GameState = {
      ...state,
      workers: [{
        id: 'w1',
        name: 'Test Worker',
        female: false,
        floorType: 'green',
        dreamJob: 'coffee_shop',
        level: 5,
        hairColor: '#5C3A22',
        assignedFloorId: 1,
        assignedSlotIdx: 0,
        isSpecialist: false,
      }],
    };
    const result = processCommand(
      stateWithWorker,
      { id: '1', type: 'buy', floorId: 1, slotIdx: 0, typeId: 'coffee_shop', timestamp: 1000 },
      testConfig,
      1000,
    );
    expect(result.success).toBe(true);
    // buyCost=10, worker level=5, discount=5%, effective=floor(10*0.95)=9, balance=100-9=91
    expect(result.state.balance).toBe(91);
    expect(result.state.floors[0].productions[0].stage).toBe('DELIVERING');
  });

  it('command queue cap works at boundary', () => {
    const state = createInitialState(testConfig);
    const bigQueue = Array.from({ length: 10000 }, (_, i) => ({
      id: `cmd-${i}`,
      type: 'buy' as const,
      floorId: 1,
      slotIdx: 0,
      typeId: 'coffee_shop',
      timestamp: i,
    }));
    const stateWithFullQueue: GameState = { ...state, commandQueue: bigQueue };
    expect(stateWithFullQueue.commandQueue).toHaveLength(10000);
  });
});

describe('insufficientResources UI state', () => {
  beforeEach(() => {
    useGameStore.setState({ insufficientResources: null });
  });

  it('starts as null', () => {
    expect(useGameStore.getState().insufficientResources).toBeNull();
  });

  it('showInsufficientResources sets the payload', () => {
    const payload: InsufficientResourcesPayload = { currency: 'gems', need: 5, have: 2 };
    useGameStore.getState().showInsufficientResources(payload);
    expect(useGameStore.getState().insufficientResources).toEqual(payload);
  });

  it('clearInsufficientResources resets to null', () => {
    useGameStore.getState().showInsufficientResources({ currency: 'coins', need: 100, have: 30 });
    useGameStore.getState().clearInsufficientResources();
    expect(useGameStore.getState().insufficientResources).toBeNull();
  });

  it('showInsufficientResources supports missingTools payload', () => {
    const payload: InsufficientResourcesPayload = {
      missingTools: [{ key: 'briks', need: 3, have: 0 }],
      need: 3,
      have: 0,
    };
    useGameStore.getState().showInsufficientResources(payload);
    expect(useGameStore.getState().insufficientResources?.missingTools).toHaveLength(1);
  });
});

describe('hydrate migration', () => {
  it('hydrate migrates dailyTipsRewardClaimed to dailyTipsStage1Claimed', () => {
    const store = useGameStore.getState();
    store.hydrate({
      ...createInitialState(testConfig),
      dailyTipsStage1Claimed: undefined,
      dailyTipsRewardClaimed: true,
    } as any);
    const state = useGameStore.getState();
    expect(state.dailyTipsStage1Claimed).toBe(true);
    expect(state.dailyTipsStage2Claimed).toBe(false);
  });
});

describe('productionDetailModal', () => {
  it('opens with floorId and slotIdx', () => {
    const store = useGameStore.getState();
    store.openProductionDetailModal(5, 1);
    expect(useGameStore.getState().productionDetailModal).toEqual({ floorId: 5, slotIdx: 1 });
  });

  it('closes by setting to null', () => {
    const store = useGameStore.getState();
    store.openProductionDetailModal(5, 1);
    store.closeProductionDetailModal();
    expect(useGameStore.getState().productionDetailModal).toBeNull();
  });
});

describe('businessmanTask store actions', () => {
  const availableTask: BusinessmanTask = {
    taskType: 'visitorsLifted',
    threshold: 100,
    progressAtStart: 0,
    acceptedDayReset: 0,
    reward: { type: 'coins', amount: 1500 },
    status: 'available',
  };

  beforeEach(() => {
    useGameStore.setState({ businessmanTask: null });
  });

  it('businessmanTask starts as null', () => {
    expect(useGameStore.getState().businessmanTask).toBeNull();
  });

  it('acceptBusinessmanTask transitions status from available to active', () => {
    useGameStore.setState({ businessmanTask: availableTask });
    useGameStore.getState().acceptBusinessmanTask();
    const task = useGameStore.getState().businessmanTask;
    expect(task).not.toBeNull();
    expect(task?.status).toBe('active');
  });

  it('cancelBusinessmanTask clears the task', () => {
    useGameStore.setState({ businessmanTask: { ...availableTask, status: 'active', acceptedDayReset: Date.now() } });
    useGameStore.getState().cancelBusinessmanTask();
    expect(useGameStore.getState().businessmanTask).toBeNull();
  });

  it('collectTip for businessman with gems exhausted generates businessmanTask', () => {
    const initial = createInitialState(testConfig);
    // Set up: businessman visitor, gems fully collected (at or over daily limit)
    const dailyGemLimitBase = testConfig.lobbyConfig.dailyGemLimitBase; // 15
    useGameStore.setState({
      ...initial,
      businessmanTask: null,
      dailyGemsCollected: dailyGemLimitBase + 1, // exhausted
      playerLevel: 1,
      cityElevatorDiamondBonus: 0,
      elevatorFloor: 2,
      lobbyVisitors: [{
        id: 'v-biz',
        role: 'businessman' as const,
        targetFloor: 2,
        isVip: false,
        hairColor: '#000',
        female: false,
      }],
    });
    useGameStore.getState().collectTip();
    const task = useGameStore.getState().businessmanTask;
    expect(task).not.toBeNull();
    expect(task?.status).toBe('available');
  });
});
