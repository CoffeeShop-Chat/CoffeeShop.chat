import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { MapPin, Globe, Loader2 } from 'lucide-react';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useToast } from '@/hooks/use-toast';

interface LocationPermissionModalProps {
  onLocationGranted: (location: { latitude: number; longitude: number }) => void;
  onGlobalMode: () => void;
}

export function LocationPermissionModal({ onLocationGranted, onGlobalMode }: LocationPermissionModalProps) {
  const { requestLocation, hasLocation, latitude, longitude, loading, error } = useGeolocation();
  const { toast } = useToast();
  const [requesting, setRequesting] = useState(false);

  const handleEnableLocation = async () => {
    setRequesting(true);
    await requestLocation();
    
    if (hasLocation && latitude && longitude) {
      onLocationGranted({ latitude, longitude });
    } else if (error) {
      toast({
        title: "Location Error",
        description: error,
        variant: "destructive"
      });
    }
    setRequesting(false);
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <Card className="w-full max-w-md shadow-xl">
        <CardContent className="p-8 space-y-6">
          <div className="text-center space-y-4">
            <div className="w-20 h-20 bg-secondary rounded-full flex items-center justify-center mx-auto">
              <MapPin className="text-white text-2xl" />
            </div>
            <h2 className="text-xl font-bold text-foreground">Enable Location</h2>
            <p className="text-muted-foreground">
              Find and chat with people nearby. Your exact location is never shared.
            </p>
          </div>

          <div className="space-y-4">
            <div className="bg-success/10 border border-success rounded-xl p-4">
              <div className="flex items-center mb-2">
                <MapPin className="text-secondary mr-2 w-5 h-5" />
                <span className="font-medium text-foreground">Use My Location</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Connect with people within 50 km of your location
              </p>
            </div>

            <div className="bg-accent border border-primary rounded-xl p-4">
              <div className="flex items-center mb-2">
                <Globe className="text-primary mr-2 w-5 h-5" />
                <span className="font-medium text-foreground">Global Mode</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Chat with people worldwide based on interests only
              </p>
            </div>
          </div>

          {error && (
            <div className="bg-destructive/10 border border-destructive rounded-xl p-3">
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}

          <div className="space-y-3">
            <Button 
              onClick={handleEnableLocation}
              disabled={requesting || loading}
              className="w-full bg-secondary hover:bg-secondary/90"
            >
              {(requesting || loading) && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Enable Location Access
            </Button>
            <Button 
              variant="outline"
              onClick={onGlobalMode}
              className="w-full coffee-outline-button"
            >
              Continue in Global Mode
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
