import { useState, useEffect, Suspense } from 'react';
import { lazyWithReload } from '@/lib/lazyWithReload';
import { useQueryClient } from '@tanstack/react-query';
import { AppHeader } from './AppHeader';
import { TabNavigation } from './TabNavigation';
import { useUser } from '@/contexts/UserContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { refreshForMessage } from '@/lib/chatLists';
import { Loader2 } from 'lucide-react';
import { IncomingVoiceNoteBanner } from '../chat/voiceNote/IncomingVoiceNoteBanner';
import { isVoiceNotesEnabled } from '@/lib/voiceNote/voiceFeature';

// Lazy load tab components for code splitting
const FeedTab = lazyWithReload(() => import('../feed/FeedTab').then(module => ({ default: module.FeedTab })));
const ActiveUsersTab = lazyWithReload(() => import('../users/ActiveUsersTab').then(module => ({ default: module.ActiveUsersTab })));
const ChatTab = lazyWithReload(() => import('../chat/ChatTab').then(module => ({ default: module.ChatTab })));
const ProfileTab = lazyWithReload(() => import('../profile/ProfileTab').then(module => ({ default: module.ProfileTab })));
const DuelsTab = lazyWithReload(() => import('@/pages/duels'));

export type TabType = 'local' | 'active' | 'chat' | 'duels' | 'profile';

// Loading fallback component
function TabLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-12">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
    </div>
  );
}

export function MainApp() {
  const [draft, setDraft] = useState('');
  const [activeTab, setActiveTab] = useState<TabType>('local');
  const queryClient = useQueryClient();
  const { onMessage } = useWebSocket();
  const { user } = useUser();

  // App-wide new-message listener: keep the chat list + unread badge fresh in
  // real time from ANY tab. Lives here (always mounted while logged in) rather
  // than in ChatTab, which is unmounted off the Chat tab — otherwise an incoming
  // message gives no immediate indication until the 30s badge poll or a refresh.
  // (The open conversation's own live update is handled by ChatWindow.)
  useEffect(() => {
    if (!onMessage) return;
    return onMessage((message) => {
      refreshForMessage(queryClient, message, user?.id);
    });
  }, [onMessage, queryClient, user?.id]);

  // Check for hash in URL to set initial tab
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    // Only set tab from hash if it exists and is valid, otherwise default to 'local'
    if (hash && ['local', 'active', 'chat', 'duels', 'profile'].includes(hash)) {
      setActiveTab(hash as TabType);
    } else {
      // Ensure we default to local tab and clear any invalid hash
      setActiveTab('local');
      if (hash) {
        window.location.hash = '';
      }
    }

    // Listen for hash changes
    const handleHashChange = () => {
      const newHash = window.location.hash.slice(1);
      if (newHash && ['local', 'active', 'chat', 'duels', 'profile'].includes(newHash)) {
        setActiveTab(newHash as TabType);
      } else {
        // If hash is cleared or invalid, default to local
        setActiveTab('local');
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  return (
    <div className="min-h-screen coffee-gradient">
      {/* Keyboard/screen-reader users can jump past the tab bar to the tab content.
          Focus the target directly rather than navigating to "#main-content": the
          URL hash drives tab selection, so a non-tab hash would reset the active
          tab to Local. preventDefault keeps the hash untouched. */}
      <a
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          const el = document.getElementById('main-content');
          el?.focus();
          el?.scrollIntoView();
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:shadow-paper-2"
      >
        Skip to content
      </a>
      <main className="container mx-auto max-w-lg relative">
        <TabNavigation activeTab={activeTab} onTabChange={setActiveTab} />
        {isVoiceNotesEnabled() && <IncomingVoiceNoteBanner />}

        <div id="main-content" tabIndex={-1} className="relative outline-none">
          <Suspense fallback={<TabLoadingFallback />}>
            {activeTab === 'local' && <FeedTab newPost={draft} setNewPost={setDraft} />}
            {activeTab === 'active' && <ActiveUsersTab />}
            {activeTab === 'chat' && <ChatTab />}
            {activeTab === 'duels' && <DuelsTab />}
            {activeTab === 'profile' && <ProfileTab />}
          </Suspense>
        </div>
      </main>
    </div>
  );
}
