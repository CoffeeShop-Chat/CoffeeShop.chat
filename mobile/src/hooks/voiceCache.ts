import {Platform} from 'react-native';
import RNFS from 'react-native-fs';

export const MAX_VOICE_SECONDS = 30;

let sequence = 0;

// Keep remote message IDs out of filenames. Each operation owns a separate
// file so that delayed cleanup cannot remove a later voice message.
export function voiceCachePath(kind: 'record' | 'play'): string {
  const extension = Platform.OS === 'ios' ? 'm4a' : 'mp4';
  return `${RNFS.CachesDirectoryPath}/voice_${kind}_${Date.now()}_${++sequence}.${extension}`;
}

export async function discardVoiceFile(ref: {current: string}, path = ref.current) {
  if (!path || path !== ref.current) return;
  ref.current = '';
  await RNFS.unlink(path).catch(() => {});
}
