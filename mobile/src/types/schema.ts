/**
 * Mobile app type definitions
 * These mirror the server schema types without Drizzle ORM dependencies
 */

export interface User {
  locationVersion?: string;
  newAccountPostLimit?: number;
  id: string;
  username: string;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  profileImageUrl?: string | null;
  avatarUrl?: string | null;
  replitAuthId?: string | null;
  ageRange?: string | null;
  gender?: string | null;
  bio?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  district?: string | null;
  country?: string | null;
  city?: string | null;
  isRegistered?: boolean | null;
  lastActive?: Date | string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  averageRating?: number | null;
  ratingCount?: number | null;
}

export interface Message {
  safetyPrompt?: 'language' | 'threat' | 'boundary';
  id: string;
  senderId: string;
  receiverId: string;
  content: string;
  messageType?: 'text' | 'audio' | null; // 'text' | 'audio'
  audioData?: string | null; // Base64 encoded audio for voice messages
  audioDuration?: number | null; // Duration in seconds for voice messages
  isRead?: boolean | null;
  createdAt?: Date | string | null;
  /** The message this one answers, if any. */
  replyToId?: string | null;
  /** What to show of that message; built by the server. Absent on older servers. */
  replyTo?: MessageReplyPreview | null;
}

/** What a reply shows of the message it answers. */
export interface MessageReplyPreview {
  id: string;
  senderId: string;
  /** One line of the original, cut short; empty for a voice message. */
  preview: string;
  kind: 'text' | 'voice';
}

export interface Post {
  id: string;
  userId: string;
  content: string;
  latitude?: number | null;
  longitude?: number | null;
  createdAt?: Date | string | null;
  commentCount?: number | null;
}

export interface PostComment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
}

export interface UserInterest {
  id: string;
  userId: string;
  interest: string;
}

// Extended types for API responses
export interface UserWithInterests extends User {
  interests: string[];
  /** From a server older than `distanceBand`; do not show the number. */
  distance?: number | null;
  distanceBand?: 'under10' | 'under50' | 'under100' | 'over100' | null;
  /** People list: near the viewer, or added because few people are. */
  section?: 'nearby' | 'around';
  matchPercentage?: number;
}

export interface PostWithAuthor extends Post {
  author: User;
  distance?: number;
}

export interface MessageWithSender extends Message {
  sender: User;
}

export interface Conversation {
  otherUser: User;
  lastMessage: Message;
  unreadCount: number;
  distance?: number;
  isFavorite?: boolean;
}

export interface PostCommentWithAuthor extends PostComment {
  author: User;
}

// Constants
export const INTERESTS = [
  "Technology",
  "Sports",
  "Science",
  "Philosophy",
  "Politics",
  "Gaming",
  "Music",
  "Art",
  "Literature",
  "Movies",
  "Travel",
  "Food",
  "Fitness",
  "Photography",
  "Anime"
] as const;

export const AGE_RANGES = [
  "18-25",
  "26-35",
  "36-45",
  "46+",
  "Prefer not to say"
] as const;

export const GENDERS = [
  "Male",
  "Female",
  "Other",
  "Prefer not to say"
] as const;

export const LOCATIONS = {
  "United States": [
    "New York City",
    "Los Angeles",
    "Chicago",
    "San Francisco",
    "Boston",
    "Seattle",
    "Miami",
    "Austin",
    "Denver"
  ],
  "United Kingdom": [
    "London",
    "Manchester",
    "Edinburgh",
    "Birmingham"
  ],
  "India": [
    "Mumbai",
    "Delhi",
    "Bangalore",
    "Hyderabad",
    "Kolkata",
    "Chennai"
  ],
  "Canada": [
    "Toronto",
    "Vancouver",
    "Montreal",
    "Calgary"
  ],
  "Brazil": [
    "São Paulo",
    "Rio de Janeiro",
    "Brasília",
    "Salvador"
  ],
  "Mexico": [
    "Mexico City",
    "Guadalajara",
    "Monterrey"
  ],
  "Philippines": [
    "Metro Manila",
    "Cebu City",
    "Davao City",
    "Quezon City"
  ],
  "Australia": [
    "Sydney",
    "Melbourne",
    "Brisbane",
    "Perth"
  ],
  "Bangladesh": [
    "Dhaka",
    "Chattogram",
    "Sylhet",
    "Rajshahi",
    "Khulna",
    "Barisal"
  ]
} as const;

export type Country = keyof typeof LOCATIONS;
export type City<T extends Country = Country> = typeof LOCATIONS[T][number];
export const COUNTRIES = Object.keys(LOCATIONS) as Country[];

export const CITY_COORDINATES: Record<string, { latitude: number; longitude: number }> = {
  "New York City": { latitude: 40.7128, longitude: -74.0060 },
  "Los Angeles": { latitude: 34.0522, longitude: -118.2437 },
  "Chicago": { latitude: 41.8781, longitude: -87.6298 },
  "San Francisco": { latitude: 37.7749, longitude: -122.4194 },
  "Boston": { latitude: 42.3601, longitude: -71.0589 },
  "Seattle": { latitude: 47.6062, longitude: -122.3321 },
  "Miami": { latitude: 25.7617, longitude: -80.1918 },
  "Austin": { latitude: 30.2672, longitude: -97.7431 },
  "Denver": { latitude: 39.7392, longitude: -104.9903 },
  "London": { latitude: 51.5074, longitude: -0.1278 },
  "Manchester": { latitude: 53.4808, longitude: -2.2426 },
  "Edinburgh": { latitude: 55.9533, longitude: -3.1883 },
  "Birmingham": { latitude: 52.4862, longitude: -1.8904 },
  "Mumbai": { latitude: 19.0760, longitude: 72.8777 },
  "Delhi": { latitude: 28.7041, longitude: 77.1025 },
  "Bangalore": { latitude: 12.9716, longitude: 77.5946 },
  "Hyderabad": { latitude: 17.3850, longitude: 78.4867 },
  "Kolkata": { latitude: 22.5726, longitude: 88.3639 },
  "Chennai": { latitude: 13.0827, longitude: 80.2707 },
  "Toronto": { latitude: 43.6532, longitude: -79.3832 },
  "Vancouver": { latitude: 49.2827, longitude: -123.1207 },
  "Montreal": { latitude: 45.5017, longitude: -73.5673 },
  "Calgary": { latitude: 51.0447, longitude: -114.0719 },
  "São Paulo": { latitude: -23.5505, longitude: -46.6333 },
  "Rio de Janeiro": { latitude: -22.9068, longitude: -43.1729 },
  "Brasília": { latitude: -15.8267, longitude: -47.9218 },
  "Salvador": { latitude: -12.9714, longitude: -38.5014 },
  "Mexico City": { latitude: 19.4326, longitude: -99.1332 },
  "Guadalajara": { latitude: 20.6597, longitude: -103.3496 },
  "Monterrey": { latitude: 25.6866, longitude: -100.3161 },
  "Metro Manila": { latitude: 14.5995, longitude: 120.9842 },
  "Cebu City": { latitude: 10.3157, longitude: 123.8854 },
  "Davao City": { latitude: 7.1907, longitude: 125.4553 },
  "Quezon City": { latitude: 14.6760, longitude: 121.0437 },
  "Sydney": { latitude: -33.8688, longitude: 151.2093 },
  "Melbourne": { latitude: -37.8136, longitude: 144.9631 },
  "Brisbane": { latitude: -27.4698, longitude: 153.0251 },
  "Perth": { latitude: -31.9505, longitude: 115.8605 },
  "Dhaka": { latitude: 23.8103, longitude: 90.4125 },
  "Chattogram": { latitude: 22.3569, longitude: 91.7832 },
  "Sylhet": { latitude: 24.8949, longitude: 91.8687 },
  "Rajshahi": { latitude: 24.3745, longitude: 88.6042 },
  "Khulna": { latitude: 22.8456, longitude: 89.5403 },
  "Barisal": { latitude: 22.7010, longitude: 90.3535 }
};
