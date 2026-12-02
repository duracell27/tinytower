import React, { useCallback } from 'react';
import { View, Pressable, StyleSheet, Modal, Dimensions } from 'react-native';
import LocaleText from './LocaleText';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, Easing,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../stores/gameStore';
import { useOnboardingStore } from '../stores/onboardingStore';
import { formatNum } from '../utils/format';
import { useAppTheme } from '../hooks/useAppTheme';
import { useModalBreadcrumb } from '../hooks/useModalBreadcrumb';
import { useModalQueue } from '../hooks/useModalQueue';
import type { BusinessmanTaskReward } from '../../shared/types';

const { width: SCREEN_W } = Dimensions.get('window');

const BUSINESSMAN_IMAGE = require('../../assets/img/lift/businessman.png');
const COIN_ICON    = require('../../assets/img/coin.png');
const DIAMOND_ICON = require('../../assets/img/diamond.png');
const MARKETING_ICON = require('../../assets/img/MarketingIcon.png');
const PR_ICON = require('../../assets/img/PRIcon.png');
const XP_ICON = require('../../assets/img/xpIcon.png');

const TOKEN_ICONS: Record<string, ReturnType<typeof require>> = {
  green:  require('../../assets/img/tokens/tokenGreen.png'),
  blue:   require('../../assets/img/tokens/tokenBlue.png'),
  yellow: require('../../assets/img/tokens/tokenYellow.png'),
  purple: require('../../assets/img/tokens/tokenViolet.png'),
  red:    require('../../assets/img/tokens/tokenRed.png'),
};
const TOKEN_COLORS: Record<string, string> = {
  green: '#3FA535', blue: '#3376E5', yellow: '#E5A72E', purple: '#9A6FD0', red: '#E05A4A',
};
const MATERIAL_ICONS: Record<string, ReturnType<typeof require>> = {
  briks:  require('../../assets/img/tools/briks.png'),
  glass:  require('../../assets/img/tools/glass.png'),
  nails:  require('../../assets/img/tools/nails.png'),
  screw:  require('../../assets/img/tools/screw.png'),
  wood:   require('../../assets/img/tools/wood.png'),
  cement: require('../../assets/img/tools/cement.png'),
};

function RewardChip({ reward }: { reward: BusinessmanTaskReward }) {
  const { t } = useTranslation('lobby');
  const { t: tContent } = useTranslation('gameContent');
  const theme = useAppTheme();

  let icon: ReturnType<typeof require>;
  let text: string;
  let textColor: string;

  if (reward.type === 'coins') {
    icon = COIN_ICON;
    text = `+${formatNum(reward.amount)}`;
    textColor = '#C28A22';
  } else if (reward.type === 'gems') {
    icon = DIAMOND_ICON;
    text = `+${reward.amount}`;
    textColor = '#2592AB';
  } else if (reward.type === 'coinBoost') {
    icon = MARKETING_ICON;
    text = t('businessmanTask.rewards.coinBoost');
    textColor = '#C28A22';
  } else if (reward.type === 'xpBoost') {
    icon = PR_ICON;
    text = t('businessmanTask.rewards.xpBoost');
    textColor = '#7B5EA8';
  } else if (reward.type === 'xp') {
    icon = XP_ICON;
    text = t('businessmanTask.rewards.xp');
    textColor = '#5A9A3A';
  } else if (reward.type === 'material') {
    icon = MATERIAL_ICONS[reward.tool] ?? MATERIAL_ICONS.briks;
    text = `${reward.count}× ${t(`tools.${reward.tool}`)}`;
    textColor = '#7A6050';
  } else {
    // token
    icon = TOKEN_ICONS[reward.color] ?? TOKEN_ICONS.green;
    text = `${reward.count}× ${tContent(`tokenColors.${reward.color}`)}`;
    textColor = TOKEN_COLORS[reward.color] ?? '#3FA535';
  }

  return (
    <View style={[chipStyles.chip, { backgroundColor: theme.surface }]}>
      <Image source={icon} style={chipStyles.icon} contentFit="contain" />
      <LocaleText style={[chipStyles.text, { color: textColor }]}>{text}</LocaleText>
    </View>
  );
}

const chipStyles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    shadowColor: 'rgba(100,70,0,0.25)',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 1,
    shadowRadius: 4,
    elevation: 2,
  },
  icon: { width: 20, height: 20 },
  text: { fontFamily: 'Fredoka_700Bold', fontSize: 17 },
});

export default function BusinessmanTaskRewardModal() {
  const { t } = useTranslation('lobby');
  const theme = useAppTheme();
  const { isDark } = theme;

  const reward = useGameStore((s) => s.pendingBusinessmanReward);
  const clear  = useGameStore((s) => s.clearBusinessmanReward);
  const activeSheetCount = useGameStore((s) => s.activeSheetCount);
  const isOnboarding = useOnboardingStore((s) => s.isActive);

  const scale = useSharedValue(0.6);
  const cardStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const runIn = useCallback(() => {
    scale.value = 0.6;
    scale.value = withTiming(1, { duration: 300, easing: Easing.out(Easing.cubic) });
  }, [scale]);

  const isQueued = useModalQueue('BusinessmanReward', !!reward && !isOnboarding);
  const visible = isQueued && activeSheetCount === 0;
  useModalBreadcrumb('BusinessmanReward', visible);
  if (!visible || !reward) return null;

  const taskText = t(`businessmanTask.types.${reward.taskType}`, { n: reward.threshold });

  return (
    <Modal visible transparent animationType="none" onRequestClose={clear} onShow={runIn}>
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={clear} />

        <Animated.View style={[styles.card, cardStyle]}>
          <LinearGradient
            colors={isDark ? ['#2B2010', '#1E1608'] : ['#FDF6E3', '#FBE9A0']}
            style={styles.cardInner}
          >
            <View style={styles.avatarWrap}>
              <LinearGradient colors={['#F6C642', '#E5A41C']} style={styles.avatarRing}>
                <Image source={BUSINESSMAN_IMAGE} style={styles.avatar} contentFit="contain" />
              </LinearGradient>
            </View>

            <LocaleText style={[styles.title, { color: isDark ? '#F5D060' : '#8B6000' }]}>
              {t('businessmanTask.rewardTitle')}
            </LocaleText>

            <LocaleText style={[styles.subtitle, { color: isDark ? '#C8AA50' : '#7A5A00' }]} numberOfLines={2}>
              {taskText}
            </LocaleText>

            <RewardChip reward={reward.reward} />

            <Pressable
              onPress={clear}
              style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]}
            >
              <LinearGradient colors={['#F6C642', '#D4A012']} style={styles.btnGradient}>
                <LocaleText style={styles.btnText}>{t('businessmanTask.rewardDismiss')}</LocaleText>
              </LinearGradient>
              <View style={styles.btnShadow} />
            </Pressable>
          </LinearGradient>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: SCREEN_W * 0.78,
    borderRadius: 28,
    overflow: 'hidden',
    shadowColor: 'rgba(180,120,0,0.6)',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.3,
    shadowRadius: 28,
    elevation: 14,
  },
  cardInner: {
    alignItems: 'center',
    paddingTop: 28,
    paddingBottom: 24,
    paddingHorizontal: 24,
    gap: 10,
  },
  avatarWrap: {
    marginBottom: 2,
  },
  avatarRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: { width: 52, height: 52 },
  title: {
    fontFamily: 'Fredoka_700Bold',
    fontSize: 24,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: 'Nunito_600SemiBold',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 2,
    lineHeight: 20,
  },
  btn: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    marginTop: 6,
  },
  btnGradient: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    zIndex: 1,
  },
  btnText: {
    fontFamily: 'Fredoka_700Bold',
    fontSize: 18,
    color: '#fff',
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  btnShadow: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: 'rgba(100,60,0,0.3)',
  },
});
