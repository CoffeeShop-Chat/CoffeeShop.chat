export const features = {
  registrations: "Registrations and email linking",
  conversations: "New conversations",
  posts: "New posts",
  comments: "New comments",
  friendRequests: "Friend requests",
} as const;

export type Feature = keyof typeof features;
export const pauseMinutes = [0, 15, 60, 360, 1440] as const;
export type Pause = { feature: Feature; until: string | null };

