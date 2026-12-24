/**
 * How to open one chat from outside the Chats tab's stack:
 * `navigation.navigate('Chats', chatInChatsTab(userId, username))`.
 *
 * A chat is a screen of the Chats tab's own stack, above the conversation list.
 * When it is opened from another tab before the Chats tab has ever been shown,
 * React Navigation makes the named screen that stack's FIRST screen unless
 * `initial: false` is passed. The list was then never underneath: Back left for
 * the other tab, and the Chats tab showed that one chat with no way to reach
 * the list for the rest of the session (found on a Pixel, 2026-12-25).
 */
export function chatInChatsTab(userId: string, username: string) {
  return {
    screen: 'Chat',
    params: {userId, username},
    initial: false,
  } as const;
}
