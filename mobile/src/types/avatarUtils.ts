import type { User } from './schema';

export interface AvatarGenerationParams {
  username?: string;
  userId?: string;
  gender?: string | null;
  ageRange?: string | null;
  interests?: string[];
  city?: string | null;
  country?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export function generateAvatarSeed(params: AvatarGenerationParams): string {
  const { username, userId, gender, ageRange } = params;
  
  // Use username as primary seed, fallback to userId
  const baseSeed = username || userId || 'default';
  const parts: string[] = [baseSeed];
  
  if (gender && gender !== 'Prefer not to say') {
    parts.push(gender.toLowerCase());
  }
  
  if (ageRange) {
    parts.push(ageRange.replace(/\s+/g, ''));
  }
  
  return parts.join('-');
}

export function generateDiceBearUrl(params: AvatarGenerationParams): string {
  const seed = generateAvatarSeed(params);

  // Choose style based on gender
  const style = params.gender === 'Male' ? 'avataaars' :
                params.gender === 'Female' ? 'avataaars' :
                'bottts';

  // Use DiceBear CDN directly - more reliable than backend proxy
  return `https://api.dicebear.com/7.x/${style}/png?seed=${encodeURIComponent(seed)}&size=200`;
}

export function generateAvatarFromUser(user: Partial<User> & { username?: string; interests?: string[] }): string {
  return generateDiceBearUrl({
    username: user.username,
    userId: user.id,
    gender: user.gender,
    ageRange: user.ageRange,
    interests: user.interests,
    city: user.city,
    country: user.country,
    latitude: user.latitude,
    longitude: user.longitude
  });
}

export type { User };
