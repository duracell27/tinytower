import React, { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LocaleText from './LocaleText';
import { Image } from 'expo-image';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { useAppTheme } from '../hooks/useAppTheme';
import { useGameStore } from '../stores/gameStore';
import { getBusinessmanTaskProgress } from '../../shared/config/businessmanTaskConfig';

const BUSINESSMAN_IMAGE = require('../../assets/img/lift/businessman.png');

const BTN = 54;
const WRAP = 58;
const STROKE = 3;
const CX = WRAP / 2;
const R = 25;
const CIRCUMFERENCE = 2 * Math.PI * R;

interface Props {
  slot: number;
  onPress: () => void;
}

export default function BusinessmanTaskFAB({ slot, onPress }: Props) {
  const theme = useAppTheme();
  const { bottom: bottomInset } = useSafeAreaInsets();

  const businessmanTask = useGameStore((s) => s.businessmanTask);
  const dailyTasks = useGameStore((s) => s.dailyTasks);

  const bmProgress =
    businessmanTask?.status === 'active'
      ? getBusinessmanTaskProgress({ dailyTasks }, businessmanTask.taskType)
      : 0;
  const isDone =
    businessmanTask?.status === 'active' &&
    bmProgress - businessmanTask.progressAtStart >= businessmanTask.threshold;

  const ratio =
    businessmanTask?.status === 'active'
      ? Math.min(1, (bmProgress - businessmanTask.progressAtStart) / businessmanTask.threshold)
      : 0;

  const badgeScale = useSharedValue(1);

  useEffect(() => {
    if (isDone) {
      badgeScale.value = withRepeat(
        withSequence(
          withTiming(1.15, { duration: 300 }),
          withTiming(1, { duration: 300 }),
        ),
        -1,
      );
    } else {
      badgeScale.value = withTiming(1, { duration: 150 });
    }
  }, [isDone]);

  const badgeAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: badgeScale.value }],
  }));

  if (!businessmanTask || businessmanTask.status !== 'active') return null;

  const FAB_BASE = Platform.OS === 'android' ? 84 + bottomInset : 96;
  const bottomPos = FAB_BASE + slot * 62;

  const ringColor = isDone ? '#3FA535' : '#E8A820';
  const filledLength = CIRCUMFERENCE * ratio;

  return (
    <View style={[styles.wrapper, { bottom: bottomPos }]}>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onPress();
        }}
        style={({ pressed }) => [
          styles.fab,
          {
            backgroundColor: theme.surface,
            borderColor: theme.isDark ? theme.divider : 'rgba(255,255,255,0.9)',
          },
          pressed && { opacity: 0.82 },
        ]}
      >
        <Image source={BUSINESSMAN_IMAGE} style={styles.icon} contentFit="contain" />
      </Pressable>

      <Svg width={WRAP} height={WRAP} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Circle cx={CX} cy={CX} r={R} stroke="rgba(0,0,0,0.12)" strokeWidth={STROKE} fill="none" />
        {ratio > 0 && ratio < 1 && (
          <Circle
            cx={CX} cy={CX} r={R}
            stroke={ringColor}
            strokeWidth={STROKE}
            fill="none"
            strokeDasharray={[filledLength, CIRCUMFERENCE - filledLength]}
            strokeLinecap="round"
            rotation={-90}
            origin={`${CX}, ${CX}`}
          />
        )}
        {ratio >= 1 && (
          <Circle cx={CX} cy={CX} r={R} stroke={ringColor} strokeWidth={STROKE} fill="none" />
        )}
      </Svg>

      {isDone && (
        <Animated.View style={[styles.fabBadge, { borderColor: theme.surface }, badgeAnimStyle]} pointerEvents="none">
          <LocaleText style={styles.badgeText}>✓</LocaleText>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 16 - (WRAP - BTN) / 2,
    width: WRAP,
    height: WRAP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fab: {
    width: BTN,
    height: BTN,
    borderRadius: BTN / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 6,
  },
  icon: { width: 32, height: 32 },
  fabBadge: {
    position: 'absolute',
    top: -4,
    right: 2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#3FA535',
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  badgeText: {
    fontFamily: 'Fredoka_700Bold',
    fontSize: 11,
    color: '#fff',
    lineHeight: 13,
  },
});
