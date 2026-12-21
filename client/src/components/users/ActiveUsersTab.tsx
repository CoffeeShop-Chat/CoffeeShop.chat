import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { StampAvatar } from '@/components/ui/StampAvatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Users as UsersIcon, MoreHorizontal, MessageCircle, Swords, Flag } from 'lucide-react';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { duelApi } from '@/lib/duelApi';
import { useUser } from '@/contexts/UserContext';
import { discoveryMeta } from '@/lib/userUtils';
import { UserReportDialog } from '@/components/user-report-dialog';
import { useToast } from '@/hooks/use-toast';
import { useStartChat } from '@/hooks/useStartChat';
import { ClickableStarRating } from '@/components/clickable-star-rating';
import { UserActionDialog } from '@/components/ui/user-action-dialog';
import { isBot, peopleCount } from '@/lib/botUtils';
import { botAvatar } from '@/lib/avatar';
import { AddFriend } from '@/components/friends/AddFriend';
import { BadgeChip } from '@/components/badges/BadgeChip';
import type { UserWithInterests } from '@shared/schema';

function formatDistance(distance?: number) {
  if (distance === null || distance === undefined) return null;
  return distance < 1 ? '< 1 km' : `${distance.toFixed(1)} km`;
}

function ActiveUserCard({
  activeUser,
  onSelect,
  isIgnored,
  onToggleIgnore,
  currentUserId,
  onChallenge,
  isChallenging
}: {
  activeUser: UserWithInterests;
  onSelect: () => void;
  isIgnored: boolean;
  onToggleIgnore: () => void;
  currentUserId: string;
  onChallenge: () => void;
  isChallenging: boolean;
}) {
  const bot = botAvatar(activeUser.username);
  const userIsBot = isBot(activeUser.username);
  const distanceLabel = userIsBot ? null : formatDistance(activeUser.distance);
  const startChat = useStartChat();
  const meta = discoveryMeta(activeUser);
  const [reportOpen, setReportOpen] = useState(false);

  return (
    <div className="flex items-center gap-3 px-3.5 py-3.5 transition-colors hover:bg-card">
      <div className="flex flex-1 cursor-pointer items-center gap-3" onClick={onSelect}>
        <StampAvatar
          seed={activeUser.username}
          pattern={bot?.pattern}
          color={bot?.color}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-display text-[19px] leading-none text-foreground">{activeUser.username}</span>
            {userIsBot && (
              <span className="rounded-stamp bg-primary px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-primary-foreground">
                {activeUser.username === 'TriviaBot' ? 'Games' : 'Help'}
              </span>
            )}
            {!userIsBot && (
              <BadgeChip
                interest={activeUser.primaryBadge}
                badgeCount={activeUser.badgeCount}
                size="sm"
              />
            )}
            {distanceLabel && (
              <span className="flex-none font-mono text-[10.5px] text-muted-foreground" data-testid={`text-distance-${activeUser.id}`}>
                {distanceLabel}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {!userIsBot && (
              <ClickableStarRating
                userId={activeUser.id}
                currentUserId={currentUserId}
                showCount={false}
                size="sm"
              />
            )}
            {!userIsBot && activeUser.interests && activeUser.interests.length > 0 && (
              <>
                <span className="text-muted-foreground/60">·</span>
                {activeUser.interests.slice(0, 3).map(interest => (
                  <span key={interest} className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground">
                    #{interest}
                  </span>
                ))}
              </>
            )}
          </div>
          {!userIsBot && meta && (
            <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
              {meta}
            </div>
          )}
        </div>
      </div>
      {/* Primary row action — opens the chat directly (skips the action dialog). */}
      <Button
        size="sm"
        disabled={startChat.isPending}
        onClick={(e) => {
          e.stopPropagation();
          startChat.mutate(activeUser.id);
        }}
        className="h-auto flex-none gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[12px] text-primary-foreground hover:bg-crema-deep"
        data-testid={`button-say-hi-${activeUser.id}`}
      >
        <MessageCircle className="h-3 w-3" />
        {startChat.isPending ? 'opening…' : 'say hi'}
      </Button>
      {/* Every item is for people; the bots get no menu (it opened empty, 2026-12-17). */}
      {!userIsBot && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
          <Button
            aria-label="User options"
            variant="ghost"
            size="icon"
            className="h-8 w-8 flex-none text-muted-foreground hover:text-foreground"
            data-testid={`menu-user-${activeUser.id}`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {/* Send-friend-request affordance — moved into the menu so it doesn't
              crowd the row beside "say hi". Carries no location/presence; renders
              nothing for bots or when status can't load (anon / ignored). */}
          {!userIsBot && (
            <>
              <div className="px-1.5 py-1" onClick={(e) => e.stopPropagation()}>
                <AddFriend userId={activeUser.id} size="sm" />
              </div>
              <DropdownMenuSeparator />
            </>
          )}
          {/* Directed trivia-duel challenge — creates a duel against this exact
              user (no bot fallback) and opens the duels list to play your turn.
              Lives in the menu (like the mobile "…" → Challenge flow) to avoid
              crowding the row. Not offered for bots. */}
          {!userIsBot && (
            <DropdownMenuItem
              disabled={isChallenging}
              onClick={(e) => {
                e.stopPropagation();
                onChallenge();
              }}
              data-testid={`button-challenge-${activeUser.id}`}
            >
              <Swords className="mr-2 h-4 w-4" />
              {isChallenging ? 'Starting duel…' : 'Challenge to duel'}
            </DropdownMenuItem>
          )}
          {/* Report and Ignore are for people, not the built-in bots. */}
          {!userIsBot && (
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                setReportOpen(true);
              }}
              data-testid={`report-${activeUser.id}`}
            >
              <Flag className="mr-2 h-4 w-4" />
              Report
            </DropdownMenuItem>
          )}
          {!userIsBot && (
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                onToggleIgnore();
              }}
              data-testid={isIgnored ? `unignore-${activeUser.id}` : `ignore-${activeUser.id}`}
            >
              {isIgnored ? 'Unignore' : 'Ignore'}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      )}
      {!userIsBot && (
        <UserReportDialog
          isOpen={reportOpen}
          onClose={() => setReportOpen(false)}
          reportedUserId={activeUser.id}
          reportedUserName={activeUser.username}
          reporterUserId={currentUserId}
          context="profile"
        />
      )}
    </div>
  );
}

export function ActiveUsersTab() {
  const [selectedInterestFilter, setSelectedInterestFilter] = useState<string>('');
  const [selectedUser, setSelectedUser] = useState<{ id: string; username: string } | null>(null);
  const [challengingId, setChallengingId] = useState<string | null>(null);
  const { user, authReady } = useUser();
  const { toast } = useToast();

  // Directed challenge: create a duel against this exact user (no bot fallback),
  // then send the challenger to the duels list to play their turn. The opponent
  // sees the new duel in their own list and plays theirs.
  const handleChallenge = async (userId: string, username: string) => {
    if (challengingId) return;
    setChallengingId(userId);
    try {
      await duelApi.create({ opponentId: userId, allowBot: false });
      toast({
        variant: 'success',
        stamp: 'CHALLENGE SENT',
        title: `Dueling ${username} — open it from the list to play your turn.`,
      });
      window.location.hash = 'duels';
    } catch {
      toast({
        variant: 'destructive',
        stamp: 'CHALLENGE FAILED',
        title: 'Could not start the duel. Please try again.',
      });
    } finally {
      setChallengingId(null);
    }
  };

  const { data: activeUsers = [], isLoading, error: discoveryError } = useQuery({
    queryKey: ['/api/users/active', selectedInterestFilter, user?.id, user?.locationVersion],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        ...(selectedInterestFilter && { interests: selectedInterestFilter })
      });
      const response = await apiRequest('GET', `/api/users/active?${params}`, undefined, signal);
      const data = await response.json() as { users: UserWithInterests[]; pagination: any };
      return data.users;
    },
    enabled: authReady && !!user,
    refetchInterval: 60000, // Every 60 s (was 30 s; load test 2026-12-16: discovery is the heaviest poll)
  });

  const { data: ignoredData } = useQuery({
    queryKey: ['/api/users/ignored'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/users/ignored', undefined);
      return response.json() as Promise<{ ignoredUserIds: string[] }>;
    },
    enabled: authReady && !!user,
  });

  const ignoredUserIds = ignoredData?.ignoredUserIds || [];

  const ignoreMutation = useMutation({
    mutationFn: async (userId: string) => {
      const response = await apiRequest('POST', `/api/users/${userId}/ignore`, {});
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/users/ignored'] });
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      toast({
        title: 'User ignored',
        description: 'You will no longer see messages from this user.',
      });
    },
    onError: () => {
      toast({
        title: 'Error',
        description: 'Failed to ignore user. Please try again.',
        variant: 'destructive',
      });
    },
  });

  const unignoreMutation = useMutation({
    mutationFn: async (userId: string) => {
      const response = await apiRequest('DELETE', `/api/users/${userId}/ignore`, {});
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/users/ignored'] });
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      toast({
        title: 'User unignored',
        description: 'You can now see messages from this user again.',
      });
    },
    onError: () => {
      toast({
        title: 'Error',
        description: 'Failed to unignore user. Please try again.',
        variant: 'destructive',
      });
    },
  });

  const handleToggleIgnore = (userId: string, isIgnored: boolean) => {
    if (isIgnored) {
      unignoreMutation.mutate(userId);
    } else {
      ignoreMutation.mutate(userId);
    }
  };

  const hasLocation = user?.latitude && user?.longitude;

  if (!user) return null;

  return (
    <div className="px-5 pt-5 pb-10 space-y-4">
      {/* Eyebrow header */}
      <div>
        <div className="flex items-baseline justify-between">
          <div>
            <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— at the bar now ——</div>
            <h2 className="mt-1 font-display text-3xl leading-none">Sitting nearby</h2>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {peopleCount(activeUsers)} {peopleCount(activeUsers) === 1 ? 'person' : 'people'}
          </span>
        </div>
        <p className="mt-2.5 font-mono text-[11px] tracking-[0.08em] text-muted-foreground">
          {hasLocation ? 'within 50 km · sorted by shared interests' : 'global · sorted by shared interests'}
        </p>
      </div>

      {/* Users List */}
      {discoveryError ? (
        <p role="status" className="rounded-xl border p-4 text-sm">{discoveryError.message}</p>
      ) : isLoading ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-3.5 py-3.5">
              <div className="h-11 w-11 flex-none animate-pulse rounded-[10px] bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 animate-pulse rounded bg-muted" />
                <div className="h-2.5 w-48 animate-pulse rounded bg-muted" />
              </div>
            </div>
          ))}
        </div>
      ) : activeUsers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-5 py-9 text-center">
          <div className="mx-auto mb-3.5 grid h-16 w-16 place-items-center rounded-2xl border border-dashed border-border text-muted-foreground">
            <UsersIcon className="h-7 w-7" />
          </div>
          <h3 className="mb-2 font-display text-3xl leading-none">Quiet in here.</h3>
          <p className="mx-auto max-w-[280px] text-sm text-muted-foreground">
            {selectedInterestFilter
              ? `No one nearby with interest "${selectedInterestFilter}" yet.`
              : "No one nearby yet. Widen your radius, or start a note — they'll come."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {activeUsers.map(activeUser => (
            <ActiveUserCard
              key={activeUser.id}
              activeUser={activeUser}
              onSelect={() => setSelectedUser({ id: activeUser.id, username: activeUser.username })}
              isIgnored={ignoredUserIds.includes(activeUser.id)}
              onToggleIgnore={() => handleToggleIgnore(activeUser.id, ignoredUserIds.includes(activeUser.id))}
              currentUserId={user?.id || ''}
              onChallenge={() => handleChallenge(activeUser.id, activeUser.username)}
              isChallenging={challengingId === activeUser.id}
            />
          ))}
        </div>
      )}

      {/* User Action Dialog */}
      {selectedUser && (
        <UserActionDialog
          open={!!selectedUser}
          onOpenChange={(open) => !open && setSelectedUser(null)}
          username={selectedUser.username}
          userId={selectedUser.id}
        />
      )}
    </div>
  );
}
