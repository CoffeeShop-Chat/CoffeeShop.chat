/// <reference types="vite/client" />

// Google Analytics 4 Type Definitions
interface GtagCommands {
  (command: 'config', targetId: string, config?: Record<string, any>): void;
  (command: 'set', targetId: string, config: Record<string, any>): void;
  (command: 'set', config: Record<string, any>): void;
  (command: 'js', date: Date): void;
  (command: 'event', eventName: string, eventParams?: Record<string, any>): void;
  (command: 'get', targetId: string, fieldName: string, callback: (value: any) => void): void;
}

interface Window {
  gtag: GtagCommands;
  dataLayer: any[];
  GA4_MEASUREMENT_ID?: string;
  /** Set by index.html only where Google Analytics may run at all. */
  startAnalytics?: () => void;
}

// Vite Environment Variables
interface ImportMetaEnv {
  readonly VITE_GA4_MEASUREMENT_ID?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_ENABLE_VOICE_NOTES?: string;
  // Add other environment variables here as needed
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
