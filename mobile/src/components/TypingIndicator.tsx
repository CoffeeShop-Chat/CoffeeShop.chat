import React, {useEffect, useRef} from 'react';
import {View, StyleSheet, Animated} from 'react-native';
import {Text, Surface, useTheme} from 'react-native-paper';

interface TypingIndicatorProps {
  username?: string;
}

export function TypingIndicator({username}: TypingIndicatorProps) {
  const theme = useTheme();

  // Animated values for each dot
  const dot1 = useRef(new Animated.Value(0)).current;
  const dot2 = useRef(new Animated.Value(0)).current;
  const dot3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // Create staggered animation for each dot
    const createDotAnimation = (
      animatedValue: Animated.Value,
      delay: number,
    ) => {
      return Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(animatedValue, {
            toValue: 1,
            duration: 400,
            useNativeDriver: true,
          }),
          Animated.timing(animatedValue, {
            toValue: 0,
            duration: 400,
            useNativeDriver: true,
          }),
        ]),
      );
    };

    // Start all animations
    const animations = Animated.parallel([
      createDotAnimation(dot1, 0),
      createDotAnimation(dot2, 150),
      createDotAnimation(dot3, 300),
    ]);

    animations.start();

    // Cleanup
    return () => {
      animations.stop();
    };
  }, [dot1, dot2, dot3]);

  // Interpolate opacity for each dot
  const dot1Opacity = dot1.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 1],
  });

  const dot2Opacity = dot2.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 1],
  });

  const dot3Opacity = dot3.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 1],
  });

  return (
    <View style={styles.container}>
      <Surface
        style={[
          styles.bubble,
          {backgroundColor: theme.colors.surfaceVariant},
        ]}
        elevation={1}>
        {username && (
          <Text
            style={[
              styles.username,
              {color: theme.colors.onSurfaceVariant},
            ]}>
            {username}
          </Text>
        )}
        <View style={styles.dotsContainer}>
          <Animated.View
            style={[
              styles.dot,
              {
                backgroundColor: theme.colors.onSurfaceVariant,
                opacity: dot1Opacity,
              },
            ]}
          />
          <Animated.View
            style={[
              styles.dot,
              {
                backgroundColor: theme.colors.onSurfaceVariant,
                opacity: dot2Opacity,
              },
            ]}
          />
          <Animated.View
            style={[
              styles.dot,
              {
                backgroundColor: theme.colors.onSurfaceVariant,
                opacity: dot3Opacity,
              },
            ]}
          />
        </View>
      </Surface>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    marginVertical: 4,
    marginHorizontal: 12,
    justifyContent: 'flex-start',
  },
  bubble: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    borderBottomLeftRadius: 4,
  },
  username: {
    fontSize: 11,
    marginBottom: 4,
    opacity: 0.7,
  },
  dotsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 20,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});

export default TypingIndicator;
