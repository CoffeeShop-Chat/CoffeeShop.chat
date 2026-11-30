import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import {CommonActions} from '@react-navigation/native';
import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {useAppTheme} from '@/theme/cafeQuotidien';

/**
 * Café Quotidien bottom tab bar (design sheet §0). Custom rather than Paper's
 * BottomNavigation so the crema active tint, hairline, top indicator and badge
 * dots are exact. Drop-in for Tab.Navigator's `tabBar` prop: consumes the
 * standard state/descriptors/navigation contract, including
 * `options.tabBarBadge` for the notification dot.
 */
export default function CafeTabBar({state, descriptors, navigation, insets}: BottomTabBarProps) {
  const theme = useAppTheme();

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.outline,
          // Sheet §0: "height 56 + safe-area". Total = 56 content row + the
          // bottom inset padded below it, so the row never clips on inset devices.
          height: 56 + insets.bottom,
          paddingBottom: insets.bottom,
        },
      ]}>
      {state.routes.map((route, index) => {
        const {options} = descriptors[route.key];
        const focused = state.index === index;
        const label =
          typeof options.tabBarLabel === 'string' ? options.tabBarLabel : route.name;
        const color = focused ? theme.colors.cremaText : theme.colors.onSurfaceVariant;

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            // Stock BottomTabBar navigate form: dispatch a NAVIGATE action
            // scoped to this navigator (target: state.key), rather than the
            // ambient navigation.navigate helper.
            navigation.dispatch({
              ...CommonActions.navigate(route),
              target: state.key,
            });
          }
        };

        const onLongPress = () => {
          navigation.emit({
            type: 'tabLongPress',
            target: route.key,
          });
        };

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{selected: focused}}
            accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
            onPress={onPress}
            onLongPress={onLongPress}
            style={styles.tab}>
            {focused && (
              <View style={[styles.indicator, {backgroundColor: theme.colors.primary}]} />
            )}
            <View style={styles.iconWrap}>
              {options.tabBarIcon?.({focused, color, size: 20})}
              {options.tabBarBadge != null && options.tabBarBadge !== 0 && (
                <View
                  testID="cafe-tab-badge"
                  style={[
                    styles.badgeDot,
                    {backgroundColor: theme.colors.primary, borderColor: theme.colors.surface},
                  ]}
                />
              )}
            </View>
            {/* Mono micro-label per the sheet — labelSmall carries the JetBrainsMono
                family (see theme fonts map), the same idiom the Eyebrow primitive uses. */}
            <Text variant="labelSmall" style={[styles.label, {color}]}>
              {label.toUpperCase()}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    left: '30%',
    right: '30%',
    height: 2,
  },
  iconWrap: {
    // Room for the badge dot to sit top-right of the icon.
    padding: 2,
  },
  badgeDot: {
    // Sheet §0: 7px `primary` circle + a 2px `surface` ring = 11px total.
    // Offsets shifted -2px each axis from the old 7px dot so the centre stays put.
    position: 'absolute',
    top: -2,
    right: -4,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
  },
  label: {
    fontSize: 9,
    letterSpacing: 1.4,
    marginTop: 2,
  },
});
