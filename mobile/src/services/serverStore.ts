// The one place that knows which server the app talks to. Everything else asks
// getActiveServer(); nothing else may hold a server address.
import {Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {API_VERSION} from '@shared/constants';
import type {ServerInfo} from '@shared/schema';
import {USE_PRODUCTION_SERVER, DEV_SERVER_PORT} from '../config/devServer';
import {normalizeServerAddress, parseServerInfo, serverHost} from '../utils/serverAddress';

const ACTIVE_KEY = '@active_server';
const KNOWN_KEY = '@known_servers';
const KNOWN_LIMIT = 20;
const INFO_TIMEOUT_MS = 10_000;

/** A fork changes this one constant to ship its own default server. */
const RELEASE_SERVER = 'https://coffeeshop.chat';

// The Android emulator reaches the host machine as 10.0.2.2; the iOS simulator as localhost.
const devServer = (): string => `http://${Platform.OS === 'android' ? '10.0.2.2' : 'localhost'}:${DEV_SERVER_PORT}`;

/** Release builds: always RELEASE_SERVER. Dev builds: the config/devServer.ts switch. */
export const DEFAULT_SERVER: string = __DEV__ && !USE_PRODUCTION_SERVER ? devServer() : RELEASE_SERVER;

/** http:// addresses are accepted in dev builds only (the emulator host). */
export const ALLOW_HTTP: boolean = __DEV__;

let active: string = DEFAULT_SERVER;

// What GET /api/server-info said about the active server. `infoServer` names the
// server the other two belong to, so nothing about one server is read for another.
let infoServer: string | null = null;
let info: ServerInfo | null = null;
let infoRequest: Promise<ServerInfo | null> | null = null;

function rememberInfo(next: ServerInfo | null): void {
  infoServer = active;
  info = next;
  infoRequest = next ? Promise.resolve(next) : null;
}

export const getActiveServer = (): string => active;
export const isDefaultServer = (): boolean => active === DEFAULT_SERVER;

/**
 * Read the saved choice. Call once at start-up, before the first request
 * (ServerProvider does, and renders nothing until it resolves). No saved
 * choice, or one this build may not use, means the default server.
 */
export async function loadServerStore(): Promise<void> {
  let next = DEFAULT_SERVER;
  try {
    const saved = await AsyncStorage.getItem(ACTIVE_KEY);
    const parsed = saved ? normalizeServerAddress(saved, {allowHttp: ALLOW_HTTP}) : null;
    if (parsed?.ok) {
      next = parsed.url;
    }
  } catch (error) {
    console.error('Failed to read the saved server:', error);
  }
  active = next;
  rememberInfo(null);
}

export type KnownServer = {url: string; name: string};

async function readKnown(): Promise<KnownServer[]> {
  try {
    const raw = await AsyncStorage.getItem(KNOWN_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) {
      return [];
    }
    return list.filter(
      (s): s is KnownServer => !!s && typeof s.url === 'string' && typeof s.name === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Servers this device has used, most recent first, with their last known name.
 * The default server is always the first entry, so there is always a way back.
 */
export async function knownServers(): Promise<KnownServer[]> {
  const others = (await readKnown()).filter(s => s.url !== DEFAULT_SERVER);
  return [{url: DEFAULT_SERVER, name: serverHost(DEFAULT_SERVER)}, ...others];
}

/**
 * Make `url` (already normalised) the active server and remember the choice.
 * Choosing the default server removes the saved choice instead of storing it,
 * so a later change of DEFAULT_SERVER still takes effect. Pass the server's
 * info when it was just fetched: it saves a second request.
 */
export async function setActiveServer(url: string, serverInfo?: ServerInfo): Promise<void> {
  active = url;
  rememberInfo(serverInfo ?? null);
  try {
    if (url === DEFAULT_SERVER) {
      await AsyncStorage.removeItem(ACTIVE_KEY);
      return;
    }
    await AsyncStorage.setItem(ACTIVE_KEY, url);
    const known = await readKnown();
    const name = serverInfo?.name ?? known.find(s => s.url === url)?.name ?? serverHost(url);
    const next = [{url, name}, ...known.filter(s => s.url !== url)].slice(0, KNOWN_LIMIT);
    await AsyncStorage.setItem(KNOWN_KEY, JSON.stringify(next));
  } catch (error) {
    console.error('Failed to save the chosen server:', error);
  }
}

export type ServerCheck =
  /** `url` is the address that answered: after a redirect, not the one asked. */
  | {outcome: 'ok'; url: string; info: ServerInfo}
  | {outcome: 'not_a_server'}
  | {outcome: 'too_new'}
  | {outcome: 'unreachable'};

const INFO_PATH = '/api/server-info';

/**
 * The server address that answered, or null when it cannot be one. An address
 * that only redirects must not be kept: a redirect turns a POST into a GET, so
 * the check would pass and sign-up would fail.
 *
 * React Native on Android puts the address that was ASKED in `response.url`, so
 * there the app's own ServerInfoAddressInterceptor.kt supplies the real one. On
 * iOS that header could only come from the server, so it is not read.
 */
function answeredBy(asked: string, response: Response): string | null {
  const own = Platform.OS === 'android' ? response.headers.get('X-App-Final-Url') : null;
  const final = own || response.url;
  if (!final) {
    return asked;
  }
  const [address, rest] = final.split(INFO_PATH, 2);
  if (rest === undefined || /^[^?#]/.test(rest)) {
    return null;
  }
  const parsed = normalizeServerAddress(address, {allowHttp: ALLOW_HTTP});
  return parsed.ok ? parsed.url : null;
}

/**
 * Ask a server what it is. Never throws. Plain fetch on purpose: this runs
 * against servers the app has no session with, so no cookie and no CSRF token
 * may ride along. Gives up after ten seconds.
 */
export async function fetchServerInfo(url: string): Promise<ServerCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INFO_TIMEOUT_MS);
  try {
    const response = await fetch(`${url}${INFO_PATH}`, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      credentials: 'omit',
      signal: controller.signal,
    });
    if (response.status >= 500) {
      return {outcome: 'unreachable'};
    }
    if (!response.ok) {
      return {outcome: 'not_a_server'};
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return {outcome: 'not_a_server'};
    }
    const parsed = parseServerInfo(body, API_VERSION);
    if (!parsed.ok) {
      return {outcome: parsed.problem};
    }
    const answered = answeredBy(url, response);
    return answered ? {outcome: 'ok', url: answered, info: parsed.info} : {outcome: 'not_a_server'};
  } catch {
    return {outcome: 'unreachable'};
  } finally {
    clearTimeout(timer);
  }
}

/** What is known about the active server right now; null until it has been loaded. */
export const getActiveServerInfo = (): ServerInfo | null => (infoServer === active ? info : null);

/**
 * The active server's info, fetched once and then shared. Only a SUCCESSFUL
 * load is kept: a failed one resolves null and the next call fetches again.
 */
export function loadActiveServerInfo(): Promise<ServerInfo | null> {
  if (infoRequest && infoServer === active) {
    return infoRequest;
  }
  const server = active;
  infoServer = server;
  info = null;
  const request: Promise<ServerInfo | null> = fetchServerInfo(server).then(result => {
    const loaded = result.outcome === 'ok' ? result.info : null;
    if (infoServer === server && infoRequest === request) {
      info = loaded;
      if (!loaded) {
        infoRequest = null;
      }
    }
    return loaded;
  });
  infoRequest = request;
  return request;
}
