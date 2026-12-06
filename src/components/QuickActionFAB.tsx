import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LocaleText from './LocaleText';
import { Image } from 'expo-image';
import type { QuickActionMode } from '../utils/quickAction';
import { useAppTheme } from '../hooks/useAppTheme';

interface Props {
  availableMode: QuickActionMode | null;
  activeMode: QuickActionMode | null;
  count: number;
  onPress: () => void;
}

const MODE_META: Record<QuickActionMode, {
  icon: ReturnType<typeof require>;
  glow: string;
  iconSize?: number;
}> = {
  collect: { icon: require('../../assets/img/quicActions/collect.png'),    glow: '#F5C842' },
  list:    { icon: require('../../assets/img/quicActions/deliver.png'),    glow: '#F07A3A' },
  buy:     { icon: require('../../assets/img/quicActions/buy.png'),        glow: '#4A90D9' },
  speedup: { icon: require('../../assets/img/quicActions/speedUp.png'),    glow: '#A855F7', iconSize: 36 },
  hire:    { icon: require('../../assets/img/quicActions/findWorker.png'), glow: '#D96E8A' },
};

export default function QuickActionFAB({ availableMode, activeMode, count, onPress }: Props) {
  const theme = useAppTheme();
  const { bottom: bottomInset } = useSafeAreaInsets();
  const styles = getStyles(theme, bottomInset);
  if (activeMode !== null) return null;
  if (availableMode === null) return null;

  const meta = MODE_META[availableMode];
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        {
          shadowColor: meta.glow,
          shadowOffset: { width: 0, height: 0 },
          shadowOpacity: pressed ? 0.5 : 0.95,
          shadowRadius: 16,
          elevation: 14,
        },
        pressed && { opacity: 0.82 },
      ]}
    >
      <Image source={meta.icon} style={[styles.icon, meta.iconSize ? { width: meta.iconSize, height: meta.iconSize } : undefined]} contentFit="contain" />
      {count > 0 && (
        <View style={[styles.badge, { backgroundColor: meta.glow }]}>
          <LocaleText style={styles.badgeText}>{count > 99 ? '99+' : count}</LocaleText>
        </View>
      )}
    </Pressable>
  );
}

function getStyles(theme: ReturnType<typeof useAppTheme>, bottomInset: number) {
  return StyleSheet.create({
    btn: {
      position: 'absolute',
      right: 16,
      bottom: Platform.OS === 'android' ? 84 + bottomInset : 96,
      width: 54,
      height: 54,
      borderRadius: 27,
      backgroundColor: theme.isDark ? theme.surface : '#F8F9FA',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.9)',
    },
    icon: {
      width: 28,
      height: 28,
    },
    badge: {
      position: 'absolute',
      top: -4,
      right: -4,
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: '#fff',
    },
    badgeText: {
      fontFamily: 'Fredoka_700Bold',
      fontSize: 11,
      color: '#fff',
      lineHeight: 13,
    },
  });
}
