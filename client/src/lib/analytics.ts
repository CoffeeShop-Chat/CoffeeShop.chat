/**
 * Google Analytics 4 Tracking Utility
 * Provides type-safe analytics tracking for the application
 */

// Define types for analytics events
export interface PageViewParams {
  page_title?: string;
  page_location?: string;
  page_path?: string;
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
}

export interface FeedEventParams {
  post_id?: string;
  post_type?: string;
  content_length?: number;
}

export interface OnboardingEventParams {
  step?: string;
  completed?: boolean;
  interests_selected?: number;
}

// Type guard to check if GA4 is initialized
function isGA4Available(): boolean {
  return typeof window !== 'undefined' &&
         typeof window.gtag === 'function' &&
         !!window.GA4_MEASUREMENT_ID?.startsWith('G-');
}

/**
 * Track a page view
 */
export function trackPageView(params?: PageViewParams): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'page_view', {
    page_title: params?.page_title || document.title,
    page_location: params?.page_location || window.location.href,
    page_path: params?.page_path || window.location.pathname,
  });
}

/**
 * Set user properties for analytics
 */
export function setUserProperties(properties: UserProperties): void {
  if (!isGA4Available()) return;

  window.gtag('set', 'user_properties', {
    interests: properties.interests,
    location: properties.location,
    age_range: properties.age_range,
    gender: properties.gender,
    user_type: properties.user_type || 'anonymous',
  });
}

/**
 * Track user creation/registration
 */
export function trackUserCreated(_userId: string, properties?: UserProperties): void {
  if (!isGA4Available()) return;

  // Do NOT send the stable user_id to GA — for an anonymous app it's a
  // cross-session de-anonymization identifier. Track the event only. (audit A1)
  window.gtag('event', 'sign_up', {
    method: 'anonymous',
  });

  if (properties) {
    setUserProperties(properties);
  }
}

/**
 * Track chat message sent
 */
export function trackChatMessage(params?: ChatEventParams): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'chat_message_sent', {
    message_length: params?.message_length,
    has_location: params?.has_location || false,
  });
}

/**
 * Track chat session start
 */
export function trackChatSessionStart(): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'chat_session_start');
}

/**
 * Track feed post creation
 */
export function trackFeedPostCreated(params?: FeedEventParams): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'post_created', {
    post_id: params?.post_id,
    content_length: params?.content_length,
  });
}

/**
 * Track feed post view
 */
export function trackFeedPostViewed(params?: FeedEventParams): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'post_viewed', {
    post_id: params?.post_id,
    post_type: params?.post_type,
  });
}

/**
 * Track onboarding flow events
 */
export function trackOnboardingStep(params: OnboardingEventParams): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'onboarding_step', {
    step: params.step,
    completed: params.completed || false,
    interests_selected: params.interests_selected,
  });
}

/**
 * Track onboarding completion
 */
export function trackOnboardingCompleted(): void {
  if (!isGA4Available()) return;

  window.gtag('event', 'onboarding_complete');
}

/**
 * Track custom event
 */
export function trackEvent(
  eventName: string,
  params?: Record<string, any>
): void {
  if (!isGA4Available()) return;

  window.gtag('event', eventName, params);
}

/**
 * Initialize GA4 (called automatically by HTML script, but can be used for debugging)
 */
export function initGA4(): boolean {
  return isGA4Available();
}

/**
 * Get current GA4 Measurement ID
 */
export function getGA4MeasurementId(): string | undefined {
  return typeof window !== 'undefined' ? window.GA4_MEASUREMENT_ID : undefined;
}

/**
 * Everything the web app tells Google Analytics about a person: the country
 * and the account type. The Privacy Policy promises aggregate, anonymised
 * usage measurement with an approximate region — never coordinates, city,
 * user id, age range, gender or interests. Pinned by
 * tests/unit/analyticsUserProperties.test.ts.
 */
export function analyticsUserProperties(user: { country?: string | null }): UserProperties {
  return { location: user.country || undefined, user_type: 'anonymous' };
}
