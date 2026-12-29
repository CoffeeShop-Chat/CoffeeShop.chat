import {Platform, Share} from 'react-native';
import RNFS from 'react-native-fs';
import apiClient from './apiClient';
import {exportFileName, MAX_SHARED_TEXT_CHARS, type ExportOutcome} from '@utils/dataExportCopy';

/**
 * Gets the person's own data (GET /api/users/me/export, the same file the
 * website downloads) and hands it over as a file.
 *
 * Until 2026-12-30 the app had no export at all, and an account made in the
 * app with no email cannot sign in on the website to reach the button there.
 *
 * - iOS: the file goes to the share sheet (Save to Files, AirDrop, Mail).
 * - Android: the file is written to the phone's Downloads folder, like a
 *   browser download. React Native's own share sheet cannot carry a file on
 *   Android, and adding a library for it was not worth a new native
 *   dependency days before launch. Where the phone refuses the write
 *   (Android 10 and older), a small export is shared as text instead.
 */
export class ExportTooLargeError extends Error {
  constructor() {
    super('export too large to share as text');
    this.name = 'ExportTooLargeError';
  }
}

export async function exportMyData(username: string | null | undefined, now: Date = new Date()): Promise<ExportOutcome> {
  const data = await apiClient.get<Record<string, unknown>>('/api/users/me/export');
  const json = JSON.stringify(data, null, 2);
  const fileName = exportFileName(username, now);

  if (Platform.OS === 'ios') {
    const path = `${RNFS.CachesDirectoryPath}/${fileName}`;
    await RNFS.writeFile(path, json, 'utf8');
    try {
      const result = await Share.share({url: `file://${path}`});
      return {kind: result.action === Share.dismissedAction ? 'dismissed' : 'shared', fileName};
    } finally {
      // The copy in the app's cache has served its purpose either way.
      await RNFS.unlink(path).catch(() => {});
    }
  }

  // A file of the same name can already be there from an earlier install of
  // the app, and then it is not this install's to overwrite: try a second name.
  const names = [fileName, fileName.replace(/\.json$/, `-${now.toISOString().slice(11, 19).replace(/:/g, '')}.json`)];
  for (const name of names) {
    try {
      await RNFS.writeFile(`${RNFS.DownloadDirectoryPath}/${name}`, json, 'utf8');
      return {kind: 'saved', fileName: name};
    } catch {
      // next name, then the text fallback below
    }
  }
  if (json.length > MAX_SHARED_TEXT_CHARS) {
    throw new ExportTooLargeError();
  }
  const result = await Share.share({message: json, title: fileName});
  return {kind: result.action === Share.dismissedAction ? 'dismissed' : 'shared', fileName};
}
