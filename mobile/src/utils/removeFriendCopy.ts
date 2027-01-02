/** The words for ending a friendship. The website says the same
 *  (client/src/components/friends/RemoveFriendDialog.tsx). */
export const removeFriendTitle = (username: string) => `Remove ${username} as a friend?`;
export const REMOVE_FRIEND_BODY =
  'You’ll both disappear from each other’s friends list. They won’t get a notification. Your chat stays.';
export const REMOVE_FRIEND_AFTER = 'After this, only you can send a new friend request.';
export const removeFriendFailed = (username: string) =>
  `Couldn’t remove ${username}. Check your connection and try again.`;
export const removedFriend = (username: string) => `${username} is no longer on your friends list.`;
/** Under the greyed-out "Add friend". */
export const onlyTheyCanAsk = (username?: string) => `Only ${username || 'they'} can send a request.`;
