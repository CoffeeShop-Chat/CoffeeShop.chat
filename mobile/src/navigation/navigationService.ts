import {createNavigationContainerRef} from '@react-navigation/native';

export const navigationRef = createNavigationContainerRef();

export function navigate(name: string, params?: any) {
  if (navigationRef.isReady()) {
    (navigationRef as any).navigate(name, params);
  }
}

// A link can arrive before the navigator exists (a cold start from a link).
// The one most recent request waits here until the container says it is ready.
let pending: {name: string; params?: any} | null = null;

/** Like navigate(), but a request made before the navigator is ready is kept and carried out when it is. */
export function navigateWhenReady(name: string, params?: any) {
  if (navigationRef.isReady()) {
    (navigationRef as any).navigate(name, params);
  } else {
    pending = {name, params};
  }
}

/** Pass as NavigationContainer's onReady. */
export function flushPendingNavigation() {
  if (pending && navigationRef.isReady()) {
    const {name, params} = pending;
    pending = null;
    (navigationRef as any).navigate(name, params);
  }
}

export function reset(state: any) {
  if (navigationRef.isReady()) {
    navigationRef.reset(state);
  }
}
