import {Platform, Share} from 'react-native';
import RNFS from 'react-native-fs';

const mockGet = jest.fn();
jest.mock('./apiClient', () => ({__esModule: true, default: {get: (...args: unknown[]) => mockGet(...args)}}));

import {exportMyData, ExportTooLargeError} from './dataExport';
import {exportDoneAlert, exportFileName, MAX_SHARED_TEXT_CHARS} from '@utils/dataExportCopy';

// The app had no "Export my data", and an account made in the app with no
// email cannot reach the website's button (found 2026-12-26).

const NOW = new Date('2026-12-29T10:00:00Z');
const writeFile = RNFS.writeFile as jest.Mock;
const unlink = RNFS.unlink as jest.Mock;
const setPlatform = (os: 'ios' | 'android') => Object.defineProperty(Platform, 'OS', {configurable: true, get: () => os});
let share: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  writeFile.mockResolvedValue(undefined);
  unlink.mockResolvedValue(undefined);
  mockGet.mockResolvedValue({profile: {username: 'QuietHeron12'}, messages: []});
  share = jest.spyOn(Share, 'share').mockResolvedValue({action: Share.sharedAction} as any);
});
afterEach(() => share.mockRestore());

describe('exportFileName', () => {
  it('matches the website: coffeeshop-data-<username>-<date>.json', () => {
    expect(exportFileName('QuietHeron12', NOW)).toBe('coffeeshop-data-QuietHeron12-2026-12-29.json');
  });
  it('never puts odd characters in a file name', () => {
    expect(exportFileName('a/b c..', NOW)).toBe('coffeeshop-data-a-b-c-2026-12-29.json');
    expect(exportFileName(undefined, NOW)).toBe('coffeeshop-data-account-2026-12-29.json');
  });
});

describe('exportMyData', () => {
  it('asks the server for the same export the website uses', async () => {
    setPlatform('android');
    await exportMyData('QuietHeron12', NOW);
    expect(mockGet).toHaveBeenCalledWith('/api/users/me/export');
  });

  it('Android: writes the file to Downloads and says where it is', async () => {
    setPlatform('android');
    const outcome = await exportMyData('QuietHeron12', NOW);
    expect(writeFile).toHaveBeenCalledWith('/tmp/downloads/coffeeshop-data-QuietHeron12-2026-12-29.json', expect.stringContaining('"QuietHeron12"'), 'utf8');
    expect(outcome).toEqual({kind: 'saved', fileName: 'coffeeshop-data-QuietHeron12-2026-12-29.json'});
    expect(share).not.toHaveBeenCalled();
    expect(exportDoneAlert(outcome)!.message).toContain('Downloads folder as coffeeshop-data-QuietHeron12-2026-12-29.json');
  });

  it('Android: a file left by an earlier install is not overwritten; a second name is used', async () => {
    setPlatform('android');
    writeFile.mockRejectedValueOnce(new Error('EACCES'));
    const outcome = await exportMyData('QuietHeron12', NOW);
    expect(outcome).toEqual({kind: 'saved', fileName: 'coffeeshop-data-QuietHeron12-2026-12-29-100000.json'});
    expect(writeFile).toHaveBeenLastCalledWith('/tmp/downloads/coffeeshop-data-QuietHeron12-2026-12-29-100000.json', expect.any(String), 'utf8');
    expect(share).not.toHaveBeenCalled();
  });

  it('Android: where the phone refuses the write, a small export is shared as text', async () => {
    setPlatform('android');
    writeFile.mockRejectedValue(new Error('EACCES'));
    const outcome = await exportMyData('QuietHeron12', NOW);
    expect(share).toHaveBeenCalledWith({message: expect.stringContaining('"QuietHeron12"'), title: 'coffeeshop-data-QuietHeron12-2026-12-29.json'});
    expect(outcome.kind).toBe('shared');
    expect(exportDoneAlert(outcome)).toBeNull();
  });

  it('Android: a large export is never pushed through the share sheet as text', async () => {
    setPlatform('android');
    writeFile.mockRejectedValue(new Error('EACCES'));
    mockGet.mockResolvedValue({messages: 'x'.repeat(MAX_SHARED_TEXT_CHARS + 1)});
    await expect(exportMyData('QuietHeron12', NOW)).rejects.toBeInstanceOf(ExportTooLargeError);
    expect(share).not.toHaveBeenCalled();
  });

  it('iOS: hands the file to the share sheet and removes its temporary copy', async () => {
    setPlatform('ios');
    const outcome = await exportMyData('QuietHeron12', NOW);
    const path = '/tmp/caches/coffeeshop-data-QuietHeron12-2026-12-29.json';
    expect(writeFile).toHaveBeenCalledWith(path, expect.any(String), 'utf8');
    expect(share).toHaveBeenCalledWith({url: `file://${path}`});
    expect(unlink).toHaveBeenCalledWith(path);
    expect(outcome.kind).toBe('shared');
  });

  it('iOS: closing the share sheet is not an error, and the temporary copy still goes', async () => {
    setPlatform('ios');
    share.mockResolvedValue({action: Share.dismissedAction} as any);
    const outcome = await exportMyData('QuietHeron12', NOW);
    expect(outcome.kind).toBe('dismissed');
    expect(unlink).toHaveBeenCalled();
  });

  it('a failed request writes nothing', async () => {
    setPlatform('android');
    mockGet.mockRejectedValue(new Error('Network request failed'));
    await expect(exportMyData('QuietHeron12', NOW)).rejects.toThrow('Network request failed');
    expect(writeFile).not.toHaveBeenCalled();
  });
});
