import { MapPin } from 'lucide-react';
import { useUser } from '@/contexts/UserContext';

export function AppHeader() {
  const { user } = useUser();

  // Use explicit null/undefined checks to handle valid 0,0 coordinates at equator/prime meridian
  const hasGPS = (user?.latitude !== null && user?.latitude !== undefined &&
                  user?.longitude !== null && user?.longitude !== undefined);
  const hasCity = (user?.country && user?.city);
  const hasLocation = hasGPS || hasCity;
  const locationDisplay = hasLocation
    ? "Local Mode • Active users nearby"
    : "Global Mode • Worldwide";

  // Header is title/brand only. The former search + settings icons were removed
  // (design a11y pass §5): both were unwired no-ops — search has no feature and
  // settings duplicates Profile → App settings. bg-card (not bg-white) so the
  // raised header surface resolves in both light and dark. (design a11y pass §4)
  return (
    <header className="bg-card shadow-sm border-b border-border sticky top-0 z-40">
      <div className="flex items-center justify-between p-4">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 bg-primary rounded-full flex items-center justify-center">
            <MapPin className="text-primary-foreground w-4 h-4" />
          </div>
          <div>
            {/* Brand wordmark, not a page heading — keep one <h1> per view. */}
            <div className="font-bold text-foreground">☕ Coffeeshop</div>
            <p className="text-xs text-muted-foreground">{locationDisplay}</p>
          </div>
        </div>
      </div>
    </header>
  );
}
