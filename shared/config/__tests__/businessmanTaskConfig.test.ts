import { generateBusinessmanTask, getBusinessmanTaskProgress } from '../businessmanTaskConfig';
import type { GameState } from '../../types';

describe('generateBusinessmanTask', () => {
  it('visitorsLifted tier1 easy yields threshold 100', () => {
    const task = generateBusinessmanTask(5, 8, () => 0); // rand=0 → easy variant, visitorsLifted
    expect(task.taskType).toBe('visitorsLifted');
    expect(task.threshold).toBe(100);
  });

  it('visitorsLifted tier4 hard yields threshold 900', () => {
    let calls = 0;
    const mockRand = () => { calls++; return calls === 1 ? 0 : 0.99; };
    const task = generateBusinessmanTask(50, 50, mockRand);
    expect(task.taskType).toBe('visitorsLifted');
    expect(task.threshold).toBe(900);
  });

  it('returns status available', () => {
    const task = generateBusinessmanTask(10, 10, () => 0);
    expect(task.status).toBe('available');
  });

  it('returns progressAtStart 0 and acceptedDayReset 0', () => {
    const task = generateBusinessmanTask(10, 10, () => 0);
    expect(task.progressAtStart).toBe(0);
    expect(task.acceptedDayReset).toBe(0);
  });
});

describe('getBusinessmanTaskProgress', () => {
  it('returns correct field', () => {
    const fakeState = {
      dailyTasks: {
        progress: {
          visitorsLifted: 42,
          vipsLifted: 0,
          goodsBought: 0,
          residentsAdded: 0,
          gemsPurchased: 0,
          goodsCollected: 0,
          floorsBuilt: 0,
          floorsStarted: 0,
          residentsEvicted: 0,
          goodsListed: 0,
        },
        claimed: [],
        doubleRewardActive: false,
      },
    };
    expect(getBusinessmanTaskProgress(fakeState as unknown as Pick<GameState, 'dailyTasks'>, 'visitorsLifted')).toBe(42);
  });
});
