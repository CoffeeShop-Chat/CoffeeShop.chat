import React, {useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import {initialOf, stampTint, STAMP_INITIAL_COLOR} from '@/theme/duelTokens';
import {resolveAvatarUrl} from '@/utils/avatarUrl';

type Props = {
  name: string;
  avatarUrl?: string | null;
  size: number;
  radius: number;
  isBot?: boolean;
};

/**
 * Card avatar tile: renders the server avatar (via resolveAvatarUrl → PNG) and
 * degrades to a stamp-tinted square with a white initial — a tile is never a
 * blank primary-colored box (the pre-fix failure mode). A changed avatarUrl
 * automatically retries the new image (failure is remembered per-uri, not forever).
 */
export default function AvatarTile({name, avatarUrl, size, radius, isBot}: Props) {
  const theme = useAppTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = resolveAvatarUrl(avatarUrl);
  const failed = failedUri !== null && failedUri === uri;

  if (!uri || failed) {
    return (
      <View
        style={[
          styles.fallback,
          {width: size, height: size, borderRadius: radius, backgroundColor: stampTint(name, isBot, theme)},
        ]}>
        <Text style={[styles.initial, {fontSize: Math.round(size * 0.42)}]}>
          {initialOf(name)}
        </Text>
      </View>
    );
  }

  return (
    <Image
      source={{uri}}
      onError={() => setFailedUri(uri)}
      style={{width: size, height: size, borderRadius: radius}}
    />
  );
}

const styles = StyleSheet.create({
  fallback: {alignItems: 'center', justifyContent: 'center'},
  initial: {color: STAMP_INITIAL_COLOR, fontFamily: 'BricolageGrotesque_600SemiBold'},
});
