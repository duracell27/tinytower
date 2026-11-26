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
import { useAppTheme } from '../hooks/useAppTheme';
import { useGameStore } from '../stores/gameStore';
import { getBusinessmanTaskProgress } from '../../shared/config/businessmanTaskConfig';

const BUSINESSMAN_IMAGE = require('../../assets/img/lift/businessman.png');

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

  const badgeLabel = isDone
    ? '✓'
    : `${bmProgress - businessmanTask.progressAtStart}/${businessmanTask.threshold}`;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.fab,
        {
          bottom: (Platform.OS === 'android' ? 84 + bottomInset : 96) + slot * 62,
          backgroundColor: theme.surface,
          borderColor: theme.isDark ? theme.divider : 'rgba(255,255,255,0.9)',
        },
        pressed && { opacity: 0.82 },
      ]}
    >
      <Image source={BUSINESSMAN_IMAGE} style={styles.icon} contentFit="contain" />
      <Animated.View style={[styles.fabBadge, { borderColor: theme.surface }, badgeAnimStyle]}>
        <LocaleText style={styles.badgeText}>{badgeLabel}</LocaleText>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 96, // overridden by inline style
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  icon: { width: 32, height: 32 },
  fabBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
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
