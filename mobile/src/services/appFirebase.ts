import firebase from '@react-native-firebase/app';

/**
 * The Firebase project this build was made with, or null when Firebase is not
 * really configured. Debug builds ship a placeholder google-services.json
 * ("current_key": "YOUR_API_KEY"), which counts as not configured. Never throws.
 */
export function appFirebaseProjectId(): string | null {
  try {
    const {apiKey, projectId} = firebase.app().options;
    if (!apiKey || apiKey.startsWith('YOUR_') || !projectId) {
      return null;
    }
    return projectId;
  } catch {
    return null;
  }
}
