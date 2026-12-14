import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { processCommand } from '@shared/engine/processCommand';
import { computeVehicleBonuses } from '@shared/engine/vehicleUtils';
import { checkDailyReset } from '@shared/engine/lobbyUtils';
import { DAILY_TASKS } from '@shared/config/dailyTasksConfig';
import { xpForCommand, applyXpGain } from '@shared/engine/xp';
import { gameConfig, createInitialState } from '@shared/config/gameConfig';

const defaultDailyProgress = createInitialState(gameConfig).dailyTasks.progress;
import { calcRevenuePerMin } from '@shared/engine/ratingUtils';
import type { GameState, Command, Floor, Production, Worker } from '@shared/types';
import type { NewAchievementGrant, CategoryProgressState } from '@shared/types/achievements';
import { AchievementService } from '../achievement/achievement.service';
import { NotificationsService } from '../notifications/notifications.service';
import { REGISTERED_COINS, LEVEL10_GEMS, LEVEL30_GEMS } from '../referral/referral-constants';
import { CityService } from '../city/city.service';
import { CityBuildingService, CityBuildingBonuses } from '../city/city-building.service';
import { CityTaskService, CityTaskSummaryDto } from '../city/city-task.service';
import { computeTaskDelta, isWeekendUTC, currentWeekStart } from '../city/city-task.constants';
import { getCityLevel } from '../city/city-level';
import { isWeekdayUTC } from '../tournament/tournament.constants';
import {
  DAILY_LOGIN_REWARD_SCHEDULE,
  DAILY_LOGIN_BOOST_DURATION_MS,
  type DailyLoginExtra,
} from '@shared/config/dailyLoginRewardConfig';

export interface SyncResult {
  state: GameState;
  stateVersion: number;
  ackCursor: number;
  serverTime: number;
  playerLevel: number;
  playerXp: number;
  newAchievements: NewAchievementGrant[];
  coinBonusPercent: number;
  xpBonusPercent: number;
  cityMarketingBonus: number;
  cityPrBonus: number;
  cityBuildingBonuses: CityBuildingBonuses;
  categoryProgress: Record<string, CategoryProgressState>;
  dailyLoginReward: {
    day: number;
    coins: number;
    gems: number;
    tools?: Array<'briks' | 'glass' | 'nails' | 'screw' | 'wood' | 'cement'>;
    tokens?: Array<'green' | 'blue' | 'yellow' | 'purple' | 'red'>;
    boost?: { type: 'coin' | 'xp'; percent: 50 | 100; extended: boolean };
    tomorrowReward: { coins: number; gems: number; extra: DailyLoginExtra };
  } | null;
  acceptedCommandIds: string[];
  failedCommandIds: string[];
  cityTasks?: { tasks: CityTaskSummaryDto[]; myActiveTaskId: string | null; cityStyleStars: number; isWeekend: boolean; weeklyResult: any | null };
  weeklyTokenCount: number;
  pendingReferralClaims: Array<{
    id: string;
    referredName: string;
    milestone: 'registered' | 'level10' | 'level30';
    gems?: number;
    coins?: number;
  }>;
  referralPurchaseBonuses: Array<{
    referredName: string;
    bonus: number;
    purchaseAmount: number;
  }>;
}

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private prisma: PrismaService,
    private achievementService: AchievementService,
    private cityService: CityService,
    private cityBuildingService: CityBuildingService,
    private cityTaskService: CityTaskService,
    private notificationsService: NotificationsService,
  ) {}

  async processSync(
    playerId: string,
    commands: Command[],
    lastAckCursor: number,
    pushLanguage?: string,
    platform?: string,
  ): Promise<SyncResult> {
    const serverNow = Date.now();

    const player = await this.prisma.player.findUnique({
      where: { id: playerId },
      include: {
        floors: {
          include: { productions: { orderBy: { slotIdx: 'asc' } } },
          orderBy: { floorId: 'asc' },
        },
        workers: true,
        state: true,
        floorConstructions: true,
        floorTypes: true,
        cityMembership: { select: { cityId: true } },
      },
    });

    if (!player) throw new NotFoundException('Player not found');

    const existingIds =
      commands.length > 0
        ? new Set(
            (
              await this.prisma.commandLog.findMany({
                where: { playerId, id: { in: commands.map((c) => c.id) } },
                select: { id: true },
              })
            ).map((r) => r.id),
          )
        : new Set<string>();

    const SERVER_ONLY_COMMAND_TYPES = new Set(['dev_add_gems']);
    const newCommands = commands
      .filter((c) => !existingIds.has(c.id) && c.timestamp > lastAckCursor && !SERVER_ONLY_COMMAND_TYPES.has(c.type))
      .sort((a, b) => a.timestamp - b.timestamp);

    this.logger.log(
      `[sync] player=${playerId} total=${commands.length} existing=${existingIds.size} ` +
      `belowCursor=${commands.filter(c => c.timestamp <= lastAckCursor && !existingIds.has(c.id)).length} ` +
      `new=${newCommands.length} cursor=${lastAckCursor}`,
    );
    if (commands.length > 0) {
      this.logger.log(
        `[sync] all types: ${commands.map(c => `${c.type}(ts=${c.timestamp},inLog=${existingIds.has(c.id)})`).join(' | ')}`,
      );
    }

    const gameStateBefore = this.dbToGameState(player);
    let gameState = checkDailyReset(gameStateBefore, serverNow);
    let taskDeltaProgress = gameState.dailyTasks.progress;
    let taskDeltaGems = gameState.dailyGemsCollected;

    // If a daily reset just fired and doubleRewardActive ended up false, the server may
    // have missed offline claim_daily_task commands from the previous day (server was down).
    // Recalculate by combining already-stored claims with yesterday's claims in this batch.
    if (gameState.lastDailyReset > gameStateBefore.lastDailyReset && !gameState.dailyTasks.doubleRewardActive) {
      const visibleTaskKeys = new Set<string>(DAILY_TASKS.filter((t) => !t.hidden).map((t) => t.key));
      const prevDayBatchClaims = newCommands
        .filter((c) => c.type === 'claim_daily_task' && c.timestamp < gameState.lastDailyReset)
        .map((c) => (c as Extract<typeof c, { type: 'claim_daily_task' }>).taskKey)
        .filter((k) => visibleTaskKeys.has(k));
      const allPrevDayClaims = new Set([
        ...gameStateBefore.dailyTasks.claimed.filter((k) => visibleTaskKeys.has(k)),
        ...prevDayBatchClaims,
      ]);
      if (allPrevDayClaims.size >= 7) {
        gameState = { ...gameState, dailyTasks: { ...gameState.dailyTasks, doubleRewardActive: true } };
        this.logger.log(`[sync] player=${playerId} doubleRewardActive restored from offline claims (${allPrevDayClaims.size} prev-day tasks)`);
      }
    }
    const acceptedCommands: Command[] = [];
    let totalXpGained = 0;
    let claimedTokenCount = 0;

    const _cityMembershipId = player.cityMembership?.cityId ?? null;
    const _playerFloorCount = player.floors.length;
    const _zeroBonuses: CityBuildingBonuses = { deliveryBonus: 0, sellBonus: 0, revenueBonus: 0, personalXpBonus: 0, cityXpBonus: 0, elevatorDiamondBonus: 0, hotelBonus: 0 };
    const cityBuildingBonuses: CityBuildingBonuses = _cityMembershipId
      ? await this.cityBuildingService.getBuildingBonusesForCity(_cityMembershipId, _playerFloorCount)
      : _zeroBonuses;

    const _cityLevelBonus = await this.cityService.getCityBonusForPlayer(playerId);
    const cityMarketingBonus = _cityLevelBonus?.level ?? 0;
    const cityPrBonus        = _cityLevelBonus?.level ?? 0;

    const todayMidnight = (() => {
      const d = new Date(serverNow);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    })();
    const registrationMidnight = (() => {
      const d = new Date(player.createdAt);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    })();
    const shouldCheckLoginReward =
      Number(player.state?.lastDailyLoginClaimedAt ?? 0) < todayMidnight &&
      registrationMidnight < todayMidnight;
    let dailyLoginReward: SyncResult['dailyLoginReward'] = null;
    let nextLoginStreak: number | null = null;

    for (const command of newCommands) {
      const prevBalance = gameState.balance;
      let result: ReturnType<typeof processCommand>;
      try {
        const vb = computeVehicleBonuses(gameState.vehicles);
        result = processCommand(
          gameState, command, gameConfig, command.timestamp, player.playerLevel,
          {
            coinPercent: gameState.coinBonusPercent + cityMarketingBonus + (command.timestamp < gameState.coinBoostExpiresAt ? (gameState.coinBoostPercent ?? 0) : 0) + cityBuildingBonuses.revenueBonus,
            xpPercent:   gameState.xpBonusPercent   + cityPrBonus        + (command.timestamp < gameState.xpBoostExpiresAt   ? (gameState.xpBoostPercent   ?? 0) : 0) + cityBuildingBonuses.personalXpBonus,
            ...vb,
            salesSpeedPercent:    (vb.salesSpeedPercent    ?? 0) + cityBuildingBonuses.sellBonus,
            deliverySpeedPercent: (vb.deliverySpeedPercent ?? 0) + cityBuildingBonuses.deliveryBonus,
            extraGemExchangeLimit: (vb.extraGemExchangeLimit ?? 0) + cityBuildingBonuses.elevatorDiamondBonus,
            extraHotelCapacity: cityBuildingBonuses.hotelBonus,
          },
        );
      } catch (e) {
        this.logger.error(`Command ${command.id} (${command.type}) threw: ${e}`);
        continue;
      }
      if (result.success) {
        const xp = result.xpGained !== undefined
          ? result.xpGained
          : xpForCommand(command.type, prevBalance, result.state.balance);
        totalXpGained += xp;
        if (command.type === 'claim_daily_task') {
          const tBefore = gameState.tokens.green + gameState.tokens.blue + gameState.tokens.yellow + gameState.tokens.purple + gameState.tokens.red;
          const tAfter  = result.state.tokens.green + result.state.tokens.blue + result.state.tokens.yellow + result.state.tokens.purple + result.state.tokens.red;
          claimedTokenCount += tAfter - tBefore;
        }
        gameState = result.state;
        acceptedCommands.push(command);
      } else {
        this.logger.warn(
          `[sync] FAILED cmd=${command.id} type=${command.type} ts=${command.timestamp} error="${result.error}"`,
        );
      }
    }

    const accumulatedTaskDelta = computeTaskDelta(
      taskDeltaProgress, gameState.dailyTasks.progress,
      taskDeltaGems, gameState.dailyGemsCollected,
    );

    let boughtCount = 0;
    let listedCount = 0;
    let collectCount = 0;
    for (const cmd of acceptedCommands) {
      if (cmd.type === 'buy')     boughtCount++;
      if (cmd.type === 'list')    listedCount++;
      if (cmd.type === 'collect') collectCount++;
    }
    const passengersCount = gameState.stats.totalPassengersLifted - gameStateBefore.stats.totalPassengersLifted;

    // Compute failed command IDs here (before the transaction) so we can use
    // failedCommandIds.length in the stateVersion bump condition below.
    const NEVER_AUTO_ACK = new Set(['shop_purchase']);
    const failedCommandIds = newCommands
      .filter(c =>
        !acceptedCommands.some(a => a.id === c.id) &&
        !NEVER_AUTO_ACK.has(c.type),
      )
      .map(c => c.id);

    // Capture balances after commands but before XP level-up rewards
    const baseBalance = gameState.balance;
    const baseGems = gameState.gems;

    let xpResult = applyXpGain(player.playerLevel, player.playerXp, totalXpGained);
    gameState = {
      ...gameState,
      balance: baseBalance + xpResult.bonusCoins,
      gems: baseGems + xpResult.bonusGems,
    };

    // cityMarketingBonus / cityPrBonus are already computed above the command loop.


    const currentRevenue = calcRevenuePerMin(
      gameState.floors,
      gameState.workers,
      gameState.openedFloorTypes ?? {},
      gameConfig,
      serverNow,
      gameState.businessUpgrades,
      gameState.coinBonusPercent + cityMarketingBonus,
      gameState.floorStars,
      gameState.coinBoostPercent,
      gameState.coinBoostExpiresAt,
    );
    // +1 for the lobby (floor 1) which is always present but not in gameConfig.floors or openedFloorTypes
    const currentOpenedFloors = 1 + gameConfig.floors.length + Object.keys(gameState.openedFloorTypes ?? {}).length;
    const floorsOpenedCount = currentOpenedFloors - (1 + gameConfig.floors.length + Object.keys(gameStateBefore.openedFloorTypes ?? {}).length);

    let ackCursor = lastAckCursor;
    let allNewGrants: NewAchievementGrant[] = [];
    let coinBonusDelta = 0;
    let xpBonusDelta = 0;

    if (acceptedCommands.length > 0 || newCommands.length === 0 || shouldCheckLoginReward || failedCommandIds.length > 0) {
      try {
      await this.prisma.$transaction(async (tx) => {
        // Re-read playerLevel/playerXp under a row lock to prevent concurrent-sync races.
        // If another request committed a level change between our initial read and now,
        // recompute XP from the locked values so both requests' rewards are applied correctly.
        const [locked] = await tx.$queryRaw<{
          playerLevel: number;
          playerXp: number;
          totalBought: number;
          totalListed: number;
          totalCollected: number;
          totalPassengersLifted: number;
          totalTokensClaimed: number;
          maxRevenuePerMin: number;
        }[]>`
          SELECT "playerLevel", "playerXp", "totalBought", "totalListed", "totalCollected", "totalPassengersLifted", "totalTokensClaimed", "maxRevenuePerMin"
          FROM "Player" WHERE id = ${playerId} FOR UPDATE
        `;
        if (locked && (locked.playerLevel !== player.playerLevel || locked.playerXp !== player.playerXp)) {
          xpResult = applyXpGain(locked.playerLevel, locked.playerXp, totalXpGained);
          gameState = {
            ...gameState,
            balance: baseBalance + xpResult.bonusCoins,
            gems: baseGems + xpResult.bonusGems,
          };
        }

        // Mark referral milestones inside the transaction using the locked level as the "before"
        // state so concurrent syncs that recompute xpResult don't miss a threshold crossing.
        const levelBefore = locked?.playerLevel ?? player.playerLevel;
        if (levelBefore < 30 && xpResult.playerLevel >= 30) {
          await tx.referral.updateMany({
            where: { referredId: playerId, level30ReachedAt: null },
            data: { level30ReachedAt: new Date() },
          });
        }
        if (levelBefore < 10 && xpResult.playerLevel >= 10) {
          await tx.referral.updateMany({
            where: { referredId: playerId, level10ReachedAt: null },
            data: { level10ReachedAt: new Date() },
          });
        }

        // Daily login reward — re-read under the Player FOR UPDATE lock to deduplicate
        if (shouldCheckLoginReward) {
          const currentState = await tx.playerState.findUnique({
            where: { playerId },
            select: { lastDailyLoginClaimedAt: true, loginStreak: true },
          });
          if (Number(currentState?.lastDailyLoginClaimedAt ?? 0) < todayMidnight) {
            const yesterdayMidnight = todayMidnight - 86_400_000;
            const lastClaimed = Number(currentState?.lastDailyLoginClaimedAt ?? 0);
            const prevStreak = currentState?.loginStreak ?? 1;
            const isConsecutive = lastClaimed >= yesterdayMidnight && lastClaimed < todayMidnight;
            const nextStreak = isConsecutive
              ? (prevStreak >= 7 ? 1 : prevStreak + 1)
              : 1;

            const dayConfig = DAILY_LOGIN_REWARD_SCHEDULE[nextStreak - 1];
            const loginCoins = Math.floor(player.floors.length * 3000 * dayConfig.coinsMultiplier);

            // Apply coins + gems
            gameState = { ...gameState, balance: gameState.balance + loginCoins, gems: gameState.gems + dayConfig.gems };

            // Apply extra reward
            const toolTypes = ['briks', 'glass', 'nails', 'screw', 'wood', 'cement'] as const;
            const tokenColors = ['green', 'blue', 'yellow', 'purple', 'red'] as const;
            let rewardTools: Array<typeof toolTypes[number]> | undefined;
            let rewardTokens: Array<typeof tokenColors[number]> | undefined;
            let rewardBoost: { type: 'coin' | 'xp'; percent: 50 | 100; extended: boolean } | undefined;

            const extra = dayConfig.extra;
            if (extra?.type === 'tool') {
              rewardTools = Array.from({ length: extra.count }, () => toolTypes[Math.floor(Math.random() * toolTypes.length)]);
              const updatedTools = { ...gameState.tools };
              for (const t of rewardTools) updatedTools[t] = (updatedTools[t] ?? 0) + 1;
              gameState = { ...gameState, tools: updatedTools };
            } else if (extra?.type === 'token') {
              rewardTokens = Array.from({ length: extra.count }, () => tokenColors[Math.floor(Math.random() * tokenColors.length)]);
              const updatedTokens = { ...gameState.tokens };
              for (const c of rewardTokens) updatedTokens[c] = (updatedTokens[c] ?? 0) + 1;
              gameState = { ...gameState, tokens: updatedTokens };
            } else if (extra?.type === 'coinBoost' || extra?.type === 'xpBoost') {
              const isCoin = extra.type === 'coinBoost';
              const expField = isCoin ? 'coinBoostExpiresAt' : 'xpBoostExpiresAt';
              const pctField = isCoin ? 'coinBoostPercent' : 'xpBoostPercent';
              const isActive = (gameState[expField] ?? 0) > serverNow;
              if (isActive) {
                gameState = { ...gameState, [expField]: (gameState[expField] ?? 0) + DAILY_LOGIN_BOOST_DURATION_MS };
                rewardBoost = { type: isCoin ? 'coin' : 'xp', percent: extra.percent, extended: true };
              } else {
                gameState = {
                  ...gameState,
                  [pctField]: extra.percent,
                  [expField]: serverNow + DAILY_LOGIN_BOOST_DURATION_MS,
                };
                rewardBoost = { type: isCoin ? 'coin' : 'xp', percent: extra.percent, extended: false };
              }
            }

            // Tomorrow's reward
            const tomorrowDay = nextStreak >= 7 ? 1 : nextStreak + 1;
            const tomorrowConfig = DAILY_LOGIN_REWARD_SCHEDULE[tomorrowDay - 1];
            const tomorrowCoins = Math.floor(player.floors.length * 3000 * tomorrowConfig.coinsMultiplier);

            dailyLoginReward = {
              day: nextStreak,
              coins: loginCoins,
              gems: dayConfig.gems,
              ...(rewardTools ? { tools: rewardTools } : {}),
              ...(rewardTokens ? { tokens: rewardTokens } : {}),
              ...(rewardBoost ? { boost: rewardBoost } : {}),
              tomorrowReward: { coins: tomorrowCoins, gems: tomorrowConfig.gems, extra: tomorrowConfig.extra },
            };

            // Persist for upsert branches below
            nextLoginStreak = nextStreak;
          }
        }
        // Compute final stats using locked player values + deltas to avoid stale reads under concurrency
        const finalStats = {
          totalBought:           (locked?.totalBought           ?? player.totalBought)           + boughtCount,
          totalListed:           (locked?.totalListed            ?? player.totalListed)            + listedCount,
          totalCollected:        (locked?.totalCollected         ?? player.totalCollected)         + collectCount,
          totalPassengersLifted: (locked?.totalPassengersLifted  ?? player.totalPassengersLifted)  + passengersCount,
          totalTokensClaimed:    (locked?.totalTokensClaimed     ?? player.totalTokensClaimed)     + claimedTokenCount,
          totalFloorsOpened:     (locked as any)?.totalFloorsOpened ?? (player as any).totalFloorsOpened ?? 0,
        };
        gameState = { ...gameState, stats: finalStats };

        // Achievement progress
        const categoryDeltas: [string, number, number?][] = [
          ['buy',      boughtCount],
          ['list',     listedCount],
          ['collect',  collectCount],
          ['elevator', passengersCount],
          ['floors',   floorsOpenedCount, currentOpenedFloors],
          ['tokens',   claimedTokenCount],
        ];
        for (const [key, amount, initialAmount] of categoryDeltas) {
          if (amount === 0 && initialAmount === undefined) continue;
          const r = await this.achievementService.incrementProgress(tx, playerId, key, amount, initialAmount);
          gameState = { ...gameState, gems: gameState.gems + r.gemsToAdd };
          coinBonusDelta += r.coinBonusDelta;
          xpBonusDelta   += r.xpBonusDelta;
          allNewGrants.push(...r.newGrants);
        }

        if (coinBonusDelta > 0 || xpBonusDelta > 0) {
          await tx.playerState.update({
            where: { playerId },
            data: {
              coinBonusPercent: { increment: coinBonusDelta },
              xpBonusPercent:   { increment: xpBonusDelta },
            },
          });
        }

        // Update city task progress from this sync's command delta
        if (player.cityMembership) {
          await this.cityTaskService.updateProgressFromDelta(playerId, accumulatedTaskDelta, tx as any);
        }

        // Track weekly tournament tokens (Mon–Fri only)
        if (claimedTokenCount > 0 && isWeekdayUTC()) {
          const weekStart = currentWeekStart();
          await tx.playerWeeklyTokens.upsert({
            where: { playerId_weekStart: { playerId, weekStart } },
            create: { playerId, weekStart, count: claimedTokenCount },
            update: { count: { increment: claimedTokenCount } },
          });
        }

        // Contribute XP earned this sync to the city if the player is a member
        if (totalXpGained > 0 && player.cityMembership) {
          const cityId = player.cityMembership.cityId;
          const cityBefore = await tx.city.findUnique({ where: { id: cityId }, select: { cityXp: true } });
          const oldLevel = cityBefore ? getCityLevel(cityBefore.cityXp) : 1;

          const cityXpContribution = Math.floor(totalXpGained * (1 + cityBuildingBonuses.cityXpBonus / 100));
          const updatedCity = await tx.city.update({
            where: { id: cityId },
            data: { cityXp: { increment: cityXpContribution } },
            select: { cityXp: true },
          });
          await tx.cityMembership.update({
            where: { playerId },
            data: {
              cityXp: { increment: cityXpContribution },
              xpPeriod: { increment: cityXpContribution },
            },
          });


          const newLevel = getCityLevel(updatedCity.cityXp);
          if (newLevel > oldLevel) {
            await tx.cityHistoryEvent.create({
              data: {
                cityId,
                eventType: 'CITY_LEVEL_UP',
                actorId: playerId,
                actorName: player.playerName,
                toLevel: newLevel,
              },
            });
          }
        }

        // Single consolidated player update with all final values
        await tx.player.update({
          where: { id: playerId },
          data: {
            balance: { increment: gameState.balance - gameStateBefore.balance },
            playerLevel: xpResult.playerLevel,
            playerXp: xpResult.playerXp,
            totalBought:           { increment: boughtCount },
            totalListed:           { increment: listedCount },
            totalCollected:        { increment: collectCount },
            totalPassengersLifted: { increment: passengersCount },
            totalTokensClaimed:    { increment: claimedTokenCount },
            stateVersion: {
              increment: (acceptedCommands.length > 0 || allNewGrants.length > 0 || !!dailyLoginReward || failedCommandIds.length > 0) ? 1 : 0,
            },
            lastSeenAt: new Date(serverNow),
            openedFloorsCount: currentOpenedFloors,
            inactivityNotifiedAt: null,
            notifiedCollect: null,
            notifiedStock: null,
            notifiedPurchase: null,
            ...(pushLanguage ? { pushLanguage } : {}),
            ...(platform ? { platform } : {}),
            ...(currentRevenue > (locked?.maxRevenuePerMin ?? player.maxRevenuePerMin ?? 0)
              ? { maxRevenuePerMin: currentRevenue }
              : {}),
          },
        });

        await tx.playerState.upsert({
          where: { playerId },
          create: {
            playerId,
            gems: gameState.gems,
            lobbyCapacity: gameState.lobbyCapacity,
            hotelCapacity: gameState.hotelCapacity,
            elevatorLevel: gameState.elevatorLevel,
            elevatorFloor: gameState.elevatorFloor,
            warehouseLevel: gameState.warehouseLevel ?? 0,
            dailyTips: gameState.dailyTips,
            dailyGemsCollected: gameState.dailyGemsCollected,
            dailyTipsRewardClaimed: gameState.dailyTipsStage1Claimed,
            dailyTipsStage2Claimed: gameState.dailyTipsStage2Claimed,
            dailyFillLobbyUses: gameState.dailyFillLobbyUses,
            lastDailyReset: BigInt(gameState.lastDailyReset),
            nextVisitorAt: BigInt(gameState.nextVisitorAt),
            briks: gameState.tools.briks,
            glass: gameState.tools.glass,
            nails: gameState.tools.nails,
            screw: gameState.tools.screw,
            wood:  gameState.tools.wood,
            cement: gameState.tools.cement,
            lobbyVisitors: gameState.lobbyVisitors,
            ...(dailyLoginReward ? { lastDailyLoginClaimedAt: BigInt(serverNow), loginStreak: nextLoginStreak ?? 1 } : {}),
            tokenGreen:             gameState.tokens.green,
            tokenBlue:              gameState.tokens.blue,
            tokenYellow:            gameState.tokens.yellow,
            tokenPurple:            gameState.tokens.purple,
            tokenRed:               gameState.tokens.red,
            businessUpgradeGreen:   gameState.businessUpgrades.green,
            businessUpgradeBlue:    gameState.businessUpgrades.blue,
            businessUpgradeYellow:  gameState.businessUpgrades.yellow,
            businessUpgradePurple:  gameState.businessUpgrades.purple,
            businessUpgradeRed:     gameState.businessUpgrades.red,
            vehicleTaxi:          gameState.vehicles.taxi,
            vehicleForklift:      gameState.vehicles.forklift,
            vehicleArmoredTruck:  gameState.vehicles.armored_truck,
            vehicleDeliveryTruck: gameState.vehicles.delivery_truck,
            vehicleBus:           gameState.vehicles.bus,
            coinBoostPercent:   gameState.coinBoostPercent   ?? 0,
            xpBoostPercent:     gameState.xpBoostPercent     ?? 0,
            coinBoostExpiresAt: BigInt(Math.round(gameState.coinBoostExpiresAt ?? 0)),
            xpBoostExpiresAt:   BigInt(Math.round(gameState.xpBoostExpiresAt   ?? 0)),
            dailyTasksProgress:     gameState.dailyTasks.progress,
            dailyTasksClaimed:      gameState.dailyTasks.claimed,
            dailyTasksDoubleReward: gameState.dailyTasks.doubleRewardActive,
            floorStars:             gameState.floorStars,
            tutorialProgress:       gameState.tutorialProgress ?? {},
            tutorialTasks:          gameState.tutorialTasks ?? { currentIndex: 0, snapshot: {}, claimedFinal: false },
            businessmanTask:              gameState.businessmanTask ?? Prisma.JsonNull,
            businessmanTaskCooldownUntil: BigInt(gameState.businessmanTaskCooldownUntil ?? 0),
          },
          update: {
            // gems and tokens use increment-by-delta to avoid overwriting concurrent server-side
            // grants (e.g. tournament rewards) that ran between our DB read and this upsert.
            gems: { increment: gameState.gems - gameStateBefore.gems },
            lobbyCapacity: gameState.lobbyCapacity,
            hotelCapacity: gameState.hotelCapacity,
            elevatorLevel: gameState.elevatorLevel,
            elevatorFloor: gameState.elevatorFloor,
            warehouseLevel: gameState.warehouseLevel ?? 0,
            dailyTips: gameState.dailyTips,
            dailyGemsCollected: gameState.dailyGemsCollected,
            dailyTipsRewardClaimed: gameState.dailyTipsStage1Claimed,
            dailyTipsStage2Claimed: gameState.dailyTipsStage2Claimed,
            dailyFillLobbyUses: gameState.dailyFillLobbyUses,
            lastDailyReset: BigInt(gameState.lastDailyReset),
            nextVisitorAt: BigInt(gameState.nextVisitorAt),
            briks:  { increment: gameState.tools.briks  - gameStateBefore.tools.briks  },
            glass:  { increment: gameState.tools.glass  - gameStateBefore.tools.glass  },
            nails:  { increment: gameState.tools.nails  - gameStateBefore.tools.nails  },
            screw:  { increment: gameState.tools.screw  - gameStateBefore.tools.screw  },
            wood:   { increment: gameState.tools.wood   - gameStateBefore.tools.wood   },
            cement: { increment: gameState.tools.cement - gameStateBefore.tools.cement },
            lobbyVisitors: gameState.lobbyVisitors,
            ...(dailyLoginReward ? { lastDailyLoginClaimedAt: BigInt(serverNow), loginStreak: nextLoginStreak ?? 1 } : {}),
            tokenGreen:             { increment: gameState.tokens.green   - gameStateBefore.tokens.green },
            tokenBlue:              { increment: gameState.tokens.blue    - gameStateBefore.tokens.blue },
            tokenYellow:            { increment: gameState.tokens.yellow  - gameStateBefore.tokens.yellow },
            tokenPurple:            { increment: gameState.tokens.purple  - gameStateBefore.tokens.purple },
            tokenRed:               { increment: gameState.tokens.red     - gameStateBefore.tokens.red },
            businessUpgradeGreen:   gameState.businessUpgrades.green,
            businessUpgradeBlue:    gameState.businessUpgrades.blue,
            businessUpgradeYellow:  gameState.businessUpgrades.yellow,
            businessUpgradePurple:  gameState.businessUpgrades.purple,
            businessUpgradeRed:     gameState.businessUpgrades.red,
            vehicleTaxi:          gameState.vehicles.taxi,
            vehicleForklift:      gameState.vehicles.forklift,
            vehicleArmoredTruck:  gameState.vehicles.armored_truck,
            vehicleDeliveryTruck: gameState.vehicles.delivery_truck,
            vehicleBus:           gameState.vehicles.bus,
            // Only write boost fields when this sync actually changed them (command or login reward),
            // to avoid overwriting a concurrent sync's boost grant with our pre-lock snapshot.
            ...(gameState.coinBoostPercent !== gameStateBefore.coinBoostPercent || gameState.coinBoostExpiresAt !== gameStateBefore.coinBoostExpiresAt
              ? { coinBoostPercent: gameState.coinBoostPercent ?? 0, coinBoostExpiresAt: BigInt(Math.round(gameState.coinBoostExpiresAt ?? 0)) }
              : {}),
            ...(gameState.xpBoostPercent !== gameStateBefore.xpBoostPercent || gameState.xpBoostExpiresAt !== gameStateBefore.xpBoostExpiresAt
              ? { xpBoostPercent: gameState.xpBoostPercent ?? 0, xpBoostExpiresAt: BigInt(Math.round(gameState.xpBoostExpiresAt ?? 0)) }
              : {}),
            dailyTasksProgress:     gameState.dailyTasks.progress,
            dailyTasksClaimed:      gameState.dailyTasks.claimed,
            dailyTasksDoubleReward: gameState.dailyTasks.doubleRewardActive,
            floorStars:             gameState.floorStars,
            tutorialProgress:       gameState.tutorialProgress ?? {},
            tutorialTasks:          gameState.tutorialTasks ?? { currentIndex: 0, snapshot: {}, claimedFinal: false },
            businessmanTask:              gameState.businessmanTask ?? Prisma.JsonNull,
            businessmanTaskCooldownUntil: BigInt(gameState.businessmanTaskCooldownUntil ?? 0),
          },
        });

        const activeFloorIds = gameState.underConstruction.map((uc) => uc.floorId);
        await tx.floorConstruction.deleteMany({
          where: { playerId, floorId: { notIn: activeFloorIds } },
        });
        for (const uc of gameState.underConstruction) {
          await tx.floorConstruction.upsert({
            where: { playerId_floorId: { playerId, floorId: uc.floorId } },
            create: {
              playerId,
              floorId: uc.floorId,
              startedAt: BigInt(uc.startedAt),
              durationMs: uc.durationMs,
              requiredTools: uc.requiredTools,
              selectedFloorType: uc.selectedFloorType ?? null,
            },
            update: {
              startedAt: BigInt(uc.startedAt),
              durationMs: uc.durationMs,
              requiredTools: uc.requiredTools,
              selectedFloorType: uc.selectedFloorType ?? null,
            },
          });
        }

        const activeFloorTypeIds = Object.keys(gameState.openedFloorTypes ?? {}).map(Number);
        await tx.playerFloorType.deleteMany({
          where: { playerId, floorId: { notIn: activeFloorTypeIds } },
        });
        for (const [floorIdStr, floorType] of Object.entries(gameState.openedFloorTypes ?? {})) {
          const floorId = Number(floorIdStr);
          await tx.playerFloorType.upsert({
            where: { playerId_floorId: { playerId, floorId } },
            create: { playerId, floorId, floorType },
            update: { floorType },
          });
        }

        for (const floor of gameState.floors) {
          const dbFloor = player.floors.find((f) => f.floorId === floor.id);
          if (!dbFloor) continue;

          for (let i = 0; i < floor.productions.length; i++) {
            const prod = floor.productions[i];
            await tx.production.update({
              where: {
                floorDbId_slotIdx: { floorDbId: dbFloor.id, slotIdx: i },
              },
              data: {
                typeId: prod.typeId,
                stage: prod.stage,
                stageStartedAt: BigInt(prod.stageStartedAt),
              },
            });
          }
        }

        // Create new floors that don't exist in DB yet (e.g. opened via open_floor command)
        for (const floor of gameState.floors) {
          const dbFloor = player.floors.find((f: any) => f.floorId === floor.id);
          if (dbFloor) continue; // already exists, handled above
          await tx.floor.create({
            data: {
              playerId,
              floorId: floor.id,
              productions: {
                create: floor.productions.map((prod, slotIdx) => ({
                  slotIdx,
                  typeId: prod.typeId,
                  stage: prod.stage,
                  stageStartedAt: BigInt(prod.stageStartedAt),
                })),
              },
            },
          });
        }

        for (const w of gameState.workers) {
          await tx.worker.upsert({
            where: { id: w.id },
            update: {
              assignedFloorId: w.assignedFloorId,
              assignedSlotIdx: w.assignedSlotIdx,
              level: w.level,
              isSpecialist: w.isSpecialist,
            },
            create: {
              id: w.id,
              playerId,
              name: w.name,
              female: w.female,
              floorType: w.floorType,
              dreamJob: w.dreamJob,
              level: w.level,
              isSpecialist: w.isSpecialist,
              hairColor: w.hairColor,
              assignedFloorId: w.assignedFloorId,
              assignedSlotIdx: w.assignedSlotIdx,
            },
          });
        }

        const currentWorkerIds = gameState.workers.map((w) => w.id);
        const dbWorkerIds = (player.workers as any[]).map((w) => w.id);
        const evictedIds = dbWorkerIds.filter((id: string) => !currentWorkerIds.includes(id));
        if (evictedIds.length > 0) {
          await tx.worker.deleteMany({ where: { id: { in: evictedIds } } });
        }

        if (acceptedCommands.length > 0) {
          for (const cmd of acceptedCommands) {
            const logEntry = await tx.commandLog.create({
              data: {
                id: cmd.id,
                playerId,
                type: cmd.type,
                floorId: 'floorId' in cmd ? cmd.floorId : null,
                slotIdx: 'slotIdx' in cmd ? cmd.slotIdx : null,
                typeId: cmd.type === 'buy' ? (cmd as any).typeId : null,
                workerId: 'workerId' in cmd ? (cmd as any).workerId : null,
                timestamp: BigInt(cmd.timestamp),
                serverTime: BigInt(serverNow),
              },
            });
            ackCursor = logEntry.cursor;
          }
        }

        // Prune strategy: only remove entries the client has confirmed receiving
        // (cursor <= client's lastAckCursor).  If the sync response was lost in
        // transit, lastAckCursor stays at its previous value, so the server keeps
        // the entries and existingIds deduplicates the retry correctly.
        // 24-hour safety valve prevents unbounded growth for inactive players.
        const COMMAND_LOG_SAFETY_VALVE_MS = 24 * 60 * 60 * 1000;
        await tx.commandLog.deleteMany({
          where: {
            playerId,
            OR: [
              { cursor: { lte: lastAckCursor } },
              { serverTime: { lt: BigInt(serverNow - COMMAND_LOG_SAFETY_VALVE_MS) } },
            ],
          },
        });
      });
      } catch (err) {
        this.logger.error(
          `[sync] transaction failed player=${playerId} accepted=${acceptedCommands.length} ` +
          `newCmds=${newCommands.length} loginReward=${shouldCheckLoginReward}: ${err}`,
          err instanceof Error ? err.stack : undefined,
        );
        throw err;
      }
    }

    const updatedPlayer = await this.prisma.player.findUnique({
      where: { id: playerId },
    });

    const progressRows = await this.prisma.playerCategoryProgress.findMany({
      where: { playerId },
      select: { categoryKey: true, progress: true, currentLevel: true, claimedLevels: true },
    });
    const categoryProgress: Record<string, CategoryProgressState> = {};
    for (const row of progressRows) {
      categoryProgress[row.categoryKey] = {
        progress: row.progress,
        currentLevel: row.currentLevel,
        claimedLevels: row.claimedLevels as number[],
      };
    }

    const pendingReferrals = await this.prisma.referral.findMany({
      where: {
        referrerId: playerId,
        OR: [
          { registeredClaimedAt: null },
          { level10ReachedAt: { not: null }, level10ClaimedAt: null },
          { level30ReachedAt: { not: null }, level30ClaimedAt: null },
        ],
      },
    });

    const pendingReferralClaims: SyncResult['pendingReferralClaims'] = [];
    for (const r of pendingReferrals) {
      if (!r.registeredClaimedAt) {
        pendingReferralClaims.push({
          id: r.id,
          referredName: r.referredName,
          milestone: 'registered',
          coins: REGISTERED_COINS,
        });
      }
      if (r.level10ReachedAt && !r.level10ClaimedAt) {
        pendingReferralClaims.push({
          id: r.id,
          referredName: r.referredName,
          milestone: 'level10',
          gems: LEVEL10_GEMS,
        });
      }
      if (r.level30ReachedAt && !r.level30ClaimedAt) {
        pendingReferralClaims.push({
          id: r.id,
          referredName: r.referredName,
          milestone: 'level30',
          gems: LEVEL30_GEMS,
        });
      }
    }

    const unsyncedBonuses = await this.prisma.referralPurchaseNotification.findMany({
      where: { referrerId: playerId, syncedAt: null },
    });

    if (unsyncedBonuses.length > 0) {
      await this.prisma.referralPurchaseNotification.updateMany({
        where: { id: { in: unsyncedBonuses.map((n) => n.id) } },
        data: { syncedAt: new Date() },
      });
    }

    const referralPurchaseBonuses = unsyncedBonuses.map((n) => ({
      referredName: n.referredName,
      bonus: n.bonus,
      purchaseAmount: n.purchaseAmount,
    }));

    const finalCoinBonus = gameState.coinBonusPercent + coinBonusDelta;
    const finalXpBonus   = gameState.xpBonusPercent   + xpBonusDelta;

    const weeklyTokenRow = await this.prisma.playerWeeklyTokens.findUnique({
      where: { playerId_weekStart: { playerId, weekStart: currentWeekStart() } },
      select: { count: true },
    });
    const weeklyTokenCount = weeklyTokenRow?.count ?? 0;

    let cityTasks: SyncResult['cityTasks'];
    if (player.cityMembership) {
      const bonus = await this.cityService.getCityBonusForPlayer(playerId);
      if (bonus) {
        const tasks = await this.cityTaskService.getOrCreateDailyTasks(bonus.cityId, bonus.level);
        const city = await this.prisma.city.findUnique({ where: { id: bonus.cityId }, select: { styleStars: true } });
        const myActive = tasks.find(
          (t) =>
            t.participants.some((p) => p.playerId === playerId) &&
            (t.status === 'IN_PROGRESS' || t.status === 'COMPLETED'),
        );
        const weeklyResult = await this.cityTaskService.getWeeklyResult(bonus.cityId);
        cityTasks = { tasks, myActiveTaskId: myActive?.id ?? null, cityStyleStars: city?.styleStars ?? 0, isWeekend: isWeekendUTC(), weeklyResult: weeklyResult ?? null };
      }
    }

    // Ack all failed commands (except shop_purchase which is backed by real payment).
    // processCommand evaluates state at command.timestamp, which never changes —
    // so a command that fails now will fail on every future sync too.
    if (failedCommandIds.length > 0) {
      this.logger.log(`[sync] acking ${failedCommandIds.length} failed cmds: ${failedCommandIds.join(', ')}`);
    }
    this.logger.log(
      `[sync] result: accepted=${acceptedCommands.length} existingAcked=${existingIds.size} ` +
      `failedAcked=${failedCommandIds.length} totalAcked=${acceptedCommands.length + existingIds.size + failedCommandIds.length}`,
    );

    this.notificationsService
      .resetNotificationStateForCommands(playerId, acceptedCommands)
      .catch((err) => this.logger.error('[notifications] reset notification state failed', err));

    return {
      state: gameState,
      stateVersion: updatedPlayer?.stateVersion ?? player.stateVersion,
      ackCursor,
      serverTime: serverNow,
      playerLevel: updatedPlayer?.playerLevel ?? xpResult.playerLevel,
      playerXp: updatedPlayer?.playerXp ?? xpResult.playerXp,
      newAchievements: allNewGrants,
      coinBonusPercent: finalCoinBonus,
      xpBonusPercent: finalXpBonus,
      cityMarketingBonus,
      cityPrBonus,
      cityBuildingBonuses,
      categoryProgress,
      dailyLoginReward,
      pendingReferralClaims,
      referralPurchaseBonuses,
      // Include previously-logged (already-accepted) command IDs so the client can
      // prune "ghost" commands that were accepted in an earlier intermediate batch but
      // never removed from the queue due to the interim-batch acceptedCommandIds bug.
      acceptedCommandIds: [...acceptedCommands.map((c) => c.id), ...existingIds, ...failedCommandIds],
      // Return failed command IDs separately so the client can detect silent failures
      // (e.g. deliver_all rejected for insufficient gems) and show user feedback.
      failedCommandIds,
      cityTasks,
      weeklyTokenCount,
    };
  }

  private dbToGameState(player: any): GameState {
    const floors: Floor[] = player.floors.map((f: any) => ({
      id: f.floorId,
      productions: f.productions.map(
        (p: any): Production => ({
          typeId: p.typeId,
          stage: p.stage as any,
          stageStartedAt: Number(p.stageStartedAt),
        }),
      ),
    }));

    const workers: Worker[] = (player.workers || []).map((w: any): Worker => ({
      id: w.id,
      name: w.name,
      female: w.female,
      floorType: w.floorType,
      dreamJob: w.dreamJob,
      level: w.level,
      hairColor: w.hairColor,
      assignedFloorId: w.assignedFloorId ?? null,
      assignedSlotIdx: w.assignedSlotIdx ?? null,
      isSpecialist: w.isSpecialist ?? false,
    }));

    const s = player.state;

    return {
      balance: player.balance,
      gems: s?.gems ?? 20,
      floors,
      commandQueue: [],
      workers,
      hotelCapacity: s?.hotelCapacity ?? gameConfig.hotelCapacity,
      lobbyVisitors: (s?.lobbyVisitors as any[]) ?? [],
      lobbyCapacity: s?.lobbyCapacity ?? gameConfig.lobbyConfig.defaultLobbyCapacity,
      elevatorLevel: s?.elevatorLevel ?? 1,
      elevatorFloor: s?.elevatorFloor ?? 0,
      warehouseLevel: s?.warehouseLevel ?? 0,
      dailyTips: s?.dailyTips ?? 0,
      dailyGemsCollected: s?.dailyGemsCollected ?? 0,
      dailyTipsStage1Claimed: s?.dailyTipsRewardClaimed ?? false,
      dailyTipsStage2Claimed: s?.dailyTipsStage2Claimed ?? false,
      lastDailyReset: Number(s?.lastDailyReset ?? 0),
      nextVisitorAt: Number(s?.nextVisitorAt ?? 0),
      tools: {
        briks: s?.briks ?? 1,
        glass: s?.glass ?? 1,
        nails: s?.nails ?? 1,
        screw: s?.screw ?? 1,
        wood: s?.wood ?? 1,
        cement: s?.cement ?? 1,
      },
      underConstruction: (player.floorConstructions ?? []).map((fc: any) => ({
        floorId: fc.floorId,
        startedAt: Number(fc.startedAt),
        durationMs: fc.durationMs,
        requiredTools: fc.requiredTools as { tool: string; count: number }[],
        selectedFloorType: fc.selectedFloorType ?? null,
      })),
      openedFloorTypes: Object.fromEntries(
        (player.floorTypes ?? []).map((ft: any) => [String(ft.floorId), ft.floorType]),
      ),
      stats: {
        totalBought:           player.totalBought,
        totalListed:           player.totalListed,
        totalCollected:        player.totalCollected        ?? 0,
        totalPassengersLifted: player.totalPassengersLifted ?? 0,
        totalFloorsOpened:     (player as any).totalFloorsOpened ?? 0,
        totalTokensClaimed:    player.totalTokensClaimed    ?? 0,
      },
      coinBonusPercent: s?.coinBonusPercent ?? 0,
      xpBonusPercent:   s?.xpBonusPercent   ?? 0,
      coinBoostPercent:   s?.coinBoostPercent   ?? 0,
      xpBoostPercent:     s?.xpBoostPercent     ?? 0,
      coinBoostExpiresAt: Number(s?.coinBoostExpiresAt ?? 0),
      xpBoostExpiresAt:   Number(s?.xpBoostExpiresAt   ?? 0),
      dailyFillLobbyUses: s?.dailyFillLobbyUses ?? 0,
      tokens: {
        green:  s?.tokenGreen  ?? 0,
        blue:   s?.tokenBlue   ?? 0,
        yellow: s?.tokenYellow ?? 0,
        purple: s?.tokenPurple ?? 0,
        red:    s?.tokenRed    ?? 0,
      },
      businessUpgrades: {
        green:  s?.businessUpgradeGreen  ?? 0,
        blue:   s?.businessUpgradeBlue   ?? 0,
        yellow: s?.businessUpgradeYellow ?? 0,
        purple: s?.businessUpgradePurple ?? 0,
        red:    s?.businessUpgradeRed    ?? 0,
      },
      dailyTasks: {
        progress: {
          ...defaultDailyProgress,
          ...(s?.dailyTasksProgress as object ?? {}),
        } as GameState['dailyTasks']['progress'],
        claimed: (s?.dailyTasksClaimed as string[]) ?? [],
        doubleRewardActive: s?.dailyTasksDoubleReward ?? false,
      },
      floorStars: (s?.floorStars as Record<string, number>) ?? {},
      tutorialProgress: {
        coinsCollected: 0, visitorsLifted: 0, workersHired: 0, floorsBuilt: 0,
        dailyTasksClaimed: 0, elevatorUpgraded: 0, lobbyUpgraded: 0,
        floorUpgraded: 0, inviteSent: 0, businessUpgraded: 0,
        ...(s?.tutorialProgress as Record<string, number> ?? {}),
      },
      tutorialTasks: {
        currentIndex: (s?.tutorialTasks as any)?.currentIndex ?? 0,
        snapshot: (s?.tutorialTasks as any)?.snapshot ?? {},
        claimedFinal: (s?.tutorialTasks as any)?.claimedFinal ?? false,
      },
      vehicles: {
        taxi:           s?.vehicleTaxi          ?? 0,
        forklift:       s?.vehicleForklift      ?? 0,
        armored_truck:  s?.vehicleArmoredTruck  ?? 0,
        delivery_truck: s?.vehicleDeliveryTruck ?? 0,
        bus:            s?.vehicleBus           ?? 0,
      },
      businessmanTask: (s?.businessmanTask ?? null) as import('@shared/types').BusinessmanTask | null,
      businessmanTaskCooldownUntil: Number(s?.businessmanTaskCooldownUntil ?? 0),
    };
  }
}
