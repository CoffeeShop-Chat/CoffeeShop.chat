import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient, apiRequest } from '@/lib/queryClient';
import { Star } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { ratingSummary } from '@/lib/ratingDisplay';

interface ClickableStarRatingProps {
  userId: string;
  conversationPartnerId?: string;
  currentUserId: string;
  showCount?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function ClickableStarRating({ 
  userId, 
  conversationPartnerId, 
  currentUserId, 
  showCount = true, 
  size = 'sm'
}: ClickableStarRatingProps) {
  const [rating, setRating] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showRatingWidget, setShowRatingWidget] = useState(false);

  // Use React Query for eligibility check so it can be invalidated when messages change
  const { data: eligibilityData } = useQuery({
    queryKey: ['/api/ratings/can-rate', userId],
    queryFn: async () => {
      const response = await fetch(`/api/ratings/can-rate/${userId}`, {
        credentials: 'include'
      });
      return response.json();
    },
    enabled: !!conversationPartnerId,
    staleTime: 300000, // Cache for 5 minutes - only refresh when rating is submitted
  });

  const canRate = eligibilityData?.canRate || false;

  useEffect(() => {
    fetchUserRating();
  }, [userId]);

  const fetchUserRating = async () => {
    try {
      const response = await fetch(`/api/users/${userId}/rating`, {
        credentials: 'include'
      });
      
      // Check if response is ok before parsing
      if (!response.ok) {
        console.error('Failed to fetch rating:', response.status);
        setRating(5.0);
        setCount(0);
        setLoading(false);
        return;
      }
      
      const data = await response.json();
      setRating(data.rating ?? null);
      setCount(data.count || 0);
    } catch (error) {
      console.error('Error fetching user rating:', error);
      // Default to 5.0 on error
      setRating(5.0);
      setCount(0);
    } finally {
      setLoading(false);
    }
  };

  const handleRatingSubmitted = () => {
    setShowRatingWidget(false);
    fetchUserRating();
    // Invalidate queries to refresh rating and eligibility
    queryClient.invalidateQueries({ queryKey: ['/api/ratings/can-rate', userId] });
    queryClient.invalidateQueries({ queryKey: ['/api/users', userId, 'rating'] });
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2">
        <div className="animate-pulse">
          <Star size={size === 'sm' ? 12 : size === 'md' ? 16 : 20} className="text-muted-foreground/40" />
        </div>
      </div>
    );
  }

  const starSize = size === 'sm' ? 12 : size === 'md' ? 16 : 20;
  const textSize = size === 'sm' ? 'text-xs' : size === 'md' ? 'text-sm' : 'text-base';

  async function submitRating(stars: number) {
    try {
      const data = await apiRequest('POST', '/api/ratings', {
        ratedUserId: userId,
        conversationPartnerId,
        rating: stars
      });

      handleRatingSubmitted();
      console.log('Rating submitted successfully:', data);
    } catch (error) {
      console.error('Error submitting rating:', error);
    }
  }

  const ratable = !!conversationPartnerId && canRate;
  const summary = ratingSummary(rating, count);

  return (
    <div className="flex items-center gap-1">
      <Popover open={showRatingWidget} onOpenChange={(o) => setShowRatingWidget(o && ratable)}>
        <PopoverTrigger asChild>
          <button
            className={`flex items-center gap-1 ${ratable ? 'cursor-pointer hover:opacity-80' : 'cursor-default'}`}
            disabled={!ratable}
            aria-label={`${summary.rated ? `Rating ${summary.value} out of 5 from ${count} ratings` : summary.text}${ratable ? ', activate to rate this user' : ''}`}
            data-testid={`rating-display-${userId}`}
          >
            <Star size={starSize} className={summary.rated ? "fill-primary text-primary" : "text-muted-foreground"} />
            <span className={`${textSize} font-medium text-muted-foreground`}>
              {summary.text}
            </span>
            {showCount && summary.rated && (
              <span className={`${textSize} text-muted-foreground`}>({count})</span>
            )}
          </button>
        </PopoverTrigger>
        {ratable && (
          <PopoverContent align="start" className="w-auto p-4 shadow-paper-3">
            <div className="flex flex-col items-center gap-3">
              <h4 className="text-sm font-medium text-foreground">Rate this user</h4>
              <div className="flex flex-col gap-1">
                {[5, 4, 3, 2, 1].map((star) => (
                  <button
                    key={star}
                    className="flex items-center gap-2 rounded p-2 transition-colors hover:bg-accent"
                    onClick={() => submitRating(star)}
                    aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                    data-testid={`rating-button-${star}`}
                  >
                    <Star size={20} className="fill-primary text-primary" />
                    <span className="text-sm text-foreground">{star}</span>
                  </button>
                ))}
              </div>
              <button
                onClick={() => setShowRatingWidget(false)}
                className="text-xs text-muted-foreground hover:text-foreground"
                data-testid="rating-cancel-button"
              >
                Cancel
              </button>
            </div>
          </PopoverContent>
        )}
      </Popover>
    </div>
  );
}
