import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LocaleText from './LocaleText';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import { formatNum } from '../utils/format';
import { playCollectSound, playListSound, playBuySound } from '../utils/soundEffects';
import type { QuickActionMode, FloorActionInfo } from '../utils/quickAction';
import { GemIcon, CoinIcon } from './CurrencyIcons';
import { useAppTheme } from '../hooks/useAppTheme';

interface Props {
  mode: QuickActionMode;
  info: FloorActionInfo | null;
  visible: boolean;
  onHidden: () => void;
  onPress: () => void;
  onExit: () => void;
  onBulkAll?: () => void;
  bulkGemCost?: number;
}

const MODE_COLORS: Record<QuickActionMode, { colors: [string, string] }> = {
  collect: { colors: ['#72C24F', '#4A8A2E'] },
  list:    { colors: ['#F2AC40', '#C9760F'] },
  buy:     { colors: ['#4A90D9', '#2563EB'] },
  speedup: { colors: ['#A855F7', '#7C3AED'] },
  hire:    { colors: ['#D96E8A', '#B84E6A'] },
};

// Pre-blended: white/dark base + 22%/32% mode tint → solid tinted pill
const PILL_TINTS: Record<QuickActionMode, { light: string; dark: string }> = {
  collect: { light: 'rgba(224,242,216,0.94)', dark: 'rgba(68,102,85,0.92)'  },
  list:    { light: 'rgba(252,237,213,0.94)', dark: 'rgba(109,95,80,0.92)'  },
  buy:     { light: 'rgba(215,231,247,0.94)', dark: 'rgba(55,86,129,0.92)'  },
  speedup: { light: 'rgba(237,224,255,0.94)', dark: 'rgba(90,70,130,0.92)'  },
  hire:    { light: 'rgba(247,223,229,0.94)', dark: 'rgba(101,75,104,0.92)' },
};


function ModeIcon({ mode }: { mode: QuickActionMode }) {
  switch (mode) {
    case 'collect':
      return <View style={staticStyles.coinCircle} />;
    case 'list':
      return (
        <Svg viewBox="0 0 24 24" width={18} height={18}>
          <Rect x={4} y={6} width={16} height={13} rx={1.6} fill="#fff" />
          <Rect x={4} y={6} width={16} height={4} rx={1.6} fill="rgba(0,0,0,0.16)" />
          <Rect x={11} y={6} width={2} height={13} fill="rgba(0,0,0,0.13)" />
        </Svg>
      );
    case 'buy':
      return (
        <Svg viewBox="0 0 24 24" width={16} height={16}>
          <Path d="M12 5v14M5 12h14" stroke="#fff" strokeWidth={3.2} strokeLinecap="round" />
        </Svg>
      );
    case 'speedup':
      return (
        <Svg viewBox="0 0 24 24" width={18} height={18}>
          <Path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z" fill="#fff" />
        </Svg>
      );
    case 'hire':
      return (
        <Svg viewBox="0 0 24 24" width={20} height={18} fill="#fff">
          <Circle cx={9} cy={8} r={3.4} />
          <Path d="M3 20c0-3.3 2.7-5.4 6-5.4s6 2.1 6 5.4z" />
          <Path d="M19 7.5v6M16 10.5h6" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
        </Svg>
      );
  }
}

const BULK_MODES: Set<QuickActionMode> = new Set(['collect', 'list', 'buy', 'speedup']);

export default function QuickActionBar({ mode, info, visible, onHidden, onPress, onExit, onBulkAll, bulkGemCost }: Props) {
  const { t: tContent } = useTranslation('gameContent');
  const { t } = useTranslation('common');
  const { colors } = MODE_COLORS[mode];
  const theme = useAppTheme();
  const { bottom: bottomInset } = useSafeAreaInsets();
  const styles = getStyles(theme, bottomInset, mode);

  const bulkLabel = BULK_MODES.has(mode) ? t('quickAction.all') : undefined;

  const slideY = useSharedValue(120);
  const firstRunRef = useRef(true);
  const actionPressScale = useSharedValue(1);

  useEffect(() => {
    if (firstRunRef.current) {
      firstRunRef.current = false;
      // If mounted already-visible (race: stale onHidden fired during a new session),
      // still animate in so the bar doesn't stay frozen off-screen at slideY=120.
      if (visible) {
        slideY.value = withSpring(0, { damping: 14, stiffness: 160, mass: 0.9 });
      }
      return;
    }
    if (visible) {
      slideY.value = withSpring(0, { damping: 14, stiffness: 160, mass: 0.9 });
    } else {
      slideY.value = withTiming(
        350,
        { duration: 420, easing: Easing.in(Easing.poly(2)) },
        (finished) => {
          if (finished) runOnJS(onHidden)();
        },
      );
    }
  // onHidden is stable: parent wraps it in useCallback([]) — adding it to deps
  // would cause the effect to re-run and potentially cancel an in-flight animation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: slideY.value }],
  }));

  const actionBtnAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: actionPressScale.value }],
  }));

  const collectAmount = info?.mode === 'collect' ? formatNum(info.totalCoins) : null;

  const buyInfo = info?.mode === 'buy' ? {
    name: t('quickAction.buy', { name: tContent(`productionTypes.${info.typeId}.displayName`, { defaultValue: info.typeId }) }),
    amount: formatNum(info.buyCost),
  } : null;

  const speedupInfo = info?.mode === 'speedup' ? info : null;

  const label = (() => {
    if (!info) return t('quickAction.allDone');
    switch (info.mode) {
      case 'collect':
        return t('quickAction.collect');
      case 'list': {
        if (info.count === 1 && info.typeId) {
          const name = tContent(`productionTypes.${info.typeId}.displayName`, { defaultValue: info.typeId });
          return t('quickAction.sell', { name });
        }
        return info.count === 1 ? t('quickAction.sellItem') : t('quickAction.sellItems', { count: info.count });
      }
      case 'buy':
        return buyInfo!.name;
      case 'speedup':
        return t('quickAction.speedUp');
      case 'hire':
        return t('quickAction.findWorker');
    }
  })();

  return (
    <Animated.View style={[styles.wrapper, animatedStyle]}>
      <Pressable
        onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); onExit(); }}
        style={({ pressed }) => [styles.exitBtn, pressed && { opacity: 0.7 }]}
      >
        <LocaleText style={styles.exitIcon}>✕</LocaleText>
      </Pressable>

      {onBulkAll && bulkLabel && (
        <Pressable
          onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); if (mode === 'collect') playCollectSound(); else if (mode === 'list') playListSound(); else if (mode === 'buy') playBuySound(); onBulkAll(); }}
          style={({ pressed }) => [styles.bulkBtn, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.bulkContent}>
            <LocaleText style={styles.bulkLabelText}>{bulkLabel}</LocaleText>
            <GemIcon size={12} />
            <LocaleText style={styles.bulkCostText}>{mode === 'speedup' ? (bulkGemCost ?? 1) : 1}</LocaleText>
          </View>
        </Pressable>
      )}

      <Animated.View style={[actionBtnAnimStyle, { flex: 1 }]}>
        <Pressable
          onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); if (mode === 'collect') playCollectSound(); else if (mode === 'list') playListSound(); else if (mode === 'buy') playBuySound(); onPress(); }}
          onPressIn={() => { actionPressScale.value = withTiming(0.92, { duration: 80 }); }}
          onPressOut={() => { actionPressScale.value = withSpring(1, { damping: 16, stiffness: 350 }); }}
          style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.9 }]}
        >
          <LinearGradient colors={colors} style={styles.btnGradient}>
            <View style={styles.btnContent}>
              {mode === 'collect' ? (
                <>
                  <LocaleText style={styles.btnLabel}>{label}</LocaleText>
                  <CoinIcon size={18} />
                  <LocaleText style={styles.btnLabel}>{collectAmount ?? ''}</LocaleText>
                </>
              ) : mode === 'buy' && buyInfo ? (
                <>
                  <LocaleText
                    style={[styles.btnLabel, styles.btnLabelWrap]}
                    numberOfLines={2}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                  >{label}</LocaleText>
                  <CoinIcon size={18} />
                  <LocaleText
                    style={styles.btnLabel}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >{buyInfo.amount}</LocaleText>
                </>
              ) : mode === 'speedup' && speedupInfo ? (
                <>
                  <ModeIcon mode={mode} />
                  <LocaleText style={[styles.btnLabel, styles.btnLabelWrap]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.82}>{label}</LocaleText>
                  <GemIcon size={18} />
                  <LocaleText style={styles.btnLabel}>{speedupInfo.gemCost}</LocaleText>
                </>
              ) : (
                <>
                  <ModeIcon mode={mode} />
                  <LocaleText
                    style={[styles.btnLabel, styles.btnLabelWrap]}
                    numberOfLines={2}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                  >{label}</LocaleText>
                </>
              )}
            </View>
          </LinearGradient>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

// Static styles that don't depend on theme (used by ModeIcon sub-component)
const staticStyles = StyleSheet.create({
  coinCircle: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#F2B330',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.6)',
  },
});

function getStyles(theme: ReturnType<typeof useAppTheme>, bottomInset: number = 0, mode: QuickActionMode = 'collect') {
  const { isDark } = theme;
  const pillBg = PILL_TINTS[mode][isDark ? 'dark' : 'light'];
  const pillTextColor = isDark ? theme.text : theme.textMuted;
  const accentColor = MODE_COLORS[mode].colors[0];
  return StyleSheet.create({
    wrapper: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 10,
      paddingHorizontal: 16,
      paddingBottom: Platform.OS === 'android' ? 84 + bottomInset : 90,
      paddingTop: 8,
    },
    exitBtn: {
      width: 50,
      height: 50,
      borderRadius: 25,
      backgroundColor: pillBg,
      borderWidth: 1,
      borderColor: accentColor,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 8,
      elevation: 6,
    },
    exitIcon: {
      fontFamily: 'Fredoka_700Bold',
      fontSize: 20,
      color: pillTextColor,
    },
    actionBtn: {
      flex: 1,
      height: 50,
      borderRadius: 27,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.22,
      shadowRadius: 6,
      elevation: 8,
    },
    btnGradient: {
      flex: 1,
      paddingHorizontal: 24,
      borderRadius: 27,
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.4)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    btnLabel: {
      fontFamily: 'Fredoka_700Bold',
      fontSize: 17,
      color: '#fff',
      letterSpacing: 0.3,
    },
    btnLabelFlex: {
      flexShrink: 1,
      minWidth: 0,
    },
    btnLabelWrap: {
      flexShrink: 1,
      minWidth: 0,
      includeFontPadding: false,
    },
    bulkBtn: {
      height: 50,
      borderRadius: 25,
      backgroundColor: pillBg,
      borderWidth: 1,
      borderColor: accentColor,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 8,
      elevation: 6,
    },
    bulkContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    bulkCostText: {
      fontFamily: 'Fredoka_600SemiBold',
      fontSize: 17,
      color: '#2592AB',
    },
    bulkLabelText: {
      fontFamily: 'Fredoka_600SemiBold',
      fontSize: 17,
      color: pillTextColor,
    },
  });
}
