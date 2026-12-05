import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import LocaleText from './LocaleText';
import { formatNum } from '../utils/format';
import type { QuickActionMode, FloorActionInfo } from '../utils/quickAction';
import { useAppTheme } from '../hooks/useAppTheme';

interface Props {
  floorId: number;
  floorName: string;
  mode: QuickActionMode;
  info: FloorActionInfo | null;
}

function summaryText(mode: QuickActionMode, info: FloorActionInfo | null): string {
  if (!info) return '';
  switch (info.mode) {
    case 'collect': return `$${formatNum(info.totalCoins)}`;
    case 'list':    return info.count === 1 ? 'до викладки' : `${info.count} шт`;
    case 'buy':     return `$${formatNum(info.buyCost)}`;
    case 'speedup': return `💎${info.gemCost}`;
    case 'hire':    return 'потрібен робітник';
  }
}

const MODE_CHIP_COLOR: Record<QuickActionMode, string> = {
  collect: '#72C24F',
  list:    '#F2AC40',
  buy:     '#4A90D9',
  speedup: '#A855F7',
  hire:    '#C9637E',
};

export default function QuickActionFloorRow({ floorId, floorName, mode, info }: Props) {
  const theme = useAppTheme();
  const styles = getStyles(theme);
  const chipColor = MODE_CHIP_COLOR[mode];
  const summary = summaryText(mode, info);

  return (
    <View style={styles.row}>
      <View style={[styles.badge, { borderColor: chipColor }]}>
        <LocaleText style={[styles.badgeText, { color: chipColor }]}>{floorId}</LocaleText>
      </View>
      <LocaleText style={styles.name} numberOfLines={1}>{floorName}</LocaleText>
      {summary !== '' && (
        <View style={[styles.chip, { backgroundColor: chipColor }]}>
          <LocaleText style={styles.chipText}>{summary}</LocaleText>
        </View>
      )}
    </View>
  );
}

function getStyles(theme: ReturnType<typeof useAppTheme>) {
  return StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.surface,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 10,
      shadowColor: 'rgba(60,80,45,1)',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.10,
      shadowRadius: 8,
      elevation: 3,
    },
    badge: {
      width: 28,
      height: 28,
      borderRadius: 8,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: {
      fontFamily: 'Fredoka_700Bold',
      fontSize: 13,
    },
    name: {
      flex: 1,
      fontFamily: 'Fredoka_600SemiBold',
      fontSize: 15,
      color: theme.isDark ? '#DDE8D8' : '#2A3040',
    },
    chip: {
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    chipText: {
      fontFamily: 'Fredoka_600SemiBold',
      fontSize: 12,
      color: '#fff',
    },
  });
}
