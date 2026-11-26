import { z } from 'zod';
import { ProductionStageSchema, ProductionSchema } from '../schemas/production';
import { CommandSchema, BuyCommandSchema, ListCommandSchema, CollectCommandSchema, AssignWorkerCommandSchema, FireWorkerCommandSchema, EvictWorkerCommandSchema, UpgradeToSpecialistCommandSchema, FireAndEvictWorkerCommandSchema, SpawnVisitorCommandSchema, LiftVisitorCommandSchema, CollectTipCommandSchema, DeliverAllCommandSchema, UpgradeElevatorCommandSchema, UpgradeLobbyCommandSchema, ClaimDailyRewardCommandSchema, ExpandHotelCommandSchema, BuyFloorCommandSchema, OpenFloorCommandSchema, SpeedUpDeliveryCommandSchema, EvictLowLevelWorkersCommandSchema, CollectAllCommandSchema, ListAllCommandSchema, BuyAllCommandSchema, ClaimDailyTaskCommandSchema, UpgradeBusinessCategoryCommandSchema, UpgradeFloorCommandSchema, BuyVehicleCommandSchema, AcceptBusinessmanTaskCommandSchema, CancelBusinessmanTaskCommandSchema, ClaimBusinessmanTaskCommandSchema } from '../schemas/command';
import { GameConfigSchema, FloorConfigSchema, ProductionTypeConfigSchema, FloorTypeConfigSchema, LobbyConfigSchema, FloorUnlockConfigSchema } from '../schemas/gameConfig';
import { GameStateSchema, UnderConstructionSchema, ToolsSchema, StatsSchema, TokensSchema, DailyTaskProgressSchema, DailyTasksSchema, BusinessUpgradesSchema, VehiclesSchema, BusinessmanTaskSchema, BusinessmanTaskRewardSchema } from '../schemas/gameState';
import { WorkerSchema } from '../schemas/worker';
import { VisitorSchema, VisitorRoleSchema } from '../schemas/visitor';

export type ProductionStage = z.infer<typeof ProductionStageSchema>;
export type Production = z.infer<typeof ProductionSchema>;
export type Command = z.infer<typeof CommandSchema>;
export type BuyCommand = z.infer<typeof BuyCommandSchema>;
export type ListCommand = z.infer<typeof ListCommandSchema>;
export type CollectCommand = z.infer<typeof CollectCommandSchema>;
export type AssignWorkerCommand = z.infer<typeof AssignWorkerCommandSchema>;
export type FireWorkerCommand = z.infer<typeof FireWorkerCommandSchema>;
export type EvictWorkerCommand = z.infer<typeof EvictWorkerCommandSchema>;
export type UpgradeToSpecialistCommand = z.infer<typeof UpgradeToSpecialistCommandSchema>;
export type FireAndEvictWorkerCommand = z.infer<typeof FireAndEvictWorkerCommandSchema>;
export type SpawnVisitorCommand = z.infer<typeof SpawnVisitorCommandSchema>;
export type LiftVisitorCommand = z.infer<typeof LiftVisitorCommandSchema>;
export type CollectTipCommand = z.infer<typeof CollectTipCommandSchema>;
export type DeliverAllCommand = z.infer<typeof DeliverAllCommandSchema>;
export type UpgradeElevatorCommand = z.infer<typeof UpgradeElevatorCommandSchema>;
export type UpgradeLobbyCommand = z.infer<typeof UpgradeLobbyCommandSchema>;
export type ClaimDailyRewardCommand = z.infer<typeof ClaimDailyRewardCommandSchema>;
export type ExpandHotelCommand = z.infer<typeof ExpandHotelCommandSchema>;
export type BuyFloorCommand = z.infer<typeof BuyFloorCommandSchema>;
export type OpenFloorCommand = z.infer<typeof OpenFloorCommandSchema>;
export type SpeedUpDeliveryCommand = z.infer<typeof SpeedUpDeliveryCommandSchema>;
export type EvictLowLevelWorkersCommand = z.infer<typeof EvictLowLevelWorkersCommandSchema>;
export type CollectAllCommand = z.infer<typeof CollectAllCommandSchema>;
export type ListAllCommand = z.infer<typeof ListAllCommandSchema>;
export type BuyAllCommand = z.infer<typeof BuyAllCommandSchema>;
export type ClaimDailyTaskCommand = z.infer<typeof ClaimDailyTaskCommandSchema>;
export type UpgradeBusinessCategoryCommand = z.infer<typeof UpgradeBusinessCategoryCommandSchema>;
export type UpgradeFloorCommand = z.infer<typeof UpgradeFloorCommandSchema>;
export type BuyVehicleCommand = z.infer<typeof BuyVehicleCommandSchema>;
export type FloorUnlockConfig = z.infer<typeof FloorUnlockConfigSchema>;
export type UnderConstructionState = z.infer<typeof UnderConstructionSchema>;
export type ToolsState = z.infer<typeof ToolsSchema>;
export type GameConfig = z.infer<typeof GameConfigSchema>;
export type FloorConfig = z.infer<typeof FloorConfigSchema>;
export type ProductionTypeConfig = z.infer<typeof ProductionTypeConfigSchema>;
export type FloorTypeConfig = z.infer<typeof FloorTypeConfigSchema>;
export type LobbyConfig = z.infer<typeof LobbyConfigSchema>;
export type GameState = z.infer<typeof GameStateSchema>;
export type Worker = z.infer<typeof WorkerSchema>;
export type Visitor = z.infer<typeof VisitorSchema>;
export type VisitorRole = z.infer<typeof VisitorRoleSchema>;
export type Stats = z.infer<typeof StatsSchema>;
export type Tokens            = z.infer<typeof TokensSchema>;
export type BusinessUpgrades  = z.infer<typeof BusinessUpgradesSchema>;
export type Vehicles          = z.infer<typeof VehiclesSchema>;
export type DailyTaskProgress = z.infer<typeof DailyTaskProgressSchema>;
export type DailyTasks        = z.infer<typeof DailyTasksSchema>;
export interface Floor {
  id: number;
  productions: Production[];
}

export type EffectiveStage = ProductionStage | 'EMPTY';

export interface DerivedStatus {
  effectiveStage: EffectiveStage;
  timeRemaining: number;
  canAct: boolean;
  actionLabel: string | null;
}

export interface VehicleBonuses {
  baseCoinBoostPercent: number;
  baseXpBoostPercent: number;
  salesSpeedPercent: number;
  deliverySpeedPercent: number;
  xpPerSell: number;
  xpPerBuy: number;
  xpPerVisitor: number;
  tipPercent: number;
  extraLobbyCapacity: number;
  extraGemExchangeLimit: number;
}

// Shop / IAP types (shared between client and server)
export type ToolKey   = 'briks' | 'glass' | 'nails' | 'screw' | 'wood' | 'cement';
export type TokenColor = 'green' | 'blue' | 'yellow' | 'purple' | 'red';

export interface ShopRewards {
  gems?:   number;
  tools?:  Partial<Record<ToolKey, number>>;
  tokens?: Partial<Record<TokenColor, number>>;
}

export interface ShopPackData {
  id:          string;
  rcProductId: string;
  priceUsd:    number;
  rewards:     ShopRewards;
}

export type BusinessmanTask        = z.infer<typeof BusinessmanTaskSchema>;
export type BusinessmanTaskReward  = z.infer<typeof BusinessmanTaskRewardSchema>;
export type BusinessmanTaskType    = BusinessmanTask['taskType'];
export type AcceptBusinessmanTaskCommand  = z.infer<typeof AcceptBusinessmanTaskCommandSchema>;
export type CancelBusinessmanTaskCommand  = z.infer<typeof CancelBusinessmanTaskCommandSchema>;
export type ClaimBusinessmanTaskCommand   = z.infer<typeof ClaimBusinessmanTaskCommandSchema>;
