/// <reference types="vite/client" />

// Vite Environment Variables
interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_ENABLE_VOICE_NOTES?: string;
  // Add other environment variables here as needed
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
