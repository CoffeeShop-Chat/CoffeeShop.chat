// Notification sound utility using Web Audio API

let audioContext: AudioContext | null = null;

// Initialize AudioContext lazily (must be after user interaction)
function getAudioContext(): AudioContext {
  if (!audioContext) {
    audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  return audioContext;
}

// Generate a pleasant notification beep sound
export function playNotificationSound() {
  try {
    const ctx = getAudioContext();
    
    // Create oscillator for the beep
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();
    
    // Connect nodes
    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    
    // Set frequency (800Hz - pleasant notification tone)
    oscillator.frequency.setValueAtTime(800, ctx.currentTime);
    
    // Set volume envelope (fade in and out for smoothness)
    gainNode.gain.setValueAtTime(0, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.01); // Quick fade in
    gainNode.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.1); // Hold
    gainNode.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.15); // Fade out
    
    // Play the sound
    oscillator.start(ctx.currentTime);
    oscillator.stop(ctx.currentTime + 0.15);
    
  } catch (error) {
    console.error('Failed to play notification sound:', error);
  }
}

// Settings management
const STORAGE_KEY = 'notificationSettings';

export interface NotificationSettings {
  soundEnabled: boolean;
  pushEnabled: boolean;
}

export function getNotificationSettings(): NotificationSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch (error) {
    console.error('Failed to load notification settings:', error);
  }
  
  // Default settings
  return {
    soundEnabled: true,
    pushEnabled: false
  };
}

export function saveNotificationSettings(settings: NotificationSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (error) {
    console.error('Failed to save notification settings:', error);
  }
}

// Browser Push Notification API utilities
export function isBrowserNotificationSupported(): boolean {
  return 'Notification' in window;
}

export function getBrowserNotificationPermission(): NotificationPermission {
  if (!isBrowserNotificationSupported()) {
    return 'denied';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission> {
  if (!isBrowserNotificationSupported()) {
    throw new Error('Browser notifications are not supported');
  }
  
  const permission = await Notification.requestPermission();
  return permission;
}

export function showBrowserNotification(title: string, options?: NotificationOptions): Notification | null {
  if (!isBrowserNotificationSupported() || Notification.permission !== 'granted') {
    return null;
  }
  
  try {
    return new Notification(title, options);
  } catch (error) {
    console.error('Failed to show browser notification:', error);
    return null;
  }
}
