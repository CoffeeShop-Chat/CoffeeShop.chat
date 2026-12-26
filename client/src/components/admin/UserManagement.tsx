import {useGrant} from "./AdminPermissions";
import { starsFromStored } from "@/lib/ratingDisplay";
import {JustificationDialog} from "./SafeguardControls";
import { useState, useEffect, useCallback } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useToast } from '../ui/use-toast';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { Search, UserX, Trash2, ChevronLeft, ChevronRight, Shield, Share2, ListChecks } from 'lucide-react';
import { Checkbox } from '../ui/checkbox';
import BanUserDialog from './BanUserDialog';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import { apiRequest } from '@/lib/queryClient';
import { RiskTimeline } from "./RiskTimeline";
import SameNetworkPanel from './SameNetworkPanel';
import BulkBanDialog from './BulkBanDialog';
import BlockedNetworks from './BlockedNetworks';
import { listIpBans, type IpBanRow } from '@/lib/abuseToolsApi';
import { BULK_BAN_MAX, selectAllUpTo, toggleSelection } from '@/lib/abuseTools';

interface User {
  joinedVia?: 'open' | 'code' | 'nearby' | null;
  id: string;
  username: string;
  averageRating: number;
  ratingCount: number;
  createdAt: string;
  lastActive: string;
  isBanned: boolean;
  banReason?: string;
  banPolicy?: string;
  bannedAt?: string;
  bannedBy?: string;
  banExpiresAt?: string;
}

export default function UserManagement() {
  const canBan=useGrant("bans");
  const canDelete=useGrant("deleteAccounts");
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [actionType, setActionType] = useState<'ban' | 'unban' | 'delete' | null>(null);
  const { toast } = useToast();

  // Spam-wave tools: sub-view, select mode, same-network panel, network blocks.
  const [view, setView] = useState<'users' | 'networks'>('users');
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Map<string, string>>(new Map()); // id → username
  const [bulkBanOpen, setBulkBanOpen] = useState(false);
  const [networkUser, setNetworkUser] = useState<{ id: string; username: string } | null>(null);
  const [ipBans, setIpBans] = useState<IpBanRow[] | null>(null);
  const [ipBansLoading, setIpBansLoading] = useState(true);
  const [ipBansFailed, setIpBansFailed] = useState(false);

  const loadIpBans = useCallback(async () => {
    setIpBansLoading(true);
    setIpBansFailed(false);
    try {
      setIpBans(await listIpBans());
    } catch {
      setIpBansFailed(true);
    } finally {
      setIpBansLoading(false);
    }
  }, []);

  useEffect(() => { if(canBan) loadIpBans(); }, [loadIpBans,canBan]);

  function setSelectedIds(ids: Set<string>) {
    const names = new Map<string, string>(selected);
    for (const u of users) names.set(u.id, u.username);
    const next = new Map<string, string>();
    ids.forEach(id => next.set(id, names.get(id) ?? ''));
    setSelected(next);
  }
  const selectedIds = new Set(selected.keys());
  const pageSelectable = users.filter(u => !u.isBanned).map(u => u.id);
  const pageAllSelected = pageSelectable.length > 0 && pageSelectable.every(id => selected.has(id));

  function togglePageAll() {
    if (pageAllSelected) {
      const next = new Set(selectedIds);
      pageSelectable.forEach(id => next.delete(id));
      setSelectedIds(next);
    } else {
      setSelectedIds(selectAllUpTo(selectedIds, pageSelectable));
    }
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelected(new Map());
  }

  function afterAbuseAction() {
    exitSelectMode();
    setBulkBanOpen(false);
    loadUsers();
    loadIpBans();
  }

  const pageSize = 20;

  useEffect(() => {
    loadUsers();
  }, [page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (page === 0) {
        loadUsers();
      } else {
        setPage(0);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  async function loadUsers() {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        limit: pageSize.toString(),
        offset: (page * pageSize).toString(),
      });

      if (searchQuery) {
        params.append('search', searchQuery);
      }

      const response = await fetch(`/api/admin/users?${params}`, {
        credentials: 'include',
      });

      if (!response.ok) throw new Error('Failed to load users');

      const data = await response.json();
      setUsers(data);
    } catch (error) {
      console.error('Error loading users:', error);
      toast({
        title: 'Error',
        description: 'Failed to load users',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleBanUser(userId: string, reason: string, duration: number | null, appealPolicy: string) {
    try {
      await apiRequest('POST', `/api/admin/users/${userId}/ban`, { reason, duration, appealPolicy });

      toast({
        title: 'Success',
        description: 'User banned successfully',
      });

      setSelectedUser(null);
      setActionType(null);
      loadUsers();
    } catch (error) {
      console.error('Error banning user:', error);
      toast({
        title: 'Error',
        description: 'Failed to ban user',
        variant: 'destructive',
      });
    }
  }

  async function handleUnbanUser(userId: string,reason?:string) {
    try {
      const res=await apiRequest('POST', `/api/admin/users/${userId}/unban`,reason?{reason}:undefined);
      const {pending}=await res.json();

      toast({
        title: 'Success',
        description: pending ? 'Sent to a different super admin for approval. The ban remains active.' : 'User unbanned successfully',
      });

      setSelectedUser(null);
      setActionType(null);
      loadUsers();
    } catch (error) {
      if(reason) throw error;
      toast({
        title: 'Error',
        description: error instanceof Error && error.message.startsWith('409: ') ? error.message.slice(5) : 'Failed to unban user',
        variant: 'destructive',
      });
    }
  }

  async function handleDeleteUser(userId: string) {
    try {
      await apiRequest('DELETE', `/api/admin/users/${userId}`, undefined);

      toast({
        title: 'Success',
        description: 'User deleted successfully',
      });

      setSelectedUser(null);
      setActionType(null);
      loadUsers();
    } catch (error: any) {
      console.error('Error deleting user:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to delete user',
        variant: 'destructive',
      });
    }
  }

  function formatDate(dateString: string) {
    return new Date(dateString).toLocaleDateString();
  }

  function getTimeSince(dateString: string) {
    const seconds = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— directory ——</div>
          <h2 className="font-display text-2xl font-medium leading-none text-foreground">
            Users{users.length > 0 ? ` · ${users.length}` : ''}
          </h2>
        </div>
        <span className="h-px flex-1 bg-border" />
      </div>

      {/* Sub-views */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border">
        <div role="tablist" aria-label="Users views" className="flex gap-6">
          <button
            role="tab"
            aria-selected={view === 'users'}
            onClick={() => setView('users')}
            className={`-mb-px border-b-2 py-2.5 text-sm ${view === 'users' ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground'}`}
          >
            All users
          </button>
          {canBan && <button
            role="tab"
            aria-selected={view === 'networks'}
            onClick={() => setView('networks')}
            className={`-mb-px inline-flex items-center gap-2 border-b-2 py-2.5 text-sm ${view === 'networks' ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground'}`}
          >
            Blocked networks
            <span className="rounded-full bg-card px-2 py-px font-mono text-[11px] text-foreground">{ipBans?.length ?? 0}</span>
          </button>}
        </div>
        {canBan && view === 'users' && (
          <div className="pb-2">
            <Button
              size="sm"
              variant={selectMode ? 'default' : 'outline'}
              className={selectMode ? 'bg-foreground text-background hover:bg-foreground/90' : ''}
              aria-pressed={selectMode}
              onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            >
              <ListChecks className="mr-1 h-4 w-4" aria-hidden="true" />
              {selectMode ? 'Done selecting' : 'Select'}
            </Button>
          </div>
        )}
      </div>

      {view === 'networks' ? (
        <BlockedNetworks bans={ipBans} loading={ipBansLoading} failed={ipBansFailed} onReload={loadIpBans} />
      ) : (<>
      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          placeholder="Search users by username..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-10"
        />
      </div>

      {/* Users Table */}
      {loading ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center">
          <p className="font-mono text-xs uppercase tracking-cap text-muted-foreground">Loading users…</p>
        </div>
      ) : users.length === 0 ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center">
          <Shield className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
          <p className="font-mono text-xs uppercase tracking-cap text-muted-foreground">
            {searchQuery ? 'No users found' : 'No users available'}
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-border">
                <tr>
                  {selectMode && (
                    <th className="w-11 p-4">
                      <Checkbox
                        checked={pageAllSelected}
                        onCheckedChange={togglePageAll}
                        disabled={pageSelectable.length === 0}
                        aria-label="Select all on this page"
                      />
                    </th>
                  )}
                  <th className="text-left p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">User</th>
                  <th className="text-left p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Status</th>
                  <th className="text-left p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Rating</th>
                  <th className="text-left p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Joined</th>
                  <th className="text-left p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Last Active</th>
                  <th className="text-right p-4 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} className={`border-b border-border last:border-0 hover:bg-accent/40 transition-colors ${selected.has(user.id) ? 'bg-accent/60' : ''}`}>
                    {selectMode && (
                      <td className="p-4">
                        <Checkbox
                          checked={selected.has(user.id)}
                          disabled={user.isBanned}
                          onCheckedChange={() => setSelectedIds(toggleSelection(selectedIds, user.id))}
                          aria-label={`Select ${user.username}`}
                        />
                      </td>
                    )}
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <StampAvatar seed={user.username} size="sm" />
                        <div className="flex flex-col items-start gap-1">
                          <span className="font-display text-foreground">{user.username}</span>
                          <RiskTimeline userId={user.id} username={user.username}/>
                        </div>
                        {user.joinedVia === 'nearby' && (
                          <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-cap text-muted-foreground" title="Joined by being near the venue — never vetted by an invitation">
                            joined nearby
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-4">
                      {user.isBanned ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                          <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                          Banned
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                          <span className="h-1.5 w-1.5 rounded-full bg-success" />
                          Active
                        </span>
                      )}
                    </td>
                    <td className="p-4">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground">
                        ⭐ {starsFromStored(user.averageRating).toFixed(1)} ({user.ratingCount})
                      </span>
                    </td>
                    <td className="p-4 font-mono text-xs tracking-cap text-muted-foreground">
                      {formatDate(user.createdAt)}
                    </td>
                    <td className="p-4 font-mono text-xs tracking-cap text-muted-foreground">
                      {getTimeSince(user.lastActive)}
                    </td>
                    <td className="p-4">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setNetworkUser({ id: user.id, username: user.username })}
                        >
                          <Share2 className="w-4 h-4 mr-1" aria-hidden="true" />
                          Same network
                        </Button>
                        {canBan && (user.isBanned ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedUser(user);
                              setActionType('unban');
                            }}
                          >
                            <Shield className="w-4 h-4 mr-1" />
                            Unban
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedUser(user);
                              setActionType('ban');
                            }}
                          >
                            <UserX className="w-4 h-4 mr-1" />
                            Ban
                          </Button>
                        ))}
                        {canDelete && <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setSelectedUser(user);
                            setActionType('delete');
                          }}
                        >
                          <Trash2 className="w-4 h-4 mr-1" />
                          Delete
                        </Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {users.length > 0 && (
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => Math.max(0, p - 1))}
            disabled={page === 0}
          >
            <ChevronLeft className="w-4 h-4 mr-1" />
            Previous
          </Button>
          <span className="font-mono text-xs uppercase tracking-cap text-muted-foreground">
            Page {page + 1}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => p + 1)}
            disabled={users.length < pageSize}
          >
            Next
            <ChevronRight className="w-4 h-4 ml-1" />
          </Button>
        </div>
      )}

      </>)}

      {/* Selection bar */}
      {view === 'users' && selectMode && selected.size > 0 && (
        <div
          role="region"
          aria-label="Selection"
          className="sticky bottom-4 z-10 mx-auto flex w-fit flex-wrap items-center gap-4 rounded-2xl bg-foreground py-2.5 pl-5 pr-2.5 text-background shadow-lg"
        >
          <span className="text-sm font-semibold">{selected.size} selected</span>
          <span className="font-mono text-[11px] uppercase tracking-cap text-background/70">
            {selected.size >= BULK_BAN_MAX ? 'Limit reached — ban these first' : `up to ${BULK_BAN_MAX}`}
          </span>
          <Button size="sm" variant="outline" className="border-background/30 bg-transparent text-background hover:bg-background/10 hover:text-background" onClick={() => setSelected(new Map())}>
            Clear
          </Button>
          <Button size="sm" variant="destructive" onClick={() => setBulkBanOpen(true)}>
            Ban selected…
          </Button>
        </div>
      )}

      {bulkBanOpen && (
        <BulkBanDialog
          users={Array.from(selected, ([id, username]) => ({ id, username }))}
          onClose={() => setBulkBanOpen(false)}
          onDone={afterAbuseAction}
        />
      )}

      {networkUser && (
        <SameNetworkPanel
          user={networkUser}
          onClose={() => setNetworkUser(null)}
          onChanged={() => { loadUsers(); loadIpBans(); }}
        />
      )}

      {/* Ban Dialog */}
      {selectedUser && actionType === 'ban' && (
        <BanUserDialog
          user={selectedUser}
          onBan={handleBanUser}
          onClose={() => {
            setSelectedUser(null);
            setActionType(null);
          }}
        />
      )}

      {/* Unban Dialog */}
      {selectedUser && actionType === 'unban' && (
        selectedUser.banPolicy==='child_safety' ?
        <JustificationDialog title={'Request an unban for '+selectedUser.username+'?'}
          description="This child-safety ban stays active unless a different super admin approves within 24 hours."
          action="Request unban" onConfirm={reason=>handleUnbanUser(selectedUser.id,reason)}
          onClose={()=>{setActionType(null);setSelectedUser(null);}}/> :
        <DeleteConfirmDialog
          title="Unban User"
          description={`Are you sure you want to unban ${selectedUser.username}? They will be able to access the platform again.`}
          confirmButtonText="Yes"
          onConfirm={() => handleUnbanUser(selectedUser.id)}
          onClose={() => {
            setSelectedUser(null);
            setActionType(null);
          }}
        />
      )}

      {/* Delete Dialog */}
      {selectedUser && actionType === 'delete' && (
        <DeleteConfirmDialog
          title="Delete User Account"
          description={`This will permanently delete ${selectedUser.username} and all their data (posts, messages, etc.). This action cannot be undone.`}
          onConfirm={() => handleDeleteUser(selectedUser.id)}
          onClose={() => {
            setSelectedUser(null);
            setActionType(null);
          }}
        />
      )}
    </div>
  );
}
