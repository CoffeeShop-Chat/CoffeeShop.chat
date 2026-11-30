import type { User } from './schema';

export interface AvatarGenerationParams {
  userId: string;
  gender?: string | null;
  ageRange?: string | null;
  interests?: string[];
  city?: string | null;
  country?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export function generateAvatarSeed(params: AvatarGenerationParams): string {
  const { userId, gender, ageRange } = params;
  
  const parts: string[] = [userId];
  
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

  const style = params.gender === 'Male' ? 'avataaars' :
                params.gender === 'Female' ? 'avataaars' :
                'bottts';

  // Use our avatar proxy endpoint instead of external DiceBear API
  // This avoids CORS issues and network restrictions in production environments
  return `/api/avatars/${params.userId}/${style}/${encodeURIComponent(seed)}`;
}

export function generateAvatarFromUser(user: Partial<User> & { interests?: string[] }): string {
  return generateDiceBearUrl({
    userId: user.id || '',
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
