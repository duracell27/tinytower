import { z } from 'zod';
import { VisitorRoleSchema } from './visitor';

const ProductionBaseSchema = z.object({
  id: z.string(),
  floorId: z.number().int(),
  slotIdx: z.number().int(),
  timestamp: z.number(),
});

export const BuyCommandSchema = ProductionBaseSchema.extend({
  type: z.literal('buy'),
  typeId: z.string(),
});

export const ListCommandSchema = ProductionBaseSchema.extend({
  type: z.literal('list'),
});

export const CollectCommandSchema = ProductionBaseSchema.extend({
  type: z.literal('collect'),
});

export const AssignWorkerCommandSchema = z.object({
  id: z.string(),
  type: z.literal('assign_worker'),
  workerId: z.string(),
  floorId: z.number().int(),
  slotIdx: z.number().int(),
  timestamp: z.number(),
});

export const FireWorkerCommandSchema = z.object({
  id: z.string(),
  type: z.literal('fire_worker'),
  workerId: z.string(),
  timestamp: z.number(),
});

export const EvictWorkerCommandSchema = z.object({
  id: z.string(),
  type: z.literal('evict_worker'),
  workerId: z.string(),
  timestamp: z.number(),
});

export const UpgradeToSpecialistCommandSchema = z.object({
  id: z.string(),
  type: z.literal('upgrade_to_specialist'),
  workerId: z.string(),
  timestamp: z.number(),
});

export const FireAndEvictWorkerCommandSchema = z.object({
  id: z.string(),
  type: z.literal('fire_and_evict_worker'),
  workerId: z.string(),
  timestamp: z.number(),
});

const TimestampedBaseSchema = z.object({
  id: z.string(),
  timestamp: z.number(),
});

export const SpawnVisitorCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('spawn_visitor'),
  visitorId: z.string(),
  // optional for backward compat with old spawn_visitor commands without eager generation
  role: VisitorRoleSchema.optional(),
  isVip: z.boolean().optional(),
  targetFloor: z.number().int().positive().optional(),
  hairColor: z.string().optional(),
  female: z.boolean().optional(),
  pendingFloorType: z.string().optional(),
});

export const LiftVisitorCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('lift_visitor'),
  role: VisitorRoleSchema,
  isVip: z.boolean().optional(),
  targetFloor: z.number().int().positive(),
  hairColor: z.string().optional(),
  female: z.boolean().optional(),
  pendingFloorType: z.string().optional(),
});

export const ToolKeySchema = z.enum(['briks', 'glass', 'nails', 'screw', 'wood', 'cement']);

export const TokenColorSchema = z.enum(['green', 'blue', 'yellow', 'purple', 'red']);

export const BusinessmanTaskRewardSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('coins'),     amount: z.number().int().nonnegative() }),
  z.object({ type: z.literal('gems'),      amount: z.number().int().positive() }),
  z.object({ type: z.literal('coinBoost'), percent: z.literal(50), durationMs: z.number().positive() }),
  z.object({ type: z.literal('xpBoost'),  percent: z.literal(50), durationMs: z.number().positive() }),
  z.object({ type: z.literal('xp'),       percent: z.literal(1) }),
  z.object({ type: z.literal('material'), tool: ToolKeySchema, count: z.number().int().positive() }),
  z.object({ type: z.literal('token'),    color: TokenColorSchema, count: z.number().int().positive() }),
]);

export const BusinessmanTaskSchema = z.object({
  taskType: z.enum(['visitorsLifted', 'vipsLifted', 'goodsCollected', 'goodsListed', 'goodsBought', 'residentsAdded']),
  threshold: z.number().int().positive(),
  progressAtStart: z.number().int().nonnegative(),
  acceptedDayReset: z.number().nonnegative(),
  reward: BusinessmanTaskRewardSchema,
  status: z.enum(['available', 'active']),
});

const WorkerDataSchema = z.object({
  id: z.string(),
  name: z.string(),
  female: z.boolean(),
  floorType: z.string(),
  dreamJob: z.string(),
  level: z.number().int().min(1).max(9),
  hairColor: z.string(),
});

export const CollectTipCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('collect_tip'),
  visitorId: z.string().optional(),
  newWorker: WorkerDataSchema.optional(),
  newWorkers: z.array(WorkerDataSchema).optional(),
  builderTool: ToolKeySchema.optional(),
  builderTools: z.array(ToolKeySchema).optional(),
  businessmanTask: BusinessmanTaskSchema.optional(),
});

const ResolvedVisitorSchema = z.object({
  role: VisitorRoleSchema,
  isVip: z.boolean().optional(),
  targetFloor: z.number().int().positive(),
  hairColor: z.string().optional(),
  female: z.boolean().optional(),
  pendingFloorType: z.string().optional(),
});

export const DeliverAllCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('deliver_all'),
  builderTools: z.array(ToolKeySchema).optional(),
  preGeneratedWorkers: z.array(WorkerDataSchema).optional(),
  vipGuestWorkerBatches: z.array(z.array(WorkerDataSchema)).optional(),
  resolvedVisitors: z.array(ResolvedVisitorSchema).optional(),
  deliveredVisitorIds: z.array(z.string()).optional(),
  businessmanTask: BusinessmanTaskSchema.optional(),
});

export const UpgradeElevatorCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('upgrade_elevator'),
});

export const UpgradeLobbyCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('upgrade_lobby'),
});

export const UpgradeWarehouseCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('upgrade_warehouse'),
});

export const ClaimDailyRewardCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('claim_daily_reward'),
  stage: z.union([z.literal(1), z.literal(2)]),
});

export const ExpandHotelCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('expand_hotel'),
});

export const FillLobbyCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('fill_lobby'),
  visitors: z.array(z.object({
    visitorId: z.string(),
    // optional for backward compat with old fill_lobby commands without eager generation
    role: VisitorRoleSchema.optional(),
    isVip: z.boolean().optional(),
    targetFloor: z.number().int().positive().optional(),
    hairColor: z.string().optional(),
    female: z.boolean().optional(),
    pendingFloorType: z.string().optional(),
  })),
});

const FillAndDeliver5xVisitorSchema = z.object({
  visitorId: z.string(),
  role: VisitorRoleSchema.optional(),
  isVip: z.boolean().optional(),
  targetFloor: z.number().int().positive().optional(),
  hairColor: z.string().optional(),
  female: z.boolean().optional(),
  pendingFloorType: z.string().optional(),
});

const FillAndDeliver5xRoundSchema = z.object({
  visitors: z.array(FillAndDeliver5xVisitorSchema),
  resolvedVisitors: z.array(ResolvedVisitorSchema).optional(),
  builderTools: z.array(ToolKeySchema).optional(),
  preGeneratedWorkers: z.array(WorkerDataSchema).optional(),
  vipGuestWorkerBatches: z.array(z.array(WorkerDataSchema)).optional(),
});

export const FillAndDeliver5xCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('fill_and_deliver_5x'),
  rounds: z.array(FillAndDeliver5xRoundSchema),
  businessmanTask: BusinessmanTaskSchema.optional(),
});

export const BuyFloorCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('buy_floor'),
  floorId: z.number().int(),
  requiredTools: z.array(z.object({ tool: z.enum(['briks', 'glass', 'nails', 'screw', 'wood', 'cement']) })),
  freeFloor: z.boolean().optional(),
});

export const SelectFloorTypeCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('select_floor_type'),
  floorId: z.number().int(),
  floorType: z.string(),
});

export const OpenFloorCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('open_floor'),
  floorId: z.number().int(),
  floorType: z.string(),
  freeOpen: z.boolean().optional(),
});

export const ExchangeGemsCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('exchange_gems'),
  gems: z.number().int().positive(),
});

export const SpeedUpConstructionCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('speed_up_construction'),
  floorId: z.number().int().positive(),
  freeSpeedup: z.boolean().optional(),
});

export const SpeedUpDeliveryCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('speed_up_delivery'),
  floorId: z.number().int(),
  slotIdx: z.number().int().nonnegative(),
});

export const DevAddGemsCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('dev_add_gems'),
  amount: z.number().int().positive(),
});

export const ShopPurchaseCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('shop_purchase'),
  gems:   z.number().int().nonnegative().default(0),
  tools: z.object({
    briks:  z.number().int().nonnegative().default(0),
    glass:  z.number().int().nonnegative().default(0),
    nails:  z.number().int().nonnegative().default(0),
    screw:  z.number().int().nonnegative().default(0),
    wood:   z.number().int().nonnegative().default(0),
    cement: z.number().int().nonnegative().default(0),
  }).default({ briks: 0, glass: 0, nails: 0, screw: 0, wood: 0, cement: 0 }),
  tokens: z.object({
    green:  z.number().int().nonnegative().default(0),
    blue:   z.number().int().nonnegative().default(0),
    yellow: z.number().int().nonnegative().default(0),
    purple: z.number().int().nonnegative().default(0),
    red:    z.number().int().nonnegative().default(0),
  }).default({ green: 0, blue: 0, yellow: 0, purple: 0, red: 0 }),
});

export const EvictLowLevelWorkersCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('evict_low_level_workers'),
});

export const CollectAllCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('collect_all'),
});

export const ListAllCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('list_all'),
});

export const BuyAllCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('buy_all'),
});

export const ClaimDailyTaskCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('claim_daily_task'),
  taskKey: z.string(),
  tokenColor: z.enum(['green', 'blue', 'yellow', 'purple', 'red']),
  materialType: z.enum(['briks', 'glass', 'nails', 'screw', 'wood', 'cement']).optional(),
});

export const UpgradeBusinessCategoryCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('upgrade_business_category'),
  floorType: z.enum(['green', 'blue', 'yellow', 'purple', 'red']),
});

export const UpgradeFloorCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('upgrade_floor'),
  floorId: z.number().int().positive(),
});

export const ClaimTutorialTaskCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('claim_tutorial_task'),
  taskIndex: z.number().int().min(0).max(9),
});

export const ClaimTutorialFinalCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('claim_tutorial_final'),
});

export const BuyDailyGemsCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('buy_daily_gems'),
});

export const RecordInviteSentCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('record_invite_sent'),
});

export const BuyVehicleCommandSchema = TimestampedBaseSchema.extend({
  type: z.literal('buy_vehicle'),
  vehicleType: z.enum(['taxi', 'forklift', 'armored_truck', 'delivery_truck', 'bus']),
});

export const BuyBoostCommandSchema = TimestampedBaseSchema.extend({
  type:        z.literal('buy_boost'),
  boostType:   z.enum(['coin', 'xp']),
  percent:     z.number().int().min(50).max(300),
  durationMs:  z.number().int().positive().max(7 * 24 * 60 * 60 * 1000),  // max 7 days
  gemCost:     z.number().int().nonnegative(),
});
export type BuyBoostCommand = z.infer<typeof BuyBoostCommandSchema>;

export const AcceptBusinessmanTaskCommandSchema = TimestampedBaseSchema.extend({ type: z.literal('accept_businessman_task') });
export const CancelBusinessmanTaskCommandSchema = TimestampedBaseSchema.extend({ type: z.literal('cancel_businessman_task') });
export const ClaimBusinessmanTaskCommandSchema  = TimestampedBaseSchema.extend({ type: z.literal('claim_businessman_task') });

export const CommandSchema = z.discriminatedUnion('type', [
  BuyCommandSchema,
  ListCommandSchema,
  CollectCommandSchema,
  AssignWorkerCommandSchema,
  FireWorkerCommandSchema,
  EvictWorkerCommandSchema,
  UpgradeToSpecialistCommandSchema,
  FireAndEvictWorkerCommandSchema,
  SpawnVisitorCommandSchema,
  LiftVisitorCommandSchema,
  CollectTipCommandSchema,
  DeliverAllCommandSchema,
  UpgradeElevatorCommandSchema,
  UpgradeLobbyCommandSchema,
  UpgradeWarehouseCommandSchema,
  ClaimDailyRewardCommandSchema,
  ExpandHotelCommandSchema,
  FillLobbyCommandSchema,
  FillAndDeliver5xCommandSchema,
  BuyFloorCommandSchema,
  SelectFloorTypeCommandSchema,
  OpenFloorCommandSchema,
  ExchangeGemsCommandSchema,
  SpeedUpConstructionCommandSchema,
  SpeedUpDeliveryCommandSchema,
  DevAddGemsCommandSchema,
  ShopPurchaseCommandSchema,
  EvictLowLevelWorkersCommandSchema,
  CollectAllCommandSchema,
  ListAllCommandSchema,
  BuyAllCommandSchema,
  ClaimDailyTaskCommandSchema,
  UpgradeBusinessCategoryCommandSchema,
  UpgradeFloorCommandSchema,
  ClaimTutorialTaskCommandSchema,
  ClaimTutorialFinalCommandSchema,
  BuyDailyGemsCommandSchema,
  RecordInviteSentCommandSchema,
  BuyVehicleCommandSchema,
  BuyBoostCommandSchema,
  AcceptBusinessmanTaskCommandSchema,
  CancelBusinessmanTaskCommandSchema,
  ClaimBusinessmanTaskCommandSchema,
]);
