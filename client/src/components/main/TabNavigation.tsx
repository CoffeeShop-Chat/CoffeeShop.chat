import { Button } from '@/components/ui/button';
import { MessageCircle, Users, MessageSquare, User, Swords } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { useUser } from '@/contexts/UserContext';
import type { TabType } from './MainApp';

interface TabNavigationProps {
  activeTab: TabType;
  onTabChange: (tab: TabType) => void;
}

export function TabNavigation({ activeTab, onTabChange }: TabNavigationProps) {
  const { authReady, user } = useUser();

  const { data: unreadCount } = useQuery({
    queryKey: ['/api/messages/unread/count'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/messages/unread/count', undefined);
      return response.json();
    },
    enabled: authReady && !!user,
    refetchInterval: 60000, // Fallback every 60 s (WebSocket invalidates this on new messages)
  });

  // Duels awaiting the user's action (challenges / their turn) — mirrors the
  // Chat unread count. WebSocket invalidates this on duelChallenge/duelComplete.
  const { data: duelPending } = useQuery({
    queryKey: ['/api/duels/pending-count'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/duels/pending-count', undefined);
      return response.json();
    },
    enabled: authReady && !!user,
    refetchInterval: 60000, // Fallback; WebSocket invalidates this on duel events
  });

  // Use explicit null/undefined checks to handle valid 0,0 coordinates at equator/prime meridian
  const hasGPS = (user?.latitude !== null && user?.latitude !== undefined && 
                  user?.longitude !== null && user?.longitude !== undefined);
  const hasCity = (user?.country && user?.city);
  const hasLocation = hasGPS || hasCity;
  
  const tabs = [
    { id: 'local' as TabType, icon: MessageCircle, label: hasLocation ? 'Local' : 'Global' },
    { id: 'active' as TabType, icon: Users, label: 'Active' },
    { id: 'chat' as TabType, icon: MessageSquare, label: 'Chat', hasNotification: (unreadCount?.count || 0) > 0, notificationLabel: 'has new messages' },
    { id: 'duels' as TabType, icon: Swords, label: 'Duels', hasNotification: (duelPending?.count || 0) > 0, notificationLabel: "it's your turn in a duel" },
    { id: 'profile' as TabType, icon: User, label: 'Profile' },
  ];

  return (
    <nav className="coffee-card border-b-2 border-border sticky top-0 z-30 mx-4 mt-4 rounded-t-2xl" aria-label="Main navigation">
      <div className="flex" role="tablist">
        {tabs.map(tab => {
          const isActive = activeTab === tab.id;
          
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              aria-controls={`${tab.id}-panel`}
              aria-label={`${tab.label}${tab.hasNotification && tab.notificationLabel ? ` (${tab.notificationLabel})` : ''}`}
              data-testid={`tab-${tab.id}`}
              className={`flex-1 py-3 px-2 text-center text-sm font-medium relative transition-all duration-300 ${
                isActive 
                  ? 'text-primary border-b-2 border-primary bg-muted' 
                  : 'text-muted-foreground hover:text-foreground hover:bg-card'
              }`}
              onClick={() => {
                onTabChange(tab.id);
                window.location.hash = tab.id;
              }}
            >
              {tab.label}
              {tab.hasNotification && (
                <span className="absolute top-1 right-4 w-2 h-2 bg-destructive rounded-full" aria-label={tab.notificationLabel} />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
