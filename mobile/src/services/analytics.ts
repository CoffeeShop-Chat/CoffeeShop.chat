/**
 * Analytics Tracking Utility for React Native
 * Provides type-safe analytics tracking for the mobile application
 *
 * This service mirrors the web app's analytics functionality and can be
 * integrated with Firebase Analytics, Amplitude, or other analytics providers.
 */

// Define types for analytics events
export interface PageViewParams {
  screen_name: string;
  screen_class?: string;
}

export interface UserProperties {
  user_id?: string;
  interests?: string;
  location?: string;
  age_range?: string;
  gender?: string;
  user_type?: 'anonymous' | 'registered';
}

export interface ChatEventParams {
  message_length?: number;
  has_location?: boolean;
  chat_duration?: number;
  recipient_id?: string;
  /** 'text' (default) or 'audio' for voice messages. */
  message_type?: 'text' | 'audio';
  /** Voice-message length in seconds; only set when message_type is 'audio'. */
  audio_duration?: number;
}

export interface FeedEventParams {
  post_id?: string;
  post_type?: string;
  content_length?: number;
  feed_type?: 'local' | 'global';
}

export interface OnboardingEventParams {
  step?: string;
  completed?: boolean;
  interests_selected?: number;
}

export interface ReportEventParams {
  content_type: 'post' | 'user';
  content_id: string;
  reasons: string[];
  has_custom_reason: boolean;
}

export interface DiscoveryEventParams {
  user_id?: string;
  match_percentage?: number;
  action?: 'view' | 'ignore' | 'report' | 'message';
}

// Analytics provider interface for future extensibility
interface AnalyticsProvider {
  logEvent: (eventName: string, params?: Record<string, any>) => void;
  setUserProperties: (properties: Record<string, any>) => void;
  setUserId: (userId: string | null) => void;
}

// Default console logger for development
const consoleProvider: AnalyticsProvider = {
  logEvent: (eventName, params) => {
    if (__DEV__) {
      console.log(`[Analytics] Event: ${eventName}`, params);
    }
  },
  setUserProperties: (properties) => {
    if (__DEV__) {
      console.log('[Analytics] User Properties:', properties);
    }
  },
  setUserId: (userId) => {
    if (__DEV__) {
      console.log('[Analytics] User ID:', userId);
    }
  },
};

// Active provider (can be swapped with Firebase Analytics, etc.)
let provider: AnalyticsProvider = consoleProvider;

/**
 * Initialize analytics with a specific provider
 * Call this with Firebase Analytics or other provider in App.tsx
 */
export function initAnalytics(analyticsProvider?: AnalyticsProvider): void {
  if (analyticsProvider) {
    provider = analyticsProvider;
  }
}

/**
 * Track a screen view
 */
export function trackScreenView(params: PageViewParams): void {
  provider.logEvent('screen_view', {
    screen_name: params.screen_name,
    screen_class: params.screen_class || params.screen_name,
  });
}

/**
 * Set user properties for analytics
 */
export function setUserProperties(properties: UserProperties): void {
  provider.setUserProperties({
    interests: properties.interests,
    location: properties.location,
    age_range: properties.age_range,
    gender: properties.gender,
    user_type: properties.user_type || 'anonymous',
  });

  if (properties.user_id) {
    provider.setUserId(properties.user_id);
  }
}

/**
 * Track user creation/registration
 */
export function trackUserCreated(userId: string, properties?: UserProperties): void {
  provider.setUserId(userId);
  provider.logEvent('sign_up', {
    method: 'anonymous',
    user_id: userId,
  });

  if (properties) {
    setUserProperties(properties);
  }
}

/**
 * Track user login
 */
export function trackUserLogin(method: 'email' | 'magic_link' | 'anonymous'): void {
  provider.logEvent('login', {
    method,
  });
}

/**
 * Track chat message sent
 */
export function trackChatMessage(params?: ChatEventParams): void {
  provider.logEvent('chat_message_sent', {
    message_length: params?.message_length,
    has_location: params?.has_location || false,
    recipient_id: params?.recipient_id,
    message_type: params?.message_type || 'text',
    audio_duration: params?.audio_duration,
  });
}

/**
 * Track chat session start
 */
export function trackChatSessionStart(recipientId: string): void {
  provider.logEvent('chat_session_start', {
    recipient_id: recipientId,
  });
}

/**
 * Track feed post creation
 */
export function trackFeedPostCreated(params?: FeedEventParams): void {
  provider.logEvent('post_created', {
    post_id: params?.post_id,
    content_length: params?.content_length,
  });
}

/**
 * Track feed post view
 */
export function trackFeedPostViewed(params?: FeedEventParams): void {
  provider.logEvent('post_viewed', {
    post_id: params?.post_id,
    post_type: params?.post_type,
    feed_type: params?.feed_type,
  });
}

/**
 * Track feed type change (local/global)
 */
export function trackFeedTypeChange(feedType: 'local' | 'global'): void {
  provider.logEvent('feed_type_changed', {
    feed_type: feedType,
  });
}

/**
 * Track post like/unlike
 */
export function trackPostLike(postId: string, isLiked: boolean): void {
  provider.logEvent(isLiked ? 'post_liked' : 'post_unliked', {
    post_id: postId,
  });
}

/**
 * Track post delete
 */
export function trackPostDelete(postId: string): void {
  provider.logEvent('post_deleted', {
    post_id: postId,
  });
}

/**
 * Track onboarding flow events
 */
export function trackOnboardingStep(params: OnboardingEventParams): void {
  provider.logEvent('onboarding_step', {
    step: params.step,
    completed: params.completed || false,
    interests_selected: params.interests_selected,
  });
}

/**
 * Track onboarding completion
 */
export function trackOnboardingCompleted(): void {
  provider.logEvent('onboarding_complete');
}

/**
 * Track report submission
 */
export function trackReportSubmitted(params: ReportEventParams): void {
  provider.logEvent('report_submitted', {
    content_type: params.content_type,
    content_id: params.content_id,
    reasons_count: params.reasons.length,
    has_custom_reason: params.has_custom_reason,
  });
}

/**
 * Track user discovery events
 */
export function trackDiscoveryAction(params: DiscoveryEventParams): void {
  provider.logEvent('discovery_action', {
    user_id: params.user_id,
    match_percentage: params.match_percentage,
    action: params.action,
  });
}

/**
 * Track user ignore
 */
export function trackUserIgnored(userId: string): void {
  provider.logEvent('user_ignored', {
    user_id: userId,
  });
}

/**
 * Track user report
 */
export function trackUserReported(userId: string): void {
  provider.logEvent('user_reported', {
    user_id: userId,
  });
}

/**
 * Track star rating
 */
export function trackStarRating(userId: string, rating: number): void {
  provider.logEvent('star_rating_given', {
    user_id: userId,
    rating,
  });
}

/**
 * Track filter usage
 */
export function trackFilterApplied(filters: {
  maxDistance?: number;
  interests?: string[];
  ageRange?: {min: number; max: number};
  gender?: string;
}): void {
  provider.logEvent('filter_applied', {
    has_distance_filter: !!filters.maxDistance,
    interests_count: filters.interests?.length || 0,
    has_age_filter: !!filters.ageRange,
    has_gender_filter: !!filters.gender,
  });
}

/**
 * Track custom event
 */
export function trackEvent(
  eventName: string,
  params?: Record<string, any>
): void {
  provider.logEvent(eventName, params);
}

/**
 * Clear user data (on logout)
 */
export function clearUserData(): void {
  provider.setUserId(null);
}
