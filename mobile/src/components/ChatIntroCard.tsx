import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useAppTheme} from '@/theme/cafeQuotidien';
import AvatarTile from '@components/AvatarTile';
import {MatchPercentage} from '@components/MatchPercentage';
import {cardWhere, introHint, ratingText} from '@utils/chatPerson';
import type {PersonCard} from '@services/personCardApi';

// What a new conversation opens with: the person's whole card in the middle of
// the screen, so the first thing you see is who this is. The same facts as the
// Discover card; the interests you share are marked.
export function ChatIntroCard({person}: {person: PersonCard}) {
  const theme = useAppTheme();
  const shared = new Set(person.sharedInterests ?? []);
  const interests = Array.from(new Set(person.interests ?? [])).slice(0, 6);
  return (
    <View
      testID="chat-intro-card"
      style={[styles.card, {backgroundColor: theme.colors.surface, borderColor: theme.colors.outline}]}>
      <AvatarTile name={person.username} avatarUrl={person.avatarUrl} size={72} radius={20} isBot={false} />
      <Text variant="headlineMedium" numberOfLines={1} style={[styles.name, {color: theme.colors.onSurface}]}>
        {person.username}
      </Text>
      {!!cardWhere(person) && (
        <Text variant="bodySmall" testID="chat-intro-where" style={{color: theme.colors.onSurfaceVariant}}>
          {cardWhere(person)}
        </Text>
      )}
      <View style={styles.rating}>
        <Icon name="star" size={14} color={theme.colors.cremaText} />
        <Text variant="bodySmall" style={{color: theme.colors.onSurfaceVariant}}>
          {ratingText(person)}
        </Text>
      </View>
      {typeof person.matchPercentage === 'number' && (
        <View style={styles.match}>
          <MatchPercentage percentage={person.matchPercentage} size="small" />
        </View>
      )}
      {!!person.bio && (
        <Text variant="bodyMedium" testID="chat-intro-bio" style={[styles.bio, {color: theme.colors.onSurface}]}>
          {person.bio}
        </Text>
      )}
      {interests.length > 0 && (
        <View style={styles.chips}>
          {interests.map(interest => (
            <View
              key={interest}
              testID={shared.has(interest) ? 'chat-intro-shared' : 'chat-intro-interest'}
              style={[styles.chip, {borderColor: shared.has(interest) ? theme.colors.cremaText : theme.colors.outline}]}>
              <Text
                variant="labelSmall"
                style={{color: shared.has(interest) ? theme.colors.cremaText : theme.colors.onSurface}}>
                {interest}
              </Text>
            </View>
          ))}
        </View>
      )}
      <Text variant="labelSmall" testID="chat-intro-hint" style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
        {introHint(person)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    paddingVertical: 20,
    paddingHorizontal: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
  },
  name: {fontSize: 20, lineHeight: 26},
  rating: {flexDirection: 'row', alignItems: 'center', gap: 6},
  match: {alignSelf: 'stretch', alignItems: 'center'},
  bio: {textAlign: 'center'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6},
  chip: {borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 4},
  hint: {marginTop: 4, textAlign: 'center', textTransform: 'uppercase'},
});
