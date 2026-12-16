import React, { useMemo } from 'react';
import { View, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { useSubscription } from '../../context/SubscriptionStore';
import { Card } from '../ui/Card';
import { RookaMark } from '../ui/RookaPoints';
import { ScalePressable } from '../ui/ScalePressable';

interface RookaPlusComparisonCardProps {
  tier?: string | null;
  isPaidTier: boolean;
}

interface ComparisonRow {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  freeText: string;
  plusText: string;
  highlightPlus?: boolean;
}

export const RookaPlusComparisonCard: React.FC<RookaPlusComparisonCardProps> = ({
  tier,
  isPaidTier,
}) => {
  const theme = useTheme();
  const { t } = useLanguage();
  const { presentPaywall, presentCustomerCenter, packages, offerOffering } = useSubscription();

  const priceLine = useMemo(() => {
    const activePackages = offerOffering?.availablePackages;
    const offerMonthly =
      offerOffering?.monthly ||
      activePackages?.find(
        (p) => p.packageType === 'MONTHLY' || p.identifier.toLowerCase().includes('monthly'),
      ) ||
      null;
    const offerYearly =
      offerOffering?.annual ||
      activePackages?.find(
        (p) =>
          p.packageType === 'ANNUAL' ||
          p.identifier.toLowerCase().includes('yearly') ||
          p.identifier.toLowerCase().includes('annual'),
      ) ||
      null;

    const monthlyPrice = offerMonthly?.product?.priceString || packages.monthly?.product?.priceString || null;
    const yearlyPrice = offerYearly?.product?.priceString || packages.yearly?.product?.priceString || null;

    if (monthlyPrice && yearlyPrice) {
      return t('membership.priceFormat', { monthly: monthlyPrice, yearly: yearlyPrice });
    }
    if (monthlyPrice) {
      return t('membership.priceMonthlyOnly', { monthly: monthlyPrice });
    }
    return null;
  }, [offerOffering, packages.monthly, packages.yearly, t]);

  if (tier === 'admin') {
    return null;
  }

  if (isPaidTier) {
    return (
      <>
        <Text className="text-theme-muted font-bold text-xs -mb-3 ml-1 uppercase tracking-wider">
          {t('membership.activePlanSection')}
        </Text>
        <Card className="p-4">
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-2 flex-1 mr-3">
              <View className="w-8 h-8 rounded-full bg-theme-accent/15 items-center justify-center">
                <RookaMark size={15} color={theme.tint} />
              </View>
              <View className="flex-1">
                <View className="flex-row items-center gap-2">
                  <Text className="text-theme-text font-bold text-sm font-rajdhani">
                    {t('membership.activePlanTitle')}
                  </Text>
                  <View className="w-2 h-2 rounded-full bg-emerald-500" />
                </View>
              </View>
            </View>
            <ScalePressable
              onPress={() => {
                presentCustomerCenter().catch(() => {});
              }}
              activeScale={0.96}
              haptic="selection"
              className="px-3 py-1.5 bg-theme-accent/15 rounded-full"
            >
              <Text className="text-xs font-bold text-theme-accent font-rajdhani">
                {t('membership.ctaManage')}
              </Text>
            </ScalePressable>
          </View>
          <Text className="text-xs text-theme-muted leading-4 mt-2.5">
            {t('membership.activePlanBody')}
          </Text>
        </Card>
      </>
    );
  }

  const rows: ComparisonRow[] = [
    {
      key: 'chat',
      icon: 'chatbubble-ellipses-outline',
      label: t('membership.rowChatLabel'),
      freeText: t('membership.rowChatFree'),
      plusText: t('membership.rowChatPlus'),
      highlightPlus: true,
    },
    {
      key: 'builder',
      icon: 'create-outline',
      label: t('membership.rowBuilderLabel'),
      freeText: t('membership.rowBuilderFree'),
      plusText: t('membership.rowBuilderPlus'),
    },
    {
      key: 'fueling',
      icon: 'nutrition-outline',
      label: t('membership.rowFuelingLabel'),
      freeText: t('membership.rowFuelingFree'),
      plusText: t('membership.rowFuelingPlus'),
    },
    {
      key: 'leaderboard',
      icon: 'podium-outline',
      label: t('membership.rowLeaderboardLabel'),
      freeText: t('membership.rowLeaderboardFree'),
      plusText: t('membership.rowLeaderboardPlus'),
    },
    {
      key: 'artwork',
      icon: 'image-outline',
      label: t('membership.rowArtworkLabel'),
      freeText: t('membership.rowArtworkFree'),
      plusText: t('membership.rowArtworkPlus'),
    },
    {
      key: 'strava',
      icon: 'options-outline',
      label: t('membership.rowStravaLabel'),
      freeText: t('membership.rowStravaFree'),
      plusText: t('membership.rowStravaPlus'),
    },
  ];

  return (
    <>
      <Text className="text-theme-muted font-bold text-xs -mb-3 ml-1 uppercase tracking-wider">
        {t('membership.sectionTitle')}
      </Text>
      <Card className="p-4">
        {/* Card Header */}
        <View className="mb-3">
          <View className="flex-row items-center gap-2">
            <RookaMark size={16} color={theme.tint} />
            <Text className="text-theme-text font-bold text-base font-rajdhani">
              {t('membership.cardTitle')}
            </Text>
          </View>
          <Text className="text-xs text-theme-muted mt-1 leading-4">
            {t('membership.cardSubtitle')}
          </Text>
        </View>

        {/* Column Headers */}
        <View className="flex-row items-center pb-2 border-b border-theme-border/50">
          <Text className="flex-1 text-[10px] font-bold text-theme-muted uppercase tracking-wider">
            {t('membership.colFeature')}
          </Text>
          <View className="w-[68px] items-center">
            <Text className="text-[10px] font-bold text-theme-muted uppercase tracking-wider" numberOfLines={1}>
              {t('membership.colFree')}
            </Text>
          </View>
          <View className="w-[84px] items-center flex-row justify-center gap-1">
            <RookaMark size={10} color={theme.tint} />
            <Text className="text-[11px] font-bold text-theme-accent font-rajdhani" numberOfLines={1}>
              {t('membership.colPlus')}
            </Text>
          </View>
        </View>

        {/* Feature Comparison Rows */}
        <View>
          {rows.map((row, idx) => (
            <View
              key={row.key}
              className={`flex-row items-center py-2.5 ${
                idx < rows.length - 1 ? 'border-b border-theme-border/30' : ''
              }`}
            >
              <View className="flex-1 flex-row items-center pr-2 gap-2">
                <Ionicons name={row.icon} size={15} color={theme.textSecondary} />
                <Text className="flex-1 text-xs font-medium text-theme-text leading-4">
                  {row.label}
                </Text>
              </View>
              <View className="w-[68px] items-center justify-center px-1">
                <Text className="text-[11px] text-theme-muted text-center" numberOfLines={2}>
                  {row.freeText}
                </Text>
              </View>
              <View className="w-[84px] items-center justify-center">
                <View
                  className={`px-2 py-1 rounded-lg w-full items-center justify-center ${
                    row.highlightPlus ? 'bg-theme-accent/20' : 'bg-theme-accent/10'
                  }`}
                >
                  <Text
                    className="text-[11px] font-bold text-theme-accent text-center font-rajdhani"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {row.plusText}
                  </Text>
                </View>
              </View>
            </View>
          ))}
        </View>

        {/* Localized Store Price (if loaded from RevenueCat) + 1-Tap Paywall CTA */}
        <View className="mt-3.5 pt-3 border-t border-theme-border/40 gap-y-2.5">
          {priceLine ? (
            <Text className="text-xs text-theme-muted text-center font-medium tabular-nums">
              {priceLine}
            </Text>
          ) : null}
          <ScalePressable
            onPress={() => {
              presentPaywall('profile').catch(() => {});
            }}
            activeScale={0.97}
            haptic="medium"
            className="min-h-[44px] py-3 px-4 bg-theme-accent-strong rounded-button flex-row items-center justify-center gap-2"
          >
            <Ionicons name="sparkles" size={16} color="#FFFFFF" />
            <Text className="text-white font-bold text-sm font-rajdhani">
              {t('membership.ctaUpgrade')}
            </Text>
          </ScalePressable>
        </View>
      </Card>
    </>
  );
};

export default RookaPlusComparisonCard;
