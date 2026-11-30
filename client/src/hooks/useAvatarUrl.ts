import { useMemo } from 'react';
import { generateAvatarFromUser, generateDiceBearUrl, type AvatarGenerationParams } from '@shared/avatarUtils';

export function useAvatarUrl(user: AvatarGenerationParams | null | undefined): string | null {
  return useMemo(() => {
    if (!user || !user.userId) {
      return null;
    }
    
    return generateDiceBearUrl(user);
  }, [user?.userId, user?.gender, user?.ageRange]);
}

export function useUserAvatarUrl(user: any): string | null {
  return useMemo(() => {
    if (!user?.id) {
      return null;
    }
    
    return generateAvatarFromUser(user);
  }, [user?.id, user?.gender, user?.ageRange]);
}
