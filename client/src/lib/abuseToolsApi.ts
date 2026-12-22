/**
 * Admin spam-wave endpoints (server/adminRoutes.ts). All go through
 * apiRequest, which picks the admin CSRF token for /api/admin/* writes.
 * No response carries a network hash: admins act on users only.
 */
import { apiRequest } from './queryClient';

export interface NetworkUser {
  id: string;
  username: string;
  createdAt: string | null;
  lastActive: string | null;
  isBanned: boolean;
}

export interface SameNetworkResult {
  networkKnown: boolean;
  users: NetworkUser[];
  createdNearby?: NetworkUser[];
}

export interface IpBanRow {
  id: string;
  reason: string;
  expiresAt: string;
  createdAt: string | null;
  accountCount: number;
}

export async function fetchSameNetwork(userId: string, withNearby: boolean): Promise<SameNetworkResult> {
  const query = withNearby ? '?window=1h' : '';
  const res = await apiRequest('GET', `/api/admin/users/${userId}/same-network${query}`);
  return res.json();
}

export async function bulkBan(userIds: string[], reason: string): Promise<{ banned: number; skipped: number; pending?: boolean; requested?: number }> {
  const res = await apiRequest('POST', '/api/admin/users/bulk-ban', { userIds, reason });
  return res.json();
}

export async function createIpBan(userId: string, reason: string, days: number): Promise<{ ipBan: { id: string; expiresAt: string } }> {
  const res = await apiRequest('POST', '/api/admin/ip-bans', { userId, reason, days });
  return res.json();
}

export async function listIpBans(): Promise<IpBanRow[]> {
  const res = await apiRequest('GET', '/api/admin/ip-bans');
  const body = await res.json();
  return body.ipBans ?? [];
}

export async function liftIpBan(id: string): Promise<void> {
  await apiRequest('DELETE', `/api/admin/ip-bans/${id}`);
}
