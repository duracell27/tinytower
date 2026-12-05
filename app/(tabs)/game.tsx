import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Image, ImageBackground, ScrollView, LayoutChangeEvent, useColorScheme, LayoutAnimation, Platform, UIManager, Modal } from 'react-native';
import { seasonColors } from '../../src/config/seasonTheme';
import LocaleText from '../../src/components/LocaleText';

if (Platform.OS === 'android') {
  UIManager.setLayoutAnimationEnabledExperimental?.(true);
}
import { useNavigation, router } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { formatNum } from '../../src/utils/format';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing as ReanimatedEasing,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import TopBar from '../../src/components/TopBar';
import FloorCard from '../../src/components/FloorCard';
import BuyFloorBanner from '../../src/components/BuyFloorBanner';
import BuyFloorConfirmModal from '../../src/components/BuyFloorConfirmModal';
import UnderConstructionBanner from '../../src/components/UnderConstructionBanner';
import BusinessTypePickerSheet from '../../src/components/BusinessTypePickerSheet';
import { HotelFloor, LobbyFloor } from '../../src/components/TechnicalFloor';
import HotelPanel from '../../src/components/HotelPanel';
import LobbyPanel from '../../src/components/LobbyPanel';
import { useGameStore, useBalance } from '../../src/stores/gameStore';
import { TUTORIAL_TASKS } from '../../shared/config/tutorialTasksConfig';
import { useAuthStore } from '../../src/stores/authStore';
import { useMailStore } from '../../src/stores/mailStore';
import { useFriendStore } from '../../src/stores/friendStore';
import { useOnboardingStore } from '../../src/stores/onboardingStore';
import { gameConfig } from '../../shared/config/gameConfig';
import { getExhaustedFloorTypes } from '../../shared/engine/floorTypeUtils';
import { syncService } from '../../src/services/sync';
import { xpForLevel } from '../../shared/engine/xp';
import { calcRevenuePerMin } from '../../shared/engine/ratingUtils';
import type { UnderConstructionState } from '../../shared/types';
import QuickActionFAB from '../../src/components/QuickActionFAB';
import QuickActionBar from '../../src/components/QuickActionBar';
import QaAnimatedFloor from '../../src/components/QaAnimatedFloor';
import DailyTasksFAB from '../../src/components/DailyTasksFAB';
import NotificationFAB from '../../src/components/NotificationFAB';
import TutorialTaskFAB from '../../src/components/TutorialTaskFAB';
import CityTaskFAB from '../../src/components/CityTaskFAB';
import BusinessmanTaskFAB from '../../src/components/BusinessmanTaskFAB';
import TutorialTaskSheet from '../../src/components/TutorialTaskSheet';
import { DAILY_TASKS, getTaskProgress } from '../../shared/config/dailyTasksConfig';
import {
  getAvailableMode,
  getFloorsForMode,
  getFloorActionInfo,
  nearestProductionCompletionAt,
  type QuickActionMode,
} from '../../src/utils/quickAction';
import { getProductionStatus } from '../../shared/engine/productionStatus';
import { FLOOR_STAR_MULTIPLIERS } from '../../shared/config/floorUpgradeConfig';
import { computeVehicleBonuses } from '../../shared/engine/vehicleUtils';
import { hasAnyBetterCandidate } from '../../src/utils/workerCandidate';
import { getWorkerForSlot } from '../../shared/engine/workerUtils';
import { useCityStore } from '../../src/stores/cityStore';
import { useCityTaskStore } from '../../src/stores/cityTaskStore';
import { useCityNotifStore } from '../../src/stores/cityNotifStore';
import CityNotifFAB from '../../src/components/CityNotifFAB';
import CityChatFAB from '../../src/components/CityChatFAB';
import { useCityChatStore } from '../../src/stores/cityChatStore';
import { useForumStore } from '../../src/stores/forumStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type FloorItem =
  | { type: 'production'; id: number }
  | { type: 'hotel' }
  | { type: 'lobby' }
  | { type: 'buyFloor' }
  | { type: 'underConstruction'; floorId: number; uc: UnderConstructionState }
  | { type: 'collapseDivider'; hiddenCount: number }
  | { type: 'bottomAnchor' };

function keyExtractor(item: FloorItem): string {
  if (item.type === 'production') return `prod-${item.id}`;
  if (item.type === 'underConstruction') return `uc-${item.floorId}`;
  return item.type; // 'hotel' | 'lobby' | 'buyFloor' | 'collapseDivider' | 'bottomAnchor' — all unique
}

const BG_LIGHT       = require('../../assets/img/backgroung/fallWhite.png');
const BG_DARK        = require('../../assets/img/backgroung/fallBlack.png');
const MAIL_FAB_ICON  = require('../../assets/img/mail.png');
const FRIEND_FAB_ICON = require('../../assets/img/users.png');
const NEWS_FAB_ICON = require('../../assets/img/forum/forumCatNews.png');

// Fades in (and slides up slightly) when mounted or when `cellId` changes —
// covers the moment FlashList renders a new cell into the draw-distance window.
function FadeInCell({ cellId, children }: { cellId: string | number; children: React.ReactNode }) {
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: 180, easing: ReanimatedEasing.out(ReanimatedEasing.quad) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cellId]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

export default function GameScreen() {
  const scheme = useColorScheme();
  const bgSource = scheme === 'dark' ? BG_DARK : BG_LIGHT;
  const { bottom: bottomInset } = useSafeAreaInsets();
  // 68px = bar height (56) + paddingTop (4) + paddingBottom (8); add 8px breathing room
  const androidTabBarH = Platform.OS === 'android' ? 76 + bottomInset : 0;
  const { t } = useTranslation('tabs');
  const { t: tContent } = useTranslation('gameContent');
  const balance = useBalance();
  // Plain interval — intentionally NOT using useGameClock(10_000) which would
  // subscribe GameScreen to ClockContext and cause a full re-render every second.
  const [revenueNow, setRevenueNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setRevenueNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  const playerLevel = useGameStore((s) => s.playerLevel);
  const playerXp = useGameStore((s) => s.playerXp);
  const unclaimedDailyTasksCount = useGameStore((s) =>
    DAILY_TASKS.filter((task) => {
      const progress = getTaskProgress(s, task);
      return progress >= task.threshold && !s.dailyTasks.claimed.includes(task.key);
    }).length,
  );
  const gems = useGameStore((s) => s.gems);
  const storeCollect = useGameStore((s) => s.collect);
  const storeList = useGameStore((s) => s.list);
  const storeBuy = useGameStore((s) => s.buy);
  const storeSpeedUpDelivery = useGameStore((s) => s.speedUpDelivery);
  const collectAll = useGameStore((s) => s.collectAll);
  const listAll = useGameStore((s) => s.listAll);
  const buyAll = useGameStore((s) => s.buyAll);
  const speedupAll = useGameStore((s) => s.speedupAll);
  const lastSyncAt = useGameStore((s) => s.lastSyncAt);
  const isHydrated = useGameStore((s) => s.isHydrated);
  const pendingOpenHotel = useGameStore((s) => s.pendingOpenHotel);
  const clearPendingOpenHotel = useGameStore((s) => s.clearPendingOpenHotel);
  const showInsufficientResources = useGameStore((s) => s.showInsufficientResources);
  const hotelCapacity = useGameStore((s) => s.hotelCapacity);
  const hotelOccupied = useGameStore((s) => s.workers.filter(w => w.assignedFloorId === null).length);
  const hotelTotal = hotelCapacity;
  const lobbyVisitors = useGameStore((s) => s.lobbyVisitors);
  const nextVisitorAt = useGameStore((s) => s.nextVisitorAt);
  const lobbyCapacity = useGameStore((s) => s.lobbyCapacity);
  const vehicles = useGameStore((s) => s.vehicles);
  const vehicleSpeedBonuses = React.useMemo(() => {
    const vb = computeVehicleBonuses(vehicles);
    return { salesSpeedPercent: vb.salesSpeedPercent, deliverySpeedPercent: vb.deliverySpeedPercent, extraLobbyCapacity: vb.extraLobbyCapacity, baseCoinBoostPercent: vb.baseCoinBoostPercent };
  }, [vehicles]);
  const effectiveLobbyCapacity = lobbyCapacity + vehicleSpeedBonuses.extraLobbyCapacity;
  const player = useAuthStore((s) => s.player);
  const playerName = player?.playerName ?? t('profile.guestFallbackName');
  const isTemporary = player?.isTemporary ?? false;
  const pendingRegistration = useAuthStore((s) => s.pendingRegistration);

  const isOnboarding = useOnboardingStore((s) => s.isActive);
  const onboardingStep = useOnboardingStore((s) => s.step);
  const onboardingTargetRect = useOnboardingStore((s) => s.targetRect);

  const unreadMailCount = useMailStore((s) => s.unreadCount);
  const fetchUnreadMailCount = useMailStore((s) => s.fetchUnreadCount);
  const incomingFriendCount = useFriendStore((s) => s.incomingRequests.length);
  const fetchIncoming = useFriendStore((s) => s.fetchIncoming);
  const cityId = useCityStore((s) => s.city?.id);
  const fetchPending = useCityNotifStore((s) => s.fetchPending);
  const cityNotifPending = useCityNotifStore((s) => s.pending);
  const cityNotifDismissed = useCityNotifStore((s) => s.dismissed);
  const reopenCityNotif = useCityNotifStore((s) => s.reopen);
  const cityChatHasMention  = useCityChatStore((s) => s.hasPendingMention);
  const checkCityChatMention = useCityChatStore((s) => s.checkMention);
  const newsUnreadCount = useForumStore((s) => s.unreadCounts.NEWS);
  const fetchForumUnread = useForumStore((s) => s.fetchUnreadCounts);
  const tutorialComplete = useGameStore((s) =>
    s.tutorialTasks.currentIndex >= TUTORIAL_TASKS.length && s.tutorialTasks.claimedFinal
  );
  const businessmanTask = useGameStore((s) => s.businessmanTask);
  const hasBusinessmanTask = businessmanTask?.status === 'active';
  const { myActiveTaskId } = useCityTaskStore();
  const [tutorialSheetOpen, setTutorialSheetOpen] = useState(false);

  const underConstruction = useGameStore((s) => s.underConstruction);
  const buyFloor = useGameStore((s) => s.buyFloor);
  const selectFloorType = useGameStore((s) => s.selectFloorType);
  const openFloor = useGameStore((s) => s.openFloor);
  const [pickerOpenFor, setPickerOpenFor] = useState<number | null>(null);
  const [buyFloorConfirm, setBuyFloorConfirm] = useState(false);

  const floors = useGameStore((s) => s.floors);

  // Ensure tutorial floors show READY_TO_COLLECT regardless of server state or
  // stale bundle cache. Re-runs whenever floors or step change so a sync that
  // sends IDLE can't quietly revert the tutorial state before the user collects.
  useEffect(() => {
    if (onboardingStep === 'collect_slot_1') {
      const floor2 = floors.find((f) => f.id === 2);
      if (floor2?.productions[0]?.stage !== 'SELLING') {
        useGameStore.getState().initOnboardingProductions();
      }
    } else if (onboardingStep === 'collect_slot_2') {
      const floor3 = floors.find((f) => f.id === 3);
      if (floor3?.productions[0]?.stage !== 'SELLING') {
        useGameStore.getState().initOnboardingProductions();
      }
    }
  }, [floors, onboardingStep]);

  const workers = useGameStore((s) => s.workers);
  const openedFloorTypes  = useGameStore((s) => s.openedFloorTypes);
  const coinBonusPercent    = useGameStore((s) => s.coinBonusPercent);
  const cityRevenueBonus    = useGameStore((s) => s.cityRevenueBonus);
  const businessUpgrades    = useGameStore((s) => s.businessUpgrades);
  const floorStars          = useGameStore((s) => s.floorStars);
  const coinBoostPercent    = useGameStore((s) => s.coinBoostPercent);
  const xpBoostPercent      = useGameStore((s) => s.xpBoostPercent);
  const coinBoostExpiresAt  = useGameStore((s) => s.coinBoostExpiresAt);
  const xpBoostExpiresAt    = useGameStore((s) => s.xpBoostExpiresAt);
  // boostNow fires only when a boost expires — avoids 1-second GameScreen re-renders
  const [boostNow, setBoostNow] = useState(() => Date.now());
  useEffect(() => {
    const expiresAt = Math.max(coinBoostExpiresAt ?? 0, xpBoostExpiresAt ?? 0);
    if (expiresAt <= 0) return;
    const delay = Math.max(0, expiresAt - Date.now());
    if (delay <= 0) { setBoostNow(Date.now()); return; }
    const id = setTimeout(() => setBoostNow(Date.now()), delay + 200);
    return () => clearTimeout(id);
  }, [coinBoostExpiresAt, xpBoostExpiresAt]);
  const activeCoinBoost = boostNow < coinBoostExpiresAt ? coinBoostPercent : 0;
  const activeXpBoost   = boostNow < xpBoostExpiresAt   ? xpBoostPercent   : 0;

  // Fires once when the nearest active DELIVERING/SELLING timer completes — triggers
  // availableMode/filteredFloors recompute without subscribing to the 1-second clock.
  const [qaRefreshAt, setQaRefreshAt] = useState(0);
  useEffect(() => {
    const nearest = nearestProductionCompletionAt(floors, floorStars ?? {}, vehicleSpeedBonuses);
    if (!isFinite(nearest)) return;
    const delay = Math.max(0, nearest - Date.now());
    if (delay <= 0) { setQaRefreshAt(Date.now()); return; }
    const id = setTimeout(() => setQaRefreshAt(Date.now()), delay + 100);
    return () => clearTimeout(id);
  }, [floors, floorStars, vehicleSpeedBonuses]);

  const revenuePerMin = React.useMemo(
    () => calcRevenuePerMin(floors, workers, openedFloorTypes ?? {}, gameConfig, revenueNow, businessUpgrades, coinBonusPercent, floorStars, coinBoostPercent, coinBoostExpiresAt, vehicleSpeedBonuses.baseCoinBoostPercent),
    [floors, workers, openedFloorTypes, revenueNow, businessUpgrades, coinBonusPercent, floorStars, coinBoostPercent, coinBoostExpiresAt, vehicleSpeedBonuses],
  );

  const hasBetterWorker = React.useMemo(
    () => hasAnyBetterCandidate(workers, floors, openedFloorTypes ?? {}),
    [workers, floors, openedFloorTypes],
  );

  const builtFloorCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    const oft = openedFloorTypes ?? {};
    for (const f of floors) {
      const ft = gameConfig.floors.find((cf) => cf.id === f.id)?.floorType ?? oft[String(f.id)];
      if (ft) counts[ft] = (counts[ft] ?? 0) + 1;
    }
    return counts;
  }, [floors, openedFloorTypes]);

  const hotelWorkerCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const w of workers) {
      if (w.assignedFloorId === null) {
        counts[w.floorType] = (counts[w.floorType] ?? 0) + 1;
      }
    }
    return counts;
  }, [workers]);

  const exhaustedByFloor = React.useMemo(() => {
    const map = new Map<number, Set<string>>();
    for (const uc of underConstruction) {
      map.set(
        uc.floorId,
        getExhaustedFloorTypes(
          uc.floorId,
          floors,
          openedFloorTypes ?? {},
          underConstruction,
          gameConfig,
        ),
      );
    }
    return map;
  }, [underConstruction, floors, openedFloorTypes]);

  const { nextFloorId, nextFloorUnlock } = React.useMemo(() => {
    const highestFloorId = Math.max(
      ...floors.map((f) => f.id),
      ...gameConfig.floors.map((f) => f.id),
      ...underConstruction.map((uc) => uc.floorId),
    );
    const nfId = highestFloorId + 1;
    return {
      nextFloorId: nfId,
      nextFloorUnlock: gameConfig.floorUnlocks.find((f) => f.floorId === nfId) ?? null,
    };
  }, [floors, underConstruction]);

  const [towerCollapsed, setTowerCollapsed] = useState(true);

  const floorList: FloorItem[] = React.useMemo(() => {
    const items: FloorItem[] = [];
    const showBuyFloor = nextFloorUnlock && (isHydrated || lastSyncAt > 0) &&
      (!isOnboarding || onboardingStep === 'buy_floor');
    if (showBuyFloor) {
      items.push({ type: 'buyFloor' });
    }

    const ucById = new Map(underConstruction.map((uc) => [uc.floorId, uc]));
    const allIds = new Set([
      ...floors.map((f) => f.id),
      ...underConstruction.map((uc) => uc.floorId),
    ]);
    const sortedIds = [...allIds].sort((a, b) => b - a);

    // Only count open-business (production) floors for the collapse threshold
    const productionIds = floors.map((f) => f.id).sort((a, b) => b - a);
    const canCollapse = productionIds.length >= 10;

    if (canCollapse) {
      const topId = productionIds[0]; // highest open-business floor
      const aboveTopIds = sortedIds.filter((id) => id > topId);
      const belowIds = sortedIds.filter((id) => id < topId);

      if (towerCollapsed) {
        // Collapsed: UC floors above topId → topId → divider
        for (const id of aboveTopIds) {
          const uc = ucById.get(id);
          if (uc) {
            items.push({ type: 'underConstruction', floorId: id, uc });
          } else {
            items.push({ type: 'production', id });
          }
        }
        items.push({ type: 'production', id: topId });
        items.push({ type: 'collapseDivider', hiddenCount: productionIds.length });
      } else {
        // Expanded: UC floors above topId → divider → topId → all remaining floors
        for (const id of aboveTopIds) {
          const uc = ucById.get(id);
          if (uc) {
            items.push({ type: 'underConstruction', floorId: id, uc });
          } else {
            items.push({ type: 'production', id });
          }
        }
        items.push({ type: 'collapseDivider', hiddenCount: 0 });
        items.push({ type: 'production', id: topId });
        for (const id of belowIds) {
          const uc = ucById.get(id);
          if (uc) {
            items.push({ type: 'underConstruction', floorId: id, uc });
          } else {
            items.push({ type: 'production', id });
          }
        }
      }
    } else {
      for (const id of sortedIds) {
        const uc = ucById.get(id);
        if (uc) {
          items.push({ type: 'underConstruction', floorId: id, uc });
        } else {
          items.push({ type: 'production', id });
        }
      }
    }

    items.push({ type: 'hotel' });
    items.push({ type: 'lobby' });
    items.push({ type: 'bottomAnchor' });
    return items;
  }, [underConstruction, floors, nextFloorUnlock, isHydrated, lastSyncAt, towerCollapsed, isOnboarding, onboardingStep]);

  const [hotelOpen, setHotelOpen] = useState(false);
  const [lobbyOpen, setLobbyOpen] = useState(false);
  const listRef = useRef<FlashListRef<FloorItem>>(null);
  const qaListRef = useRef<FlashListRef<FloorItem>>(null);
  const lobbyCardRef = useRef<View>(null);
  const buyFloorRef = useRef<View>(null);
  const nextFloorIdRef = useRef(nextFloorId);
  nextFloorIdRef.current = nextFloorId;
  const collapsedScrollRef = useRef<ScrollView>(null);
  const hotelCardYRef = useRef(0);
  const lastTabPressRef = useRef(0);
  const quickActionModeRef = useRef<QuickActionMode | null>(null);
  const viewHeightRef = useRef(0);
  const hasRevealedRef = useRef(false);
  const floorListRef = useRef(floorList);
  floorListRef.current = floorList;
  const towerOpacity = useSharedValue(0);
  const towerStyle = useAnimatedStyle(() => ({ opacity: towerOpacity.value }));
  const qaOverlayOpacity = useSharedValue(0);
  const qaOverlayStyle = useAnimatedStyle(() => ({ opacity: qaOverlayOpacity.value }));

  const scrollToBottom = useCallback(() => {
    listRef.current?.scrollToIndex({
      index: floorListRef.current.length - 1, // bottomAnchor
      animated: false,
      viewPosition: 1, // anchor's bottom edge = viewport bottom
    });
  }, []);


  // When advancing to collect_slot_2, scroll back to offset 0 so floor3 is visible.
  // Only depends on step (not floorList) — avoids oscillation from data updates.
  useEffect(() => {
    if (onboardingStep !== 'collect_slot_2') return;
    const handle = requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    });
    return () => cancelAnimationFrame(handle);
  }, [onboardingStep]);

  // For elevator/delivery steps: scroll to lobby so it's always reachable.
  useEffect(() => {
    const elevatorSteps = ['open_elevator_1', 'deliver_visitor'];
    if (!elevatorSteps.includes(onboardingStep ?? '')) return;
    // Scroll on next frame — lobby card may not be rendered yet but FlashList can still position
    const scrollFrame = requestAnimationFrame(() => {
      const idx = floorListRef.current.findIndex((i) => i.type === 'lobby');
      if (idx >= 0) {
        listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.5 });
      }
    });
    // Spotlight measurement only for steps where user needs to find and tap the lobby card
    const needsSpotlight = onboardingStep === 'open_elevator_1';
    const measureTimer = setTimeout(() => {
      const idx = floorListRef.current.findIndex((i) => i.type === 'lobby');
      if (idx >= 0) {
        listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.5 });
      }
      if (!needsSpotlight) return;
      requestAnimationFrame(() => {
        lobbyCardRef.current?.measureInWindow((x, y, width, height) => {
          if (width > 0 && height > 0) {
            useOnboardingStore.getState().setTargetRect({ x, y, width, height });
          }
        });
      });
    }, 300);
    return () => {
      cancelAnimationFrame(scrollFrame);
      clearTimeout(measureTimer);
    };
  }, [onboardingStep]);

  // On delivery steps: spotlight lobby card when lobby is closed (so user knows to reopen it).
  useEffect(() => {
    const deliverySteps = ['deliver_visitor'];
    if (!deliverySteps.includes(onboardingStep ?? '')) return;
    if (lobbyOpen) {
      // Lobby is open — clear spotlight (overlay not visible inside Modal anyway)
      useOnboardingStore.getState().setTargetRect(null);
      return;
    }
    // Lobby closed — measure and spotlight the lobby card
    const timer = setTimeout(() => {
      const idx = floorListRef.current.findIndex((i) => i.type === 'lobby');
      if (idx >= 0) {
        listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.5 });
      }
      requestAnimationFrame(() => {
        lobbyCardRef.current?.measureInWindow((x, y, width, height) => {
          if (width > 0 && height > 0) {
            useOnboardingStore.getState().setTargetRect({ x, y, width, height });
          }
        });
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [lobbyOpen, onboardingStep]);

  // When assign_worker step starts, close the lobby and scroll to top so production floors are visible.
  useEffect(() => {
    if (onboardingStep !== 'assign_worker') return;
    setLobbyOpen(false);
    const scrollTimer = setTimeout(() => {
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    }, 150);
    // Auto-open the hotel so the user sees the worker slot spotlight.
    const hotelTimer = setTimeout(() => {
      setHotelOpen(true);
    }, 250);
    return () => { clearTimeout(scrollTimer); clearTimeout(hotelTimer); };
  }, [onboardingStep]);

  // Capture how many workers are already assigned at the moment assign_worker step starts.
  // Done during render (ref mutation is safe) so it's ready before the first effect run.
  const prevStepForWorkerRef = useRef('');
  const workerCountAtStepStartRef = useRef(0);
  if (prevStepForWorkerRef.current !== onboardingStep) {
    if (onboardingStep === 'assign_worker') {
      workerCountAtStepStartRef.current = useGameStore
        .getState()
        .workers.filter((w) => w.assignedFloorId !== null).length;
    }
    prevStepForWorkerRef.current = onboardingStep ?? '';
  }

  // Current assigned count — only subscribes while step is assign_worker.
  const assignedWorkerCountInStep = useGameStore((s) =>
    isOnboarding && onboardingStep === 'assign_worker'
      ? s.workers.filter((w) => w.assignedFloorId !== null).length
      : 0,
  );

  // True only when the user has assigned a NEW worker during this step (not pre-existing ones).
  const workerNewlyAssigned =
    isOnboarding &&
    onboardingStep === 'assign_worker' &&
    assignedWorkerCountInStep > workerCountAtStepStartRef.current;

  // Step 1: worker assigned → close hotel immediately.
  useEffect(() => {
    if (!workerNewlyAssigned) return;
    setHotelOpen(false);
  }, [workerNewlyAssigned]);

  // Step 2: hotel closed → wait 400ms then advance to buy_floor.
  useEffect(() => {
    if (hotelOpen) return;
    if (!workerNewlyAssigned) return;
    const id = setTimeout(() => {
      useOnboardingStore.getState().advance();
    }, 400);
    return () => clearTimeout(id);
  }, [hotelOpen, workerNewlyAssigned]);

  // RAF-based measurement helper (reusable).
  const startBuyFloorMeasurement = useCallback(() => {
    let cancelled = false;
    const attempt = () => {
      if (cancelled) return;
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
      requestAnimationFrame(() => {
        if (cancelled) return;
        const node = buyFloorRef.current;
        if (!node) { requestAnimationFrame(attempt); return; }
        node.measureInWindow((x, y, width, height) => {
          if (cancelled) return;
          if (width > 0 && height > 0 && y >= 0) {
            useOnboardingStore.getState().setTargetRect({ x, y, width, height });
          } else {
            requestAnimationFrame(attempt);
          }
        });
      });
    };
    requestAnimationFrame(attempt);
    return () => { cancelled = true; };
  }, []);

  // Step 3: when step is buy_floor, scroll to top and measure BuyFloorBanner.
  useEffect(() => {
    if (onboardingStep !== 'buy_floor') return;
    return startBuyFloorMeasurement();
  }, [onboardingStep, startBuyFloorMeasurement]);

  // When speed_up_construction / expand_floor_card / open_business steps start,
  // scroll to the under-construction banner so it's visible and measurable.
  useEffect(() => {
    const ucSteps = ['speed_up_construction', 'expand_floor_card', 'open_business'] as const;
    if (!ucSteps.includes(onboardingStep as typeof ucSteps[number])) return;
    const scrollTimer = setTimeout(() => {
      const idx = floorListRef.current.findIndex((i) => i.type === 'underConstruction');
      if (idx >= 0) {
        listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.5 });
      }
    }, 300);
    return () => clearTimeout(scrollTimer);
  }, [onboardingStep]);

  // When choose_floor_type is reached, ensure the picker is open for the under-construction floor.
  // This is a safety net for cases where setPickerOpenFor in onPress didn't produce a visible picker.
  useEffect(() => {
    if (onboardingStep !== 'choose_floor_type') return;
    setPickerOpenFor((cur) => {
      if (cur !== null) return cur;
      const uc = useGameStore.getState().underConstruction;
      return uc.length > 0 ? uc[uc.length - 1].floorId : null;
    });
  }, [onboardingStep]);

  // Ensure hotel guest (floor 1) is present for elevator onboarding steps so collectTip creates a worker.
  useEffect(() => {
    const state = useGameStore.getState();
    const firstVisitor = state.lobbyVisitors[0];
    if (onboardingStep === 'open_elevator_1' || onboardingStep === 'deliver_visitor') {
      if (firstVisitor?.targetFloor !== 1) state.spawnOnboardingVisitor('guest', 1);
    }
  }, [onboardingStep, lobbyVisitors.length]);

  const scrollToHotel = useCallback(() => {
    if (towerCollapsed && floors.length >= 10) {
      collapsedScrollRef.current?.scrollTo({ y: hotelCardYRef.current, animated: true });
    } else {
      const idx = floorListRef.current.findIndex((i) => i.type === 'hotel');
      if (idx >= 0) {
        listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0 });
      }
    }
  }, [towerCollapsed, floors.length]);


  const [quickActionMode, setQuickActionMode] = useState<QuickActionMode | null>(null);
  const [qaBarVisible, setQaBarVisible] = useState(false);
  const [leavingFloorId, setLeavingFloorId] = useState<number | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  quickActionModeRef.current = quickActionMode;
  const qaBarVisibleRef = useRef(false);
  qaBarVisibleRef.current = qaBarVisible;
  const qaFilteredFloorsLengthRef = useRef(0);
  // Tracks intentional ✕ exits so the defensive restore effect doesn't override them.
  const qaExitRequestedRef = useRef(false);

  const navigation = useNavigation();
  useEffect(() => {
    const unsubscribe = navigation.addListener('tabPress' as any, () => {
      const now = Date.now();
      if (now - lastTabPressRef.current < 400) {
        scrollToHotel();
      }
      lastTabPressRef.current = now;
    });
    return unsubscribe;
  }, [navigation, scrollToHotel]);

  // Highest-priority mode currently available — only computed when not already in a mode
  const availableMode = React.useMemo(
    () => (quickActionMode !== null || isOnboarding || isTemporary ? null : getAvailableMode(floors, workers, Date.now(), floorStars ?? {}, vehicleSpeedBonuses)),
    // qaRefreshAt: fires when the nearest production timer completes while screen is idle
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quickActionMode, isOnboarding, isTemporary, floors, workers, floorStars, vehicleSpeedBonuses, qaRefreshAt],
  );

  // Always compute QA floors — even before the mode is activated — so the overlay
  // is pre-rendered and pre-scrolled in the background before the user opens it.
  const precomputedMode = quickActionMode ?? availableMode;
  const filteredFloors = React.useMemo(
    () => (precomputedMode !== null ? getFloorsForMode(precomputedMode, floors, workers, Date.now(), floorStars ?? {}, vehicleSpeedBonuses) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [precomputedMode, floors, workers, floorStars, vehicleSpeedBonuses, qaRefreshAt],
  );
  qaFilteredFloorsLengthRef.current = filteredFloors.length;

  // Count of floors for the FAB badge — derived from filteredFloors to avoid a
  // second full getFloorsForMode scan every second. Zero when already in a mode.
  const availableFloorCount = quickActionMode === null ? filteredFloors.length : 0;

  // Total gem cost for "speedup all" — shown on the bulk button when in speedup mode.
  const speedupAllGems = React.useMemo(() => {
    if (quickActionMode !== 'speedup') return 0;
    const now = Date.now();
    const MS_PER_HOUR = 3_600_000;
    return filteredFloors.reduce((total, floor) => {
      return total + floor.productions.reduce((s, prod) => {
        if (prod.stage !== 'DELIVERING' || !prod.typeId) return s;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) return s;
        const timeLeft = tc.deliveryDuration - (now - prod.stageStartedAt);
        if (timeLeft <= 0) return s;
        return s + Math.max(1, Math.ceil(timeLeft / MS_PER_HOUR));
      }, 0);
    }, 0);
  }, [quickActionMode, filteredFloors]);

  // Stable key: only changes when the set of floor IDs changes, not on every `now` tick.
  // Used to prevent the hidden QA FlashList from reconciling on every 1-second clock update.
  const qaItemIdsKey = React.useMemo(
    () => filteredFloors.map((f) => f.id).join(','),
    [filteredFloors],
  );

  const qaItems = React.useMemo(
    (): FloorItem[] => filteredFloors.map((f) => ({ type: 'production' as const, id: f.id })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qaItemIdsKey], // rebuild only when floor IDs actually change, not on every clock tick
  );

  const listExtraData = React.useMemo(
    () => ({ nextFloorUnlock, towerCollapsed, onboardingStep }),
    [nextFloorUnlock, towerCollapsed, onboardingStep],
  );

  const buyFloorListHeader = null;

  // The bottom-most floor (last in sorted-descending list = lowest ID = nearest the bar)
  const bottomFloor = filteredFloors.length > 0 ? filteredFloors[filteredFloors.length - 1] : null;

  // Action info for the bottom floor — drives the QuickActionBar label
  const bottomFloorInfo = React.useMemo(
    () =>
      bottomFloor !== null && quickActionMode !== null
        ? getFloorActionInfo(quickActionMode, bottomFloor, Date.now(), workers, coinBonusPercent + activeCoinBoost + cityRevenueBonus, openedFloorTypes ?? {}, businessUpgrades ?? {}, floorStars ?? {}, vehicleSpeedBonuses)
        : null,
    [bottomFloor, quickActionMode, workers, coinBonusPercent, activeCoinBoost, cityRevenueBonus, openedFloorTypes, businessUpgrades, floorStars, vehicleSpeedBonuses],
  );

  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  useEffect(() => {
    if (!isAuthenticated) return;
    syncService.start();
    return () => syncService.stop();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void fetchUnreadMailCount();
    const id = setInterval(() => void fetchUnreadMailCount(), 60_000);
    return () => clearInterval(id);
  }, [isAuthenticated, fetchUnreadMailCount]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void fetchIncoming();
    const id = setInterval(() => void fetchIncoming(), 60_000);
    return () => clearInterval(id);
  }, [isAuthenticated, fetchIncoming]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void fetchPending();
    const id = setInterval(() => void fetchPending(), 60_000);
    return () => clearInterval(id);
  }, [isAuthenticated, fetchPending]);

  useEffect(() => {
    if (!isAuthenticated || !cityId) return;
    void checkCityChatMention(cityId);
    const id = setInterval(() => void checkCityChatMention(cityId), 60_000);
    return () => clearInterval(id);
  }, [isAuthenticated, cityId, checkCityChatMention]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void fetchForumUnread();
    const id = setInterval(() => void fetchForumUnread(), 60_000);
    return () => clearInterval(id);
  }, [isAuthenticated, fetchForumUnread]);

  // When starting in collapsed mode, FlashList never fires onContentSizeChange,
  // so we reveal the tower here instead.
  useEffect(() => {
    if (towerCollapsed && floors.length >= 10 && (!hasRevealedRef.current || towerOpacity.value === 0)) {
      hasRevealedRef.current = true;
      towerOpacity.value = withTiming(1, {
        duration: 350,
        easing: ReanimatedEasing.out(ReanimatedEasing.quad),
      });
    }
  }, [towerCollapsed, floors.length, towerOpacity]);

  // Visitor spawning runs on a plain interval — reads live state via getState() to avoid
  // making GameScreen re-render every second (which causes scroll jitter on the main floor list).
  useEffect(() => {
    const run = () => {
      const liveNow = Date.now();
      const liveStep = useOnboardingStore.getState().step;
      const elevatorOnboardingSteps = ['open_elevator_1', 'deliver_visitor'];
      if (elevatorOnboardingSteps.includes(liveStep ?? '')) return;
      let s = useGameStore.getState();
      while (
        (s.nextVisitorAt === 0 || liveNow >= s.nextVisitorAt) &&
        s.lobbyVisitors.length < s.lobbyCapacity + computeVehicleBonuses(s.vehicles).extraLobbyCapacity
      ) {
        const prevNextAt = s.nextVisitorAt;
        s.spawnVisitor();
        s = useGameStore.getState();
        if (s.nextVisitorAt === prevNextAt) break;
      }
    };
    run();
    const id = setInterval(run, 1000);
    return () => clearInterval(id);
  }, []);

  // Auto-exit when the filtered list empties after the last action.
  // Small debounce so a momentary clock-driven recompute that briefly drops
  // length to 0 doesn't trigger a spurious slide-out.
  useEffect(() => {
    if (quickActionMode === null || filteredFloors.length > 0) return;
    const t = setTimeout(() => setQaBarVisible(false), 150);
    return () => clearTimeout(t);
  }, [quickActionMode, filteredFloors.length]);

  // Show bar when QA mode activates
  useEffect(() => {
    if (quickActionMode !== null) {
      setQaBarVisible(true);
    }
  }, [quickActionMode]);

  // Defensive restore: if the bar was spuriously hidden (not by ✕ and not by
  // auto-exit) while QA mode is active and floors remain — bring it back.
  useEffect(() => {
    if (qaBarVisible) {
      qaExitRequestedRef.current = false; // reset on any re-show
      return;
    }
    if (quickActionMode !== null && filteredFloors.length > 0 && !qaExitRequestedRef.current) {
      setQaBarVisible(true);
    }
  }, [quickActionMode, filteredFloors.length, qaBarVisible]);

  // Keep the QA overlay pre-scrolled to the bottom at all times — even while hidden —
  // so it is already in the correct position when it becomes visible.
  useEffect(() => {
    if (qaItems.length === 0) return;
    const handle = requestAnimationFrame(() => {
      qaListRef.current?.scrollToEnd({ animated: false });
    });
    return () => cancelAnimationFrame(handle);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qaItemIdsKey]);

  // Fade the QA overlay in/out in sync with the bar animation.
  useEffect(() => {
    if (qaBarVisible) {
      qaOverlayOpacity.value = withTiming(1, { duration: 220, easing: ReanimatedEasing.out(ReanimatedEasing.quad) });
    } else {
      qaOverlayOpacity.value = withTiming(0, { duration: 380, easing: ReanimatedEasing.in(ReanimatedEasing.quad) });
    }
  }, [qaBarVisible, qaOverlayOpacity]);

  useEffect(() => {
    if (pendingOpenHotel) {
      setLobbyOpen(false);
      setHotelOpen(true);
      clearPendingOpenHotel();
    }
  }, [pendingOpenHotel, clearPendingOpenHotel]);

  const resolveFloorName = useCallback(
    (floorId: number, floor: { productions: { typeId: string | null }[] }): string => {
      const dynamicType = openedFloorTypes?.[String(floorId)];
      if (dynamicType) {
        const firstTypeId = floor.productions[0]?.typeId;
        if (firstTypeId) {
          const biz = gameConfig.floorTypes[dynamicType]?.businesses.find((b) =>
            b.dreamJobs.includes(firstTypeId),
          );
          if (biz?.name) return biz.name;
        }
      }
      return tContent(`floors.${floorId}.name`, { defaultValue: `Floor ${floorId}` });
    },
    [openedFloorTypes, tContent],
  );

  const handleFABPress = useCallback(() => {
    if (quickActionMode !== null) {
      setQaBarVisible(false);
    } else if (availableMode !== null) {
      setQuickActionMode(availableMode);
    }
  }, [quickActionMode, availableMode]);

  const handleQaExit = useCallback(() => {
    qaExitRequestedRef.current = true;
    setQaBarVisible(false);
  }, []);

  const handleQaHidden = useCallback(() => {
    // Guard against stale animation callbacks: don't reset if the bar is already
    // visible again (user re-entered) or if floors still remain due to a clock-tick
    // spurious exit (but DO reset on intentional ✕ exit or genuinely empty list).
    if (!qaBarVisibleRef.current && (qaExitRequestedRef.current || qaFilteredFloorsLengthRef.current === 0)) {
      setQuickActionMode(null);
    }
  }, []);

  const handleBulkAll = useCallback(() => {
    if (!quickActionMode) return;
    switch (quickActionMode) {
      case 'collect': collectAll();  break;
      case 'list':    listAll();     break;
      case 'buy':     buyAll();      break;
      case 'speedup': speedupAll();  break;
      // hire: no bulk action
    }
  }, [quickActionMode, collectAll, listAll, buyAll, speedupAll]);

  const executeQaAction = useCallback(() => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action) {
      LayoutAnimation.configureNext({
        duration: 120,
        update: { type: LayoutAnimation.Types.spring, springDamping: 0.85 },
      });
      action();
    }
    setLeavingFloorId(null);
  }, []);

  const handleQuickAction = useCallback(() => {
    if (!quickActionMode || leavingFloorId !== null) return;

    // Read live state to avoid stale-closure issues during rapid clicking.
    // Use Date.now() for per-slot readiness checks (the 1-second ClockContext can lag
    // by up to 999ms, causing ready slots to be missed). However, floor SELECTION must
    // use filteredFloors (the rendered list) — computing liveFilteredFloors with Date.now()
    // can include floors not yet visible in the QA list, causing leavingFloorId to point
    // at an un-rendered item and permanently locking the button (onAnimationDone never fires).
    const liveNow = Date.now();
    const { floors: liveFloors, workers: liveWorkers, balance: liveBalance,
      coinBonusPercent: liveCoinBonus, openedFloorTypes: liveOpenedTypes,
      businessUpgrades: liveUpgrades, floorStars: liveFloorStars } = useGameStore.getState();

    const liveVehicles = useGameStore.getState().vehicles;
    const liveSpeedBonuses = computeVehicleBonuses(liveVehicles);

    // Target floor comes from the rendered filteredFloors to guarantee leavingFloorId
    // matches an item in qaItems. Then get its latest production data from the live store.
    if (filteredFloors.length === 0) return;
    const targetFloorId = filteredFloors[filteredFloors.length - 1].id;
    const liveBottomFloor = liveFloors.find((f) => f.id === targetFloorId) ?? null;

    if (!liveBottomFloor) return;

    if (quickActionMode === 'hire') {
      setHotelOpen(true);
      return;
    }

    // Build the action closure from live state now; execute it after the slide-out animation.
    let pendingAction: (() => void) | null = null;

    if (quickActionMode === 'collect') {
      const collectStars = liveFloorStars?.[String(liveBottomFloor.id)] ?? 0;
      const collectStarMult = FLOOR_STAR_MULTIPLIERS[collectStars] ?? FLOOR_STAR_MULTIPLIERS[0];
      const slots: [number, number][] = [];
      liveBottomFloor.productions.forEach((prod, slotIdx) => {
        if (!prod.typeId) return;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) return;
        if (!getWorkerForSlot(liveWorkers, liveBottomFloor.id, slotIdx)) return;
        if (getProductionStatus(prod, tc, liveNow, liveBalance,
          Math.max(1_000, tc.sellDuration * collectStarMult.time * (1 - liveSpeedBonuses.salesSpeedPercent / 100)),
          Math.max(1_000, tc.deliveryDuration * (1 - liveSpeedBonuses.deliverySpeedPercent / 100)),
        ).effectiveStage === 'READY_TO_COLLECT') {
          slots.push([liveBottomFloor.id, slotIdx]);
        }
      });
      if (slots.length > 0) pendingAction = () => slots.forEach(([fId, sIdx]) => storeCollect(fId, sIdx));
    }

    if (quickActionMode === 'list') {
      const slots: [number, number][] = [];
      liveBottomFloor.productions.forEach((prod, slotIdx) => {
        if (!prod.typeId) return;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) return;
        if (getProductionStatus(prod, tc, liveNow, liveBalance, undefined,
          Math.max(1_000, tc.deliveryDuration * (1 - liveSpeedBonuses.deliverySpeedPercent / 100)),
        ).effectiveStage === 'READY_TO_LIST') {
          slots.push([liveBottomFloor.id, slotIdx]);
        }
      });
      if (slots.length > 0) pendingAction = () => slots.forEach(([fId, sIdx]) => storeList(fId, sIdx));
    }

    if (quickActionMode === 'buy') {
      const liveBuyInfo = getFloorActionInfo(
        'buy', liveBottomFloor, liveNow, liveWorkers,
        liveCoinBonus, liveOpenedTypes ?? {}, liveUpgrades ?? {}, liveFloorStars ?? {}, liveSpeedBonuses,
      );
      if (!liveBuyInfo || liveBuyInfo.mode !== 'buy') return;
      if (liveBalance < liveBuyInfo.buyCost) {
        showInsufficientResources({ currency: 'coins', need: liveBuyInfo.buyCost, have: liveBalance });
        return;
      }
      const { slotIdx, typeId, buyCost: _cost } = liveBuyInfo;
      pendingAction = () => storeBuy(liveBottomFloor.id, slotIdx, typeId);
    }

    if (quickActionMode === 'speedup') {
      const liveSpeedupInfo = getFloorActionInfo('speedup', liveBottomFloor, liveNow, liveWorkers);
      if (!liveSpeedupInfo || liveSpeedupInfo.mode !== 'speedup') return;
      const liveGems = useGameStore.getState().gems;
      if (liveGems < liveSpeedupInfo.gemCost) {
        showInsufficientResources({ currency: 'gems', need: liveSpeedupInfo.gemCost, have: liveGems });
        return;
      }
      const MS_PER_HOUR = 3_600_000;
      const speedupSlots: [number, number][] = [];
      liveBottomFloor.productions.forEach((prod, slotIdx) => {
        if (prod.stage !== 'DELIVERING' || !prod.typeId) return;
        const tc = gameConfig.productionTypes[prod.typeId];
        if (!tc) return;
        if (tc.deliveryDuration - (liveNow - prod.stageStartedAt) > 0) {
          speedupSlots.push([liveBottomFloor.id, slotIdx]);
        }
      });
      if (speedupSlots.length > 0) pendingAction = () => speedupSlots.forEach(([fId, sIdx]) => storeSpeedUpDelivery(fId, sIdx));
    }

    if (pendingAction) {
      pendingActionRef.current = pendingAction;
      setLeavingFloorId(liveBottomFloor.id);
    }
  }, [quickActionMode, leavingFloorId, filteredFloors, storeCollect, storeList, storeBuy, storeSpeedUpDelivery, showInsufficientResources]);

  const renderItem = useCallback(({ item }: { item: FloorItem }) => {
    if (item.type === 'collapseDivider') {
      return (
        <TowerCollapseDiv
          hiddenCount={item.hiddenCount}
          collapsed={towerCollapsed}
          onToggle={() => setTowerCollapsed((c) => !c)}
        />
      );
    }
    if (item.type === 'underConstruction') {
      const { uc } = item;
      const selType = uc.selectedFloorType ?? null;
      return (
        <FadeInCell cellId={`uc-${uc.floorId}`}>
          <View style={styles.floorWrapper}>
            <View style={[styles.floorCardShadow, { borderRadius: 14 }]}>
              <UnderConstructionBanner
                floorId={uc.floorId}
                endsAt={uc.startedAt + uc.durationMs}
                requiredTools={uc.requiredTools}
                selectedFloorType={selType}
                onOpenPicker={() => setPickerOpenFor(uc.floorId)}
                onStartBusiness={() => {
                  if (selType) openFloor(uc.floorId, selType);
                }}
                onOpenLobby={() => setLobbyOpen(true)}
              />
            </View>
          </View>
        </FadeInCell>
      );
    }
    if (item.type === 'buyFloor' && nextFloorUnlock) {
      return (
        <View
          style={styles.floorWrapper}
          ref={(node) => { (buyFloorRef as React.MutableRefObject<View | null>).current = node; }}
          collapsable={false}
        >
          <View style={styles.floorCardShadow}>
          <BuyFloorBanner
            nextFloorNumber={nextFloorId}
            price={nextFloorUnlock.price}
            currency={nextFloorUnlock.currency}
            onPress={() => {
              const liveStep = useOnboardingStore.getState().step;
              if (liveStep === 'buy_floor') {
                buyFloor(nextFloorId);
                useOnboardingStore.getState().advance();
                setPickerOpenFor(nextFloorId);
                return;
              }
              const currentAmount = nextFloorUnlock.currency === 'gems' ? gems : balance;
              if (currentAmount < nextFloorUnlock.price) {
                showInsufficientResources({
                  currency: nextFloorUnlock.currency,
                  need: nextFloorUnlock.price,
                  have: currentAmount,
                });
                return;
              }
              setBuyFloorConfirm(true);
            }}
          />
          </View>
        </View>
      );
    }
    if (item.type === 'hotel') {
      return (
        <View style={styles.floorWrapper}>
          <HotelFloor hotelOccupied={hotelOccupied} hotelTotal={hotelTotal} hasBetterWorker={hasBetterWorker} onPress={() => setHotelOpen(true)} />
        </View>
      );
    }
    if (item.type === 'lobby') {
      const showForElevator = onboardingStep === 'open_elevator_1';
      const showForDelivery = onboardingStep === 'deliver_visitor';
      if (isOnboarding && !showForElevator && !showForDelivery) return null;
      return (
        <View
          style={styles.floorWrapper}
          ref={(showForElevator || showForDelivery) ? lobbyCardRef : undefined}
          collapsable={false}
        >
          <LobbyFloor
            visitorCount={lobbyVisitors.length}
            lobbyCapacity={effectiveLobbyCapacity}
            nextVisitorAt={nextVisitorAt}
            onPress={() => {
              if (isOnboarding) {
                const step = useOnboardingStore.getState().step;
                const gs = useGameStore.getState();
                const firstVisitor = gs.lobbyVisitors[0];
                if (step === 'open_elevator_1' || step === 'deliver_visitor') {
                  if (firstVisitor?.targetFloor == null) gs.spawnOnboardingVisitor('guest', 1);
                } else if (gs.lobbyVisitors.length === 0) {
                  gs.spawnVisitor();
                }
              }
              setLobbyOpen(true);
              useOnboardingStore.getState().notifyElevatorOpened();
            }}
          />
          {isTemporary && !pendingRegistration && !isOnboarding && (
            <Pressable
              onPress={() => { useAuthStore.getState().requestConvertModal(); router.navigate('/(tabs)/profile'); }}
              style={({ pressed }) => [styles.registerBanner, pressed && { opacity: 0.82 }]}
            >
              <LocaleText style={styles.registerBannerText}>{t('game.registerBannerPrefix')}</LocaleText>
              <Image
                source={require('../../assets/img/diamond.png')}
                style={styles.registerBannerGem}
                resizeMode="contain"
              />
              <LocaleText style={styles.registerBannerText}>{t('game.registerBannerSuffix')}</LocaleText>
            </Pressable>
          )}
        </View>
      );
    }
    if (item.type === 'production') {
      return (
        <FadeInCell cellId={item.id}>
          <View style={styles.floorWrapper}>
            <FloorCard floorId={item.id} balance={balance} onHireSlot={() => setHotelOpen(true)} />
          </View>
        </FadeInCell>
      );
    }
    if (item.type === 'bottomAnchor') {
      return <View style={[styles.bottomAnchor, Platform.OS === 'android' && { height: androidTabBarH }]} />;
    }
    return null;
  }, [balance, hotelOccupied, hotelTotal, hasBetterWorker, lobbyVisitors.length, nextVisitorAt,
      buyFloor, openFloor, nextFloorId, nextFloorUnlock, gems,
      showInsufficientResources, towerCollapsed, isTemporary, isOnboarding, onboardingStep, androidTabBarH]);

  const renderQaItem = useCallback(({ item }: { item: FloorItem }) => {
    if (item.type === 'production') {
      return (
        <QaAnimatedFloor isLeaving={item.id === leavingFloorId} onAnimationDone={executeQaAction}>
          <View style={styles.floorWrapper}>
            <FloorCard floorId={item.id} balance={balance} onHireSlot={() => setHotelOpen(true)} />
          </View>
        </QaAnimatedFloor>
      );
    }
    return renderItem({ item });
  }, [leavingFloorId, balance, executeQaAction, renderItem]);

  return (
    <View style={styles.container}>
      <ImageBackground
        source={bgSource}
        style={styles.background}
        resizeMode="cover"
      >
        <View style={styles.gameArea}>
          <View style={styles.sideLeft} />
          <Animated.View style={[styles.towerColumn, towerStyle]}>
            {towerCollapsed && floors.length >= 10 ? (
              <ScrollView
                ref={collapsedScrollRef}
                style={styles.collapsedScroll}
                contentContainerStyle={[styles.collapsedContainer, Platform.OS === 'android' && { paddingBottom: androidTabBarH }]}
                alwaysBounceVertical
                showsVerticalScrollIndicator={false}
              >
                {floorList
                  .filter((item) => item.type !== 'bottomAnchor')
                  .map((item) => (
                    <View
                      key={keyExtractor(item)}
                      onLayout={item.type === 'hotel' ? (e: LayoutChangeEvent) => { hotelCardYRef.current = e.nativeEvent.layout.y; } : undefined}
                    >
                      {renderItem({ item })}
                    </View>
                  ))}
              </ScrollView>
            ) : (
              <>
              <FlashList
                ref={listRef as any}
                data={floorList}
                renderItem={renderItem}
                keyExtractor={keyExtractor}
                getItemType={(item) => item.type}
                drawDistance={864}
                extraData={listExtraData}
                ListHeaderComponent={buyFloorListHeader}
                contentContainerStyle={[
                  styles.listContent,
                  // Extra space so content exceeds viewport and onboarding targets are reachable.
                  (onboardingStep === 'collect_slot_1' || onboardingStep === 'collect_slot_2')
                    && { paddingBottom: 280 },
                  (['open_elevator_1', 'deliver_visitor'].includes(onboardingStep ?? ''))
                    && { paddingBottom: 160 },
                  onboardingStep === 'assign_worker' && { paddingBottom: 280 },
                ]}
                showsVerticalScrollIndicator={false}
                scrollEnabled={!isOnboarding || onboardingStep === 'assign_worker' || onboardingStep === 'buy_floor'}
                onContentSizeChange={(_w, h) => {
                  if (!hasRevealedRef.current && h > 0 && viewHeightRef.current > 0) {
                    hasRevealedRef.current = true;
                    requestAnimationFrame(() => {
                      const onbStep = useOnboardingStore.getState().step;
                      if (onbStep === 'collect_slot_1') {
                        // Scroll floor2 toward top; paddingBottom makes this possible.
                        const idx = floorListRef.current.findIndex(
                          (item) => item.type === 'production' && item.id === 2,
                        );
                        if (idx >= 0) {
                          listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0 });
                        }
                      } else if (onbStep !== 'collect_slot_2') {
                        scrollToBottom();
                      }
                      // collect_slot_2 offset handled by the step-transition useEffect above.
                      towerOpacity.value = withTiming(1, {
                        duration: 350,
                        easing: ReanimatedEasing.out(ReanimatedEasing.quad),
                      });
                    });
                  }
                }}
                onLayout={(e) => { viewHeightRef.current = e.nativeEvent.layout.height; }}
              />
              </>
            )}

            {/* QA overlay — always mounted so floors are pre-rendered in the background.
                Fades in/out over the tower; the list is kept scrolled to bottom at all times. */}
            <Animated.View
              style={[styles.qaOverlay, qaOverlayStyle]}
              pointerEvents={quickActionMode !== null ? 'box-none' : 'none'}
            >
              <ImageBackground
                source={bgSource}
                style={{ flex: 1 }}
                resizeMode="cover"
              >
                <FlashList
                  ref={qaListRef as any}
                  data={qaItems}
                  renderItem={renderQaItem}
                  keyExtractor={keyExtractor}
                  getItemType={(item) => item.type}
                  drawDistance={864}
                  contentContainerStyle={[styles.listContentQA, Platform.OS === 'android' && { paddingBottom: 140 + bottomInset }]}
                  showsVerticalScrollIndicator={false}
                  extraData={leavingFloorId}
                />
              </ImageBackground>
            </Animated.View>
          </Animated.View>
          <View style={styles.sideRight} />
        </View>

        <TopBar
          name={playerName}
          level={playerLevel}
          xp={playerXp}
          xpForNextLevel={xpForLevel(playerLevel)}
          coins={formatNum(balance)}
          gems={formatNum(gems)}
          revenuePerMin={revenuePerMin}
          activeCoinBoost={activeCoinBoost}
          activeXpBoost={activeXpBoost}
          coinBoostExpiresAt={coinBoostExpiresAt}
          xpBoostExpiresAt={xpBoostExpiresAt}
        />

        {!isOnboarding && !isTemporary && <QuickActionFAB
          availableMode={availableMode}
          activeMode={quickActionMode}
          count={availableFloorCount}
          onPress={handleFABPress}
        />}
        {!isOnboarding && !isTemporary && quickActionMode === null && !qaBarVisible && (
          <CityTaskFAB slot={0} aboveBar={false} onPress={() => router.push('/city/tasks')} />
        )}
        {!isOnboarding && quickActionMode === null && !qaBarVisible && (() => {
          const hasTutorial = onboardingStep === 'done' && !(tutorialComplete);
          // Right column slots (QuickAction, Tutorial, Daily, Mail...)
          const qaSlot = (availableMode !== null ? 1 : 0) + (hasTutorial ? 1 : 0);
          // Left column slots (CityTask=0, BusinessmanTask=1 if city task showing)
          const hasCityTask = !!myActiveTaskId && !isTemporary;
          const bmLeftSlot = hasCityTask ? 1 : 0;
          const hasDaily = unclaimedDailyTasksCount > 0;
          const hasMail     = unreadMailCount > 0;
          const hasFriend   = incomingFriendCount > 0;
          const hasCityNotif = !!cityNotifPending && cityNotifDismissed;
          const hasCityChat = !!cityId && cityChatHasMention;
          const hasNews = newsUnreadCount > 0;
          return (
            <>
              {hasTutorial && (
                <TutorialTaskFAB slot={availableMode !== null ? 1 : 0} aboveBar={false} onPress={() => setTutorialSheetOpen(true)} />
              )}
              {!isTemporary && hasBusinessmanTask && (
                <BusinessmanTaskFAB slot={bmLeftSlot} onPress={() => setLobbyOpen(true)} />
              )}
              <DailyTasksFAB unclaimedCount={unclaimedDailyTasksCount} slot={qaSlot} />
              <NotificationFAB
                icon={MAIL_FAB_ICON}
                count={unreadMailCount}
                slot={qaSlot + (hasDaily ? 1 : 0)}
                badgeColor="#3FA535"
                onPress={() => router.push('/my-mail')}
              />
              <NotificationFAB
                icon={FRIEND_FAB_ICON}
                count={incomingFriendCount}
                slot={qaSlot + (hasDaily ? 1 : 0) + (hasMail ? 1 : 0)}
                badgeColor="#3376E5"
                onPress={() => router.push('/(tabs)/profile')}
              />
              {hasCityNotif && (
                <CityNotifFAB
                  slot={qaSlot + (hasDaily ? 1 : 0) + (hasMail ? 1 : 0) + (hasFriend ? 1 : 0)}
                  onPress={reopenCityNotif}
                />
              )}
              {hasCityChat && (
                <CityChatFAB
                  slot={qaSlot + (hasDaily ? 1 : 0) + (hasMail ? 1 : 0) + (hasFriend ? 1 : 0) + (hasCityNotif ? 1 : 0)}
                  onPress={() => router.push(`/city/chat?id=${cityId}`)}
                />
              )}
              {hasNews && (
                <NotificationFAB
                  icon={NEWS_FAB_ICON}
                  count={newsUnreadCount}
                  slot={qaSlot + (hasDaily ? 1 : 0) + (hasMail ? 1 : 0) + (hasFriend ? 1 : 0) + (hasCityNotif ? 1 : 0) + (hasCityChat ? 1 : 0)}
                  badgeColor="#E05A00"
                  onPress={() => router.push({ pathname: '/forum-category', params: { category: 'NEWS' } })}
                />
              )}
            </>
          );
        })()}

        {!isTemporary && (quickActionMode !== null || qaBarVisible) && (
          <>
            {onboardingStep === 'done' && !(tutorialComplete) && (
              <TutorialTaskFAB slot={0} aboveBar={true} onPress={() => setTutorialSheetOpen(true)} />
            )}
            <QuickActionBar
              mode={quickActionMode ?? 'collect'}
              info={bottomFloorInfo}
              visible={qaBarVisible}
              onHidden={handleQaHidden}
              onPress={handleQuickAction}
              onExit={handleQaExit}
              onBulkAll={handleBulkAll}
              bulkGemCost={speedupAllGems}
            />
          </>
        )}
      </ImageBackground>


      <HotelPanel visible={hotelOpen} onClose={() => setHotelOpen(false)} />
      <LobbyPanel
        visible={lobbyOpen}
        onClose={() => setLobbyOpen(false)}
        onOpenHotel={() => { setLobbyOpen(false); setHotelOpen(true); }}
      />
      {underConstruction.map((uc) => (
        <BusinessTypePickerSheet
          key={uc.floorId}
          visible={pickerOpenFor === uc.floorId}
          underConstruction={uc}
          onClose={() => setPickerOpenFor(null)}
          onSelectType={(floorType) => {
            selectFloorType(uc.floorId, floorType);
            setPickerOpenFor(null);
          }}
          exhaustedTypes={exhaustedByFloor.get(uc.floorId)}
          builtFloorCounts={builtFloorCounts}
          hotelWorkerCounts={hotelWorkerCounts}
        />
      ))}
      <TutorialTaskSheet visible={tutorialSheetOpen} onClose={() => setTutorialSheetOpen(false)} />
      {nextFloorUnlock && (
        <BuyFloorConfirmModal
          visible={buyFloorConfirm}
          floorId={nextFloorId}
          price={nextFloorUnlock.price}
          currency={nextFloorUnlock.currency}
          onCancel={() => setBuyFloorConfirm(false)}
          onConfirm={() => {
            setBuyFloorConfirm(false);
            buyFloor(nextFloorId);
          }}
        />
      )}
    </View>
  );
}

function Chevron({ collapsed, isDark }: { collapsed: boolean; isDark?: boolean }) {
  return (
    <Svg width={11} height={11} viewBox="0 0 24 24" fill="none">
      <Path
        d={collapsed ? 'M6 9l6 6 6-6' : 'M18 15l-6-6-6 6'}
        stroke={isDark ? '#7A7A7A' : seasonColors.accent}
        strokeWidth={2.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function TowerCollapseDiv({
  hiddenCount,
  collapsed,
  onToggle,
}: {
  hiddenCount: number;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation('tabs');
  const isDark = useColorScheme() === 'dark';
  return (
    <View style={divStyles.container}>
      <View style={[divStyles.line, isDark && { backgroundColor: 'rgba(80,80,80,0.35)' }]} />
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [
          divStyles.pill,
          isDark && { backgroundColor: 'rgba(80,80,80,0.18)' },
          pressed && (isDark ? { backgroundColor: 'rgba(80,80,80,0.35)' } : divStyles.pillPressed),
        ]}
        hitSlop={10}
      >
        <Chevron collapsed={collapsed} isDark={isDark} />
        <LocaleText style={[divStyles.label, isDark && { color: '#7A7A7A' }]}>
          {collapsed ? t('game.showAll', { count: hiddenCount }) : t('game.showLess')}
        </LocaleText>
        <Chevron collapsed={collapsed} isDark={isDark} />
      </Pressable>
      <View style={[divStyles.line, isDark && { backgroundColor: 'rgba(80,80,80,0.35)' }]} />
    </View>
  );
}

const divStyles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: -7,
    marginBottom: 6,
    paddingHorizontal: 6,
  },
  line: {
    flex: 1,
    height: 1,
    backgroundColor: seasonColors.border + '55',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: seasonColors.border + '33',
    marginHorizontal: 8,
  },
  pillPressed: {
    backgroundColor: seasonColors.border + '66',
  },
  label: {
    fontFamily: 'Fredoka_500Medium',
    fontSize: 12,
    color: seasonColors.accent,
  },
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  background: {
    flex: 1,
    backgroundColor: '#DCEFF6',
  },
  gameArea: {
    flex: 1,
    flexDirection: 'row',
  },
  sideLeft: {
    width: 0,
  },
  towerColumn: {
    flex: 1,
  },
  sideRight: {
    width: 0,
  },
  listContent: {
    paddingTop: 150,
    paddingHorizontal: 14,
  },
  bottomAnchor: {
    height: 85,
  },
  listContentQA: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingBottom: 140,
    paddingHorizontal: 14,
  },
  collapsedScroll: {
    flex: 1,
  },
  collapsedContainer: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingTop: 150,
    paddingHorizontal: 14,
    paddingBottom: 90,
  },
  qaOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  floorWrapper: {
    marginBottom: 13,
  },
  floorCardShadow: {
    borderRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.13,
    shadowRadius: 8,
    elevation: 6,
  },
  registerBanner: {
    marginTop: 8,
    marginHorizontal: 4,
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 16,
    backgroundColor: '#7B5EA7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  registerBannerText: {
    fontFamily: 'Fredoka_600SemiBold',
    fontSize: 15,
    color: '#fff',
  },
  registerBannerGem: {
    width: 16,
    height: 16,
  },
});
