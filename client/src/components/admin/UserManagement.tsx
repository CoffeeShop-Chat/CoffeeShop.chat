import { useState, useEffect } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useToast } from '../ui/use-toast';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { Search, UserX, Trash2, ChevronLeft, ChevronRight, Shield } from 'lucide-react';
import BanUserDialog from './BanUserDialog';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import { apiRequest } from '@/lib/queryClient';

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
  bannedAt?: string;
  bannedBy?: string;
  banExpiresAt?: string;
}

export default function UserManagement() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [actionType, setActionType] = useState<'ban' | 'unban' | 'delete' | null>(null);
  const { toast } = useToast();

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

  async function handleBanUser(userId: string, reason: string, duration: number | null) {
    try {
      await apiRequest('POST', `/api/admin/users/${userId}/ban`, { reason, duration });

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

  async function handleUnbanUser(userId: string) {
    try {
      await apiRequest('POST', `/api/admin/users/${userId}/unban`, undefined);

      toast({
        title: 'Success',
        description: 'User unbanned successfully',
      });

      setSelectedUser(null);
      setActionType(null);
      loadUsers();
    } catch (error) {
      console.error('Error unbanning user:', error);
      toast({
        title: 'Error',
        description: 'Failed to unban user',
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
                  <tr key={user.id} className="border-b border-border last:border-0 hover:bg-accent/40 transition-colors">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <StampAvatar seed={user.username} size="sm" />
                        <span className="font-display text-foreground">{user.username}</span>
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
                        ⭐ {user.averageRating || 0} ({user.ratingCount})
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
                        {user.isBanned ? (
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
                        )}
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setSelectedUser(user);
                            setActionType('delete');
                          }}
                        >
                          <Trash2 className="w-4 h-4 mr-1" />
                          Delete
                        </Button>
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
