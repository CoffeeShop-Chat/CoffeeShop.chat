import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import {useAppTheme} from '@/theme/cafeQuotidien';
import AvatarTile from '@components/AvatarTile';
import {isBot} from '@utils/botUtils';
import {botLine, headerLabel, headerLine, isOnlineNow, type ChatPersonFacts} from '@utils/chatPerson';

// The chat window's header: who you are talking to. Avatar, name with the
// online dot, and one line (age range · gender · match), all one button that
// opens the person's card. A bot shows its stamp and what it does; no card.
// Until the card has loaded it shows the avatar and the name alone.
type Props = {
  username: string;
  avatarUrl?: string | null;
  /** The person's card, once loaded. */
  person?: (ChatPersonFacts & {avatarUrl?: string | null}) | null;
  onPress?: () => void;
};

export function ChatPersonHeader({username, avatarUrl, person, onPress}: Props) {
  const theme = useAppTheme();
  const bot = isBot(username);
  const line = bot ? botLine(username) : person ? headerLine(person) : '';
  const online = !bot && isOnlineNow(person?.lastActive);
  const body = (
    <>
      <View>
        <AvatarTile
          name={username}
          avatarUrl={person?.avatarUrl ?? avatarUrl ?? null}
          size={40}
          radius={12}
          isBot={bot}
        />
        {online && (
          <View
            testID="chat-header-online"
            style={[styles.dot, {backgroundColor: theme.colors.success, borderColor: theme.colors.surface}]}
          />
        )}
      </View>
      <View style={styles.words}>
        <View style={styles.nameRow}>
          <Text
            variant="headlineMedium"
            numberOfLines={1}
            testID="chat-header-name"
            style={[styles.name, {color: theme.colors.onSurface}]}>
            {username}
          </Text>
          {bot && (
            <Text
              variant="labelSmall"
              testID="chat-header-bot"
              style={[styles.stamp, {color: theme.colors.cremaText, borderColor: theme.colors.cremaText}]}>
              BOT
            </Text>
          )}
        </View>
        {!!line && (
          <Text
            variant="bodySmall"
            numberOfLines={1}
            testID="chat-header-line"
            style={{color: theme.colors.onSurfaceVariant}}>
            {line}
          </Text>
        )}
      </View>
    </>
  );

  // A bot has no card, and nothing to open before a person's card has loaded.
  if (bot || !person || !onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={bot ? `${username}, a bot` : username}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      testID="chat-header-person"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={headerLabel(person)}
      style={styles.row}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48},
  words: {flex: 1, minWidth: 0, gap: 1},
  nameRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  name: {flexShrink: 1, fontSize: 16, lineHeight: 20},
  stamp: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    fontSize: 9,
    lineHeight: 12,
    letterSpacing: 1,
  },
  dot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
});
