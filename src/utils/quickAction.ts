import { gameConfig } from '../../shared/config/gameConfig';
import { getProductionStatus } from '../../shared/engine/productionStatus';
import { FLOOR_STAR_MULTIPLIERS } from '../../shared/config/floorUpgradeConfig';
import { getFloorDiscount, getFloorSpecialistBonus, getRevenueMultiplier, getWorkerForSlot } from '../../shared/engine/workerUtils';
import type { Floor, Worker, Production } from '../../shared/types';

type SpeedBonuses = { salesSpeedPercent?: number; deliverySpeedPercent?: number; baseCoinBoostPercent?: number };

export type QuickActionMode = 'collect' | 'list' | 'buy' | 'speedup' | 'hire';

export type FloorActionInfo =
  | { mode: 'collect'; totalCoins: number }
  | { mode: 'list'; count: number; typeId?: string }
  | { mode: 'buy'; slotIdx: number; typeId: string; buyCost: number }
  | { mode: 'speedup'; gemCost: number }
  | { mode: 'hire' };

function derivedStage(prod: Production, now: number, starTimeMultiplier = 1, bonuses: SpeedBonuses = {}): string {
  if (!prod.typeId) return 'EMPTY';
  const tc = gameConfig.productionTypes[prod.typeId];
  if (!tc) return 'EMPTY';
  const sellDur = Math.max(1_000, tc.sellDuration * starTimeMultiplier * (1 - (bonuses.salesSpeedPercent ?? 0) / 100));
  const deliveryDur = Math.max(1_000, tc.deliveryDuration * (1 - (bonuses.deliverySpeedPercent ?? 0) / 100));
  return getProductionStatus(prod, tc, now, 0, sellDur, deliveryDur).effectiveStage;
}

function hasActiveDelivery(floor: Floor, now: number, bonuses: SpeedBonuses = {}): boolean {
  return floor.productions.some((p) => {
    if (p.stage !== 'DELIVERING' || !p.typeId) return false;
    const tc = gameConfig.productionTypes[p.typeId];
    if (!tc) return false;
    const dur = Math.max(1_000, tc.deliveryDuration * (1 - (bonuses.deliverySpeedPercent ?? 0) / 100));
    return (now - p.stageStartedAt) < dur;
  });
}

function getStarMult(floorId: number, floorStars: Record<string, number>) {
  const stars = floorStars[String(floorId)] ?? 0;
  return FLOOR_STAR_MULTIPLIERS[stars] ?? FLOOR_STAR_MULTIPLIERS[0];
}

export function getAvailableMode(
  floors: Floor[],
  workers: Worker[],
  now: number,
  floorStars: Record<string, number> = {},
  speedBonuses: SpeedBonuses = {},
): QuickActionMode | null {
  let hasList = false;
  let hasBuy = false;
  let hasSpeedup = false;
  let hasHire = false;

  for (const floor of floors) {
    const starTimeMultiplier = getStarMult(floor.id, floorStars).time;
    for (let slotIdx = 0; slotIdx < floor.productions.length; slotIdx++) {
      const prod = floor.productions[slotIdx];
      const stage = derivedStage(prod, now, starTimeMultiplier, speedBonuses);

      if (stage === 'READY_TO_COLLECT' && !!getWorkerForSlot(workers, floor.id, slotIdx)) return 'collect';
      if (stage === 'READY_TO_LIST') hasList = true;
      if (prod.stage === 'IDLE' && prod.typeId !== null && !hasActiveDelivery(floor, now, speedBonuses) && !!getWorkerForSlot(workers, floor.id, slotIdx)) hasBuy = true;
      if (prod.stage === 'DELIVERING' && prod.typeId !== null) {
        const tc = gameConfig.productionTypes[prod.typeId];
        if (tc && tc.deliveryDuration - (now - prod.stageStartedAt) > 0) hasSpeedup = true;
      }
      if (prod.typeId !== null && !getWorkerForSlot(workers, floor.id, slotIdx)) hasHire = true;
    }
  }

  if (hasList) return 'list';
  if (hasBuy) return 'buy';
  if (hasSpeedup) return 'speedup';
  if (hasHire) return 'hire';
  return null;
}

export function getFloorsForMode(
  mode: QuickActionMode,
  floors: Floor[],
  workers: Worker[],
  now: number,
  floorStars: Record<string, number> = {},
  speedBonuses: SpeedBonuses = {},
): Floor[] {
  return [...floors]
    .sort((a, b) => b.id - a.id)
    .filter((floor) => {
      const starTimeMultiplier = getStarMult(floor.id, floorStars).time;
      return floor.productions.some((prod, slotIdx) => {
        switch (mode) {
          case 'collect': return derivedStage(prod, now, starTimeMultiplier, speedBonuses) === 'READY_TO_COLLECT' && !!getWorkerForSlot(workers, floor.id, slotIdx);
          case 'list':    return derivedStage(prod, now, starTimeMultiplier, speedBonuses) === 'READY_TO_LIST';
          case 'buy':     return prod.stage === 'IDLE' && prod.typeId !== null && !hasActiveDelivery(floor, now, speedBonuses) && !!getWorkerForSlot(workers, floor.id, slotIdx);
          case 'speedup': {
            if (prod.stage !== 'DELIVERING' || !prod.typeId) return false;
            const tc = gameConfig.productionTypes[prod.typeId];
            return !!tc && tc.deliveryDuration - (now - prod.stageStartedAt) > 0;
          }
          case 'hire':    return prod.typeId !== null && !getWorkerForSlot(workers, floor.id, slotIdx);
        }
      });
    });
}

/** Returns the earliest timestamp (ms) at which any active DELIVERING/SELLING slot completes.
 *  Returns Infinity if no timers are running. Used to schedule a one-shot refresh of availableMode. */
export function nearestProductionCompletionAt(
  floors: Floor[],
  floorStars: Record<string, number> = {},
  speedBonuses: SpeedBonuses = {},
): number {
  let nearest = Infinity;
  for (const floor of floors) {
    const starMult = getStarMult(floor.id, floorStars);
    for (const prod of floor.productions) {
      if (!prod.typeId || (prod.stage !== 'DELIVERING' && prod.stage !== 'SELLING')) continue;
      const tc = gameConfig.productionTypes[prod.typeId];
      if (!tc) continue;
      const dur = prod.stage === 'DELIVERING'
        ? Math.max(1_000, tc.deliveryDuration * (1 - (speedBonuses.deliverySpeedPercent ?? 0) / 100))
        : Math.max(1_000, tc.sellDuration * starMult.time * (1 - (speedBonuses.salesSpeedPercent ?? 0) / 100));
      const endAt = prod.stageStartedAt + dur;
      if (endAt < nearest) nearest = endAt;
    }
  }
  return nearest;
}

export function getFloorActionInfo(
  mode: QuickActionMode,
  floor: Floor,
  now: number,
  workers: Worker[],
  coinBonusPercent = 0,
  openedFloorTypes: Record<string, string> = {},
  businessUpgrades: Record<string, number> = {},
  floorStars: Record<string, number> = {},
  speedBonuses: SpeedBonuses = {},
): FloorActionInfo | null {
  const starMult = getStarMult(floor.id, floorStars);
  switch (mode) {
    case 'collect': {
      const specialistBonusPercent = Math.round(getFloorSpecialistBonus(workers, floor.id) * 100);
      const staticFloorType = gameConfig.floors.find((f) => f.id === floor.id)?.floorType;
      const floorType = staticFloorType ?? openedFloorTypes[String(floor.id)] ?? '';
      const categoryBonus = (businessUpgrades[floorType] ?? 0) * 5;
      const coinMultiplier = 1 + (coinBonusPercent + specialistBonusPercent + categoryBonus) / 100;
      const baseCoinBoost = 1 + (speedBonuses.baseCoinBoostPercent ?? 0) / 100;
      const totalCoins = floor.productions.reduce((sum, prod, slotIdx) => {
        if (!prod.typeId) return sum;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) return sum;
        if (derivedStage(prod, now, starMult.time, speedBonuses) !== 'READY_TO_COLLECT') return sum;
        const worker = getWorkerForSlot(workers, floor.id, slotIdx);
        if (!worker) return sum;
        const workerMultiplier = getRevenueMultiplier(worker, floorType, prod.typeId);
        return sum + Math.floor(tc.batchValue * baseCoinBoost * starMult.value * coinMultiplier * workerMultiplier);
      }, 0);
      return totalCoins > 0 ? { mode: 'collect', totalCoins } : null;
    }

    case 'list': {
      const ready = floor.productions.filter(
        (prod) => prod.typeId !== null && derivedStage(prod, now, starMult.time, speedBonuses) === 'READY_TO_LIST',
      );
      if (ready.length === 0) return null;
      const typeId = ready.length === 1 ? ready[0].typeId ?? undefined : undefined;
      return { mode: 'list', count: ready.length, typeId };
    }

    case 'buy': {
      for (let slotIdx = floor.productions.length - 1; slotIdx >= 0; slotIdx--) {
        const prod = floor.productions[slotIdx];
        if (prod.stage === 'IDLE' && prod.typeId !== null && !!getWorkerForSlot(workers, floor.id, slotIdx)) {
          const tc = gameConfig.productionTypes[prod.typeId];
          if (!tc) continue;
          const discount = getFloorDiscount(workers, floor.id);
          const buyCost = Math.floor(tc.buyCost * starMult.cost * (1 - discount));
          return { mode: 'buy', slotIdx, typeId: prod.typeId, buyCost };
        }
      }
      return null;
    }

    case 'speedup': {
      const MS_PER_HOUR = 3_600_000;
      let gemCost = 0;
      for (const prod of floor.productions) {
        if (prod.stage !== 'DELIVERING' || !prod.typeId) continue;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) continue;
        const timeLeft = tc.deliveryDuration - (now - prod.stageStartedAt);
        if (timeLeft <= 0) continue;
        gemCost += Math.max(1, Math.ceil(timeLeft / MS_PER_HOUR));
      }
      return gemCost > 0 ? { mode: 'speedup', gemCost } : null;
    }

    case 'hire':
      return { mode: 'hire' };
  }
}
