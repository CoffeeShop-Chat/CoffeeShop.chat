# CoffeeShop.Chat Mobile - Technical Framework

## Executive Summary

React Native Android application built with TypeScript, implementing complete feature parity with the CoffeeShop.Chat web application. The app uses a modern tech stack with Material Design 3 principles, manual cookie management for authentication, and TanStack Query for server state management.

---

## 1. Architecture Overview

### 1.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        App.tsx (Root)                        │
│  - QueryClientProvider (TanStack Query)                     │
│  - UserProvider (Auth State)                                │
│  - WebSocketProvider (Real-time)                            │
│  - PaperProvider (UI Theme)                                 │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                 NavigationContainer                          │
│  - Conditional rendering based on auth state                │
│  - Deep link handling                                       │
└─────────────────────────────────────────────────────────────┘
                              │
                ┌─────────────┴─────────────┐
                ▼                           ▼
    ┌───────────────────┐       ┌───────────────────┐
    │   Auth Screens    │       │   Main App Tabs   │
    │  - Onboarding     │       │  - Discover       │
    │  - Register       │       │  - Chats          │
    │  - Login          │       │  - Feed           │
    │  - Magic Link     │       │  - Profile        │
    └───────────────────┘       └───────────────────┘
                │
                ▼
    ┌───────────────────┐
    │ Profile Setup     │
    │  - Terms          │
    │  - 5-Step Wizard  │
    └───────────────────┘
```

### 1.2 Architecture Patterns

- **Provider Pattern**: Context API for global state (User, WebSocket)
- **Component Composition**: Reusable UI components
- **Server State Management**: TanStack Query for API data
- **Conditional Navigation**: Auth state determines screen flow
- **Manual Cookie Management**: React Native requires explicit cookie handling

---

## 2. Technology Stack

### 2.1 Core Technologies

| Category | Technology | Version | Purpose |
|----------|-----------|---------|---------|
| Framework | React Native | 0.76.6 | Cross-platform mobile development |
| Language | TypeScript | 5.x | Type-safe JavaScript |
| UI Library | React Native Paper | 5.x | Material Design 3 components |
| Navigation | React Navigation | 6.x | Screen navigation & routing |
| State Management | TanStack Query | 5.x | Server state & caching |
| HTTP Client | Axios | 1.x | API requests |
| WebSocket | socket.io-client | 4.x | Real-time messaging |
| Cookie Management | @react-native-cookies/cookies | 6.x | Session persistence |
| Secure Storage | react-native-keychain | 8.x | CSRF token storage |
| Image Handling | react-native-image-picker | 7.x | Avatar upload |
| Permissions | react-native-permissions | 4.x | Location access |

### 2.2 Build Tools

- **Metro Bundler**: JavaScript bundler
- **Babel**: Transpiler with path alias support
- **TypeScript Compiler**: Type checking
- **Android Gradle**: Native build system

---

## 3. Project Structure

```
mobile/
├── android/                 # Android native code
├── ios/                     # iOS native code (future)
├── src/
│   ├── components/         # Reusable UI components
│   │   ├── AvatarSelector.tsx
│   │   ├── FilterSheet.tsx
│   │   ├── InterestsSelector.tsx
│   │   ├── LocationSelector.tsx
│   │   ├── MatchPercentage.tsx
│   │   ├── UserActionsMenu.tsx
│   │   └── UserCard.tsx
│   ├── contexts/           # React contexts
│   │   ├── UserContext.tsx
│   │   └── WebSocketContext.tsx
│   ├── navigation/         # Navigation configuration
│   │   └── AppNavigator.tsx
│   ├── screens/            # Screen components
│   │   ├── auth/           # Authentication screens
│   │   │   ├── OnboardingScreen.tsx
│   │   │   ├── RegisterScreen.tsx
│   │   │   ├── LoginScreen.tsx
│   │   │   └── MagicLinkScreen.tsx
│   │   ├── onboarding/     # Profile setup screens
│   │   │   ├── TermsOfServiceScreen.tsx
│   │   │   └── ProfileSetupScreen.tsx
│   │   └── main/           # Main app screens
│   │       └── ActiveUsersScreen.tsx
│   ├── services/           # Core services
│   │   ├── apiClient.ts
│   │   └── queryClient.ts
│   ├── utils/              # Utility functions
│   │   └── deepLinkHandler.ts
│   └── types/              # TypeScript definitions
├── App.tsx                 # Root component
├── index.js                # Entry point
├── package.json            # Dependencies
├── tsconfig.json           # TypeScript config
├── babel.config.js         # Babel config (path aliases)
└── .env                    # Environment variables
```

### 3.1 Path Aliases

```typescript
@/           → src/
@services/   → src/services/
@contexts/   → src/contexts/
@navigation/ → src/navigation/
@screens/    → src/screens/
@components/ → src/components/
@utils/      → src/utils/
@types/      → src/types/
@shared/     → ../shared/  (monorepo shared code)
```

---

## 4. State Management

### 4.1 Context API - Global State

#### UserContext (src/contexts/UserContext.tsx)

**Purpose**: Manages authentication state and user data

```typescript
interface UserContextType {
  user: UserWithInterests | null;
  setUser: (user: UserWithInterests | null) => void;
  authReady: boolean;
}
```

**Key Features**:
- Persists user data across app restarts
- Loads session on app initialization
- Provides auth state to all components
- Determines navigation flow (auth vs main app)

#### WebSocketContext (src/contexts/WebSocketContext.tsx)

**Purpose**: Manages real-time WebSocket connections

**Key Features**:
- Auto-connect when user is authenticated
- Exponential backoff reconnection (5 attempts)
- Message event handlers
- Connection status tracking
- Manual cookie attachment for auth

### 4.2 TanStack Query - Server State

**Configuration** (src/services/queryClient.ts):
```typescript
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,      // 5 minutes
      gcTime: 1000 * 60 * 30,        // 30 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
```

**Usage Pattern**:
```typescript
// Fetch data
const { data, isLoading, error, refetch } = useQuery({
  queryKey: ['activeUsers', filters],
  queryFn: async () => await apiClient.get('/api/users/active'),
  staleTime: 30000,
});

// Mutate data
const mutation = useMutation({
  mutationFn: async (userId) => await apiClient.post(`/api/users/${userId}/ignore`),
  onSuccess: () => queryClient.invalidateQueries({ queryKey: ['activeUsers'] }),
});
```

---

## 5. API Integration

### 5.1 API Client (src/services/apiClient.ts)

**Critical Implementation**: Manual cookie management

```typescript
class ApiClient {
  private async request<T>(config: AxiosRequestConfig): Promise<T> {
    // 1. Attach cookies from storage
    const cookies = await CookieManager.get(this.baseURL);
    config.headers = {
      ...config.headers,
      Cookie: this.formatCookies(cookies),
    };

    // 2. Attach CSRF token from keychain
    const csrfToken = await Keychain.getGenericPassword({ service: 'csrf-token' });
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken.password;
    }

    // 3. Make request
    const response = await this.axiosInstance.request<T>(config);

    // 4. Extract and store cookies from response
    const setCookies = response.headers['set-cookie'];
    if (setCookies) {
      await this.storeCookies(setCookies);
    }

    // 5. Extract and store CSRF token
    const newCsrfToken = response.headers['x-csrf-token'];
    if (newCsrfToken) {
      await Keychain.setGenericPassword('csrf', newCsrfToken, {
        service: 'csrf-token',
      });
    }

    return response.data;
  }
}
```

**Why Manual Cookie Management?**
- React Native doesn't automatically send cookies like browsers
- Session cookies must be manually extracted and attached
- CSRF tokens require secure storage (keychain)

### 5.2 API Methods

```typescript
// GET request
await apiClient.get<User>('/api/users/me');

// POST request with body
await apiClient.post('/api/users/interests', { interests: ['Coffee', 'Tech'] });

// PUT request
await apiClient.put('/api/user', { bio: 'Hello world' });

// DELETE request
await apiClient.delete('/api/users/123');
```

---

## 6. Navigation System

### 6.1 Navigation Structure

**Stack Navigator** (root):
- Conditionally renders auth screens, profile setup, or main app
- Handles deep link routing

**Bottom Tab Navigator** (main app):
- Discover (ActiveUsersScreen)
- Chats (placeholder)
- Feed (placeholder)
- Profile (placeholder)

### 6.2 Conditional Navigation Logic

```typescript
const needsProfileSetup = user && (!user.interests || user.interests.length === 0);

{!user ? (
  // Not authenticated → Auth screens
  <AuthScreens />
) : needsProfileSetup ? (
  // Authenticated but incomplete profile → Profile setup
  <ProfileSetupScreens />
) : (
  // Authenticated with complete profile → Main app
  <MainTabNavigator />
)}
```

### 6.3 Deep Link Handling

**Supported URLs**:
- `coffeeshop://verify?token=xxx` - Email verification
- `coffeeshop://magic-link?token=xxx` - Passwordless login

**Implementation** (src/utils/deepLinkHandler.ts):
```typescript
export function parseDeepLink(url: string): DeepLinkData {
  // Manual parsing (URL class not fully supported in RN)
  const withoutProtocol = url.replace('coffeeshop://', '');
  const [path, query] = withoutProtocol.split('?');

  // Parse query params
  const params: Record<string, string> = {};
  if (query) {
    query.split('&').forEach(param => {
      const [key, value] = param.split('=');
      if (key && value) params[key] = decodeURIComponent(value);
    });
  }

  return { type: path, token: params.token || null };
}
```

---

## 7. Authentication System

### 7.1 Authentication Methods

1. **Anonymous Authentication**
   - One-tap guest login
   - No email required
   - Limited features

2. **Email/Password Registration**
   - Form validation (email format, password 8+ chars)
   - Email verification link sent
   - Deep link handling for verification

3. **Email/Password Login**
   - Standard login flow
   - Session cookie stored

4. **Magic Link (Passwordless)**
   - Email-based authentication
   - Token sent via email
   - Deep link handling for login

### 7.2 Authentication Flow

```
User Opens App
      │
      ▼
UserContext loads session
      │
      ├─ Session found → Check profile completeness
      │                      │
      │                      ├─ Complete → Main App
      │                      └─ Incomplete → Profile Setup
      │
      └─ No session → Auth Screens
                          │
                          ├─ Anonymous → Main App (limited)
                          ├─ Register → Email verification → Profile Setup
                          ├─ Login → Check profile → Main App or Profile Setup
                          └─ Magic Link → Email → Deep link → Profile Setup
```

### 7.3 Session Persistence

- Cookies stored via `@react-native-cookies/cookies`
- CSRF token stored via `react-native-keychain`
- User data stored in UserContext
- Auto-restore on app launch

---

## 8. Component Architecture

### 8.1 Component Patterns

#### Presentational Components
- Pure UI components
- No business logic
- Receive data via props
- Examples: MatchPercentage, MessageBubble

#### Container Components
- Handle data fetching
- Manage local state
- Pass data to presentational components
- Examples: ActiveUsersScreen, ChatScreen

#### Compound Components
- Multiple sub-components working together
- Shared context
- Examples: ProfileSetupScreen (5 steps)

### 8.2 Key Components

#### UserCard (src/components/UserCard.tsx)

**Purpose**: Display user preview in discovery feed

**Props**:
```typescript
interface UserCardProps {
  user: UserWithInterests;
  onPress?: () => void;
  onActionsPress?: () => void;
}
```

**Features**:
- Avatar with online indicator (lastActive < 5 min)
- Demographics (ageRange, gender)
- Distance formatting (m/km)
- Bio preview (2 lines)
- Interests chips (first 4 + count)
- Match percentage with color coding

#### FilterSheet (src/components/FilterSheet.tsx)

**Purpose**: Advanced filtering for user discovery

**Filter Options**:
```typescript
interface FilterOptions {
  maxDistance?: number;     // 1-500 km
  interests: string[];      // Multi-select
  minAge?: number;          // 13-120
  maxAge?: number;          // 13-120
  gender?: string;          // any, male, female, non-binary
}
```

**Features**:
- Modal bottom sheet
- Real-time validation
- Apply/Reset buttons
- Persists selections

#### InterestsSelector (src/components/InterestsSelector.tsx)

**Purpose**: Multi-select interest chips

**Features**:
- Emoji icons for each interest
- Min 3, max 10 selection
- Visual feedback (selected state)
- Validation messages

---

## 9. Screen Architecture

### 9.1 Screen Structure Pattern

```typescript
export function ScreenName() {
  // 1. Hooks
  const theme = useTheme();
  const navigation = useNavigation();
  const { user } = useUser();

  // 2. Local state
  const [state, setState] = useState();

  // 3. Data fetching
  const { data, isLoading } = useQuery({ ... });

  // 4. Mutations
  const mutation = useMutation({ ... });

  // 5. Event handlers
  const handleAction = () => { ... };

  // 6. Render helpers
  const renderItem = () => { ... };

  // 7. Conditional rendering
  if (isLoading) return <Loading />;
  if (error) return <Error />;

  // 8. Main render
  return (
    <View>
      <Header />
      <Content />
      <Actions />
    </View>
  );
}
```

### 9.2 ActiveUsersScreen Architecture

**Responsibilities**:
1. Fetch active users with filters
2. Display FlatList with pull-to-refresh
3. Handle user interactions (tap, actions)
4. Show filter sheet
5. Navigate to chat

**State Management**:
- TanStack Query for user data (cached, auto-refetch)
- Local state for selected user, modals
- Filter state for query params

**User Flow**:
```
User opens Discover tab
      │
      ▼
Fetch /api/users/active with filters
      │
      ▼
Display users in FlatList
      │
      ├─ Tap user card → Open actions menu
      │                      │
      │                      ├─ Message → Navigate to chat
      │                      ├─ Rate → Show rating dialog → Submit
      │                      ├─ Report → Show reason dialog → Submit → Refresh list
      │                      └─ Ignore → Confirm → Submit → Refresh list
      │
      └─ Tap filter button → Open filter sheet → Apply → Refetch with new params
```

---

## 10. Profile Setup Flow

### 10.1 Multi-Step Wizard Pattern

**5-Step Wizard** (src/screens/onboarding/ProfileSetupScreen.tsx):

```typescript
type Step = 'demographics' | 'interests' | 'bio' | 'location' | 'avatar';

const steps: Step[] = ['demographics', 'interests', 'bio', 'location', 'avatar'];
const progress = (currentStepIndex + 1) / steps.length;
```

**Step Validation**:
```typescript
const canProceed = () => {
  switch (currentStep) {
    case 'demographics': return age && !ageError && gender;
    case 'interests': return selectedInterests.length >= 3;
    case 'bio': return bio.length >= 20 && bio.length <= 500;
    case 'location': return location !== null;
    case 'avatar': return avatarUrl !== '';
  }
};
```

### 10.2 Step-by-Step Breakdown

| Step | Component | Validation | API Calls |
|------|-----------|------------|-----------|
| 1. Demographics | TextInput (age, gender) | Age 13-120 | - |
| 2. Interests | InterestsSelector | 3-10 interests | - |
| 3. Bio | TextInput (multiline) | 20-500 chars | - |
| 4. Location | LocationSelector | Required (GPS/city/none) | - |
| 5. Avatar | AvatarSelector | Required | - |
| Submit | - | All steps valid | PUT /api/user<br>POST /api/users/interests<br>POST /api/users/location |

---

## 11. Data Models

### 11.1 Shared Types (from ../shared/schema.ts)

**User** (base type):
```typescript
{
  id: string;
  username: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  avatarUrl: string | null;
  replitAuthId: string | null;
  ageRange: string | null;        // NOT 'age' (varchar, e.g., "18-25")
  gender: string | null;
  bio: string | null;
  latitude: number | null;
  longitude: number | null;
  district: string | null;        // Deprecated
  country: string | null;
  city: string | null;
  isRegistered: boolean;
  lastActive: Date;
  createdAt: Date;
  updatedAt: Date;
  averageRating: number | null;
  ratingCount: number | null;
}
```

**UserWithInterests** (extended type):
```typescript
type UserWithInterests = User & {
  interests: string[];
  distance?: number;          // Calculated by backend
  matchPercentage?: number;   // Calculated by backend
}
```

### 11.2 Local Types

**FilterOptions**:
```typescript
interface FilterOptions {
  maxDistance?: number;
  interests: string[];
  minAge?: number;
  maxAge?: number;
  gender?: string;
}
```

**LocationData**:
```typescript
interface LocationData {
  latitude: number;
  longitude: number;
  city?: string;
}
```

---

## 12. Styling System

### 12.1 React Native Paper Theme

**Material Design 3** principles:
- Elevation-based shadows
- Rounded corners (8px standard)
- Color scheme from theme
- Typography variants

**Theme Usage**:
```typescript
const theme = useTheme();

<Text style={{ color: theme.colors.primary }}>Hello</Text>
<Surface elevation={2}>Content</Surface>
<Button mode="contained">Submit</Button>
```

### 12.2 StyleSheet Pattern

```typescript
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F5F5F5',
  },
  card: {
    marginHorizontal: 16,
    marginVertical: 8,
    borderRadius: 12,
  },
  text: {
    fontSize: 16,
    fontWeight: '600',
    color: '#333',
  },
});
```

**Conventions**:
- Use StyleSheet.create for performance
- Keep styles at bottom of file
- Group related styles together
- Use theme colors when possible

---

## 13. Form Validation

### 13.1 Real-Time Validation Pattern

```typescript
// Email validation
const emailError = email && !email.includes('@');

// Password validation
const passwordError = password && password.length < 8;

// Age validation
const ageNum = parseInt(age);
const ageError = age && (isNaN(ageNum) || ageNum < 13 || ageNum > 120);

// Render with error state
<TextInput
  value={email}
  onChangeText={setEmail}
  error={!!emailError}
/>
<HelperText type="error" visible={!!emailError}>
  Please enter a valid email address
</HelperText>
```

### 13.2 Validation Rules

| Field | Rules |
|-------|-------|
| Email | Must contain '@' |
| Password | Min 8 characters |
| Age | 13-120 |
| Interests | 3-10 selections |
| Bio | 20-500 characters |
| Distance | 1-500 km |

---

## 14. Error Handling

### 14.1 API Error Handling

```typescript
try {
  const response = await apiClient.post('/api/endpoint', data);
  // Success
} catch (err: any) {
  // Extract error message
  const message = err.response?.data?.message || err.message || 'Unknown error';

  // Show to user
  Alert.alert('Error', message);

  // Or set local state
  setError(message);
}
```

### 14.2 Query Error Handling

```typescript
const { data, error, isError } = useQuery({
  queryKey: ['users'],
  queryFn: fetchUsers,
});

if (isError) {
  return (
    <ErrorView>
      <Text>Error: {error.message}</Text>
      <Button onPress={refetch}>Retry</Button>
    </ErrorView>
  );
}
```

### 14.3 Form Submission Error Handling

```typescript
const [loading, setLoading] = useState(false);
const [error, setError] = useState<string | null>(null);

const handleSubmit = async () => {
  setLoading(true);
  setError(null);

  try {
    await apiClient.post('/api/endpoint', formData);
    // Success - navigate or update state
  } catch (err: any) {
    setError(err.message || 'Failed to submit');
    setLoading(false);  // Keep loading state if success navigates away
  }
};
```

---

## 15. Performance Optimizations

### 15.1 FlatList Optimization

```typescript
<FlatList
  data={users}
  keyExtractor={item => item.id}
  renderItem={renderItem}
  initialNumToRender={10}          // Render first 10 items
  maxToRenderPerBatch={10}         // Batch rendering
  windowSize={5}                   // Viewport + 2.5 screens above/below
  removeClippedSubviews={true}     // Unmount off-screen items
  getItemLayout={(data, index) => ({
    length: ITEM_HEIGHT,
    offset: ITEM_HEIGHT * index,
    index,
  })}
/>
```

### 15.2 Query Caching

```typescript
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,    // Data fresh for 5 minutes
      gcTime: 1000 * 60 * 30,      // Cache for 30 minutes
      refetchOnWindowFocus: false, // Don't refetch on focus
    },
  },
});
```

### 15.3 Image Optimization

```typescript
<Avatar.Image
  size={60}
  source={{ uri: user.avatarUrl }}
  // Auto-resizing by RN Paper
/>

// Image picker config
launchImageLibrary({
  mediaType: 'photo',
  quality: 0.8,           // 80% quality
  maxWidth: 500,          // Resize to 500px
  maxHeight: 500,
});
```

---

## 16. Security Considerations

### 16.1 Secure Storage

**CSRF Tokens**:
```typescript
// Store securely in keychain
await Keychain.setGenericPassword('csrf', token, {
  service: 'csrf-token',
  accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED,
});

// Retrieve
const credentials = await Keychain.getGenericPassword({
  service: 'csrf-token',
});
```

**Session Cookies**:
- Stored via `@react-native-cookies/cookies`
- HttpOnly cookies handled by native layer
- Secure flag for HTTPS

### 16.2 Input Validation

- Client-side validation for UX
- Backend validation for security
- Sanitize all user input
- Use TypeScript for type safety

### 16.3 API Security

```typescript
// All requests include:
// 1. Session cookie (authentication)
// 2. CSRF token (CSRF protection)
// 3. HTTPS only (in production)

config.headers = {
  Cookie: sessionCookie,
  'X-CSRF-Token': csrfToken,
  'Content-Type': 'application/json',
};
```

---

## 17. Android-Specific Considerations

### 17.1 Permissions (android/app/src/main/AndroidManifest.xml)

```xml
<!-- Location (for distance calculation) -->
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />

<!-- Camera (for avatar upload) -->
<uses-permission android:name="android.permission.CAMERA" />

<!-- Internet & Network -->
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

<!-- Notifications (future) -->
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
```

### 17.2 Permission Runtime Requests

```typescript
import { check, request, PERMISSIONS, RESULTS } from 'react-native-permissions';

const requestLocationPermission = async () => {
  const result = await request(PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION);

  if (result === RESULTS.GRANTED) {
    // Permission granted - get location
  } else if (result === RESULTS.DENIED) {
    // Permission denied - show message
  } else if (result === RESULTS.BLOCKED) {
    // Permission blocked - open settings
  }
};
```

### 17.3 Deep Link Configuration

**android/app/src/main/AndroidManifest.xml**:
```xml
<intent-filter>
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
  <data android:scheme="coffeeshop" />
</intent-filter>
```

---

## 18. Testing Strategy

### 18.1 TypeScript Type Checking

```bash
npx tsc --noEmit
```

**Purpose**: Catch type errors before runtime

### 18.2 Linting

```bash
npm run lint
```

**Purpose**: Enforce code style and best practices

### 18.3 Manual Testing Checklist

**Authentication**:
- [ ] Anonymous login works
- [ ] Email registration sends verification email
- [ ] Email verification deep link works
- [ ] Login with credentials works
- [ ] Magic link authentication works
- [ ] Session persists across app restarts

**Profile Setup**:
- [ ] All 5 steps validate correctly
- [ ] Can go back/forward between steps
- [ ] Submit creates profile and navigates to main app
- [ ] Location picker gets GPS coordinates
- [ ] Avatar selector generates and uploads images

**Discovery**:
- [ ] Active users load and display
- [ ] Pull-to-refresh fetches new data
- [ ] Filters apply and refetch data
- [ ] User actions (message, rate, report, ignore) work
- [ ] Navigation to chat works

---

## 19. Development Workflow

### 19.1 Setup

```bash
# Install dependencies
cd mobile
npm install

# Configure environment
cp .env.example .env
# Edit .env - set API_URL to your local IP

# Start Metro bundler
npm start

# Run on Android (separate terminal)
npm run android
```

### 19.2 Development Commands

```bash
# Type check
npx tsc --noEmit

# Lint
npm run lint

# Clear cache
npm start -- --reset-cache

# Clean build
cd android && ./gradlew clean && cd ..
npm run android
```

### 19.3 Hot Reloading

- **Fast Refresh**: Automatic on file save
- **Manual Reload**: Shake device → "Reload"
- **Developer Menu**: Shake device → Debug options

---

## 20. Deployment

### 20.1 Environment Configuration

**Development**: dev builds default to production on purpose. To target a local
server instead, flip `USE_PRODUCTION_SERVER = false` in
`mobile/src/config/devServer.ts` (single source for both `apiClient` and
`WebSocketContext`) — see that file's header comment for the one-flip
workflow and revert it before committing.

**Production** (.env.production):
```bash
API_URL=https://api.coffeeshop.chat
WS_URL=wss://api.coffeeshop.chat
```

### 20.2 Build Process

**Debug Build**:
```bash
cd android
./gradlew assembleDebug
# APK at: android/app/build/outputs/apk/debug/app-debug.apk
```

**Release Build**:
```bash
cd android
./gradlew assembleRelease
# APK at: android/app/build/outputs/apk/release/app-release.apk
```

### 20.3 Code Signing (Production)

1. Generate keystore
2. Configure gradle.properties
3. Update build.gradle with signing config
4. Build signed APK/AAB

---

## 21. Push Notifications (Phase 8)

### 21.1 Firebase Cloud Messaging Architecture

**Components**:
- **NotificationContext** (src/contexts/NotificationContext.tsx): Manages FCM lifecycle
- **Background Handler** (index.js): Processes notifications when app is closed
- **Deep Link Handler**: Routes users to relevant screens

**Flow**:
```
App Launch
    │
    ▼
NotificationContext initializes
    │
    ├─ Check permission status
    │
    ├─ Request permission (Android 13+)
    │
    ├─ Generate FCM token
    │
    └─ Register token with backend
```

### 21.2 Notification Types

| Type | Payload | Action | Deep Link |
|------|---------|--------|-----------|
| message | userId, username, content | Navigate to chat | coffeeshop://chat?userId=xxx |
| post_like | postId, username | Navigate to post | coffeeshop://post?postId=xxx |
| post_comment | postId, username, content | Navigate to post | coffeeshop://post?postId=xxx |
| new_post | postId | Navigate to feed | coffeeshop://feed |
| rating | rating, username | Navigate to profile | coffeeshop://profile |

### 21.3 NotificationContext API

```typescript
interface NotificationContextType {
  fcmToken: string | null;           // Current FCM device token
  hasPermission: boolean;             // Notification permission status
  requestPermission: () => Promise<boolean>;
  refreshToken: () => Promise<void>; // Force token refresh
}
```

**Usage**:
```typescript
const {fcmToken, hasPermission, requestPermission} = useNotifications();

// Request permission
const granted = await requestPermission();

// Check status
if (hasPermission) {
  console.log('Notifications enabled, token:', fcmToken);
}
```

### 21.4 Foreground Notifications

When app is in foreground, notifications are intercepted and shown as Alerts:

```typescript
messaging().onMessage(async remoteMessage => {
  Alert.alert(
    remoteMessage.notification?.title || 'New Notification',
    remoteMessage.notification?.body || '',
    [
      {text: 'Dismiss', style: 'cancel'},
      {text: 'View', onPress: () => handleNotificationPress(data)},
    ],
  );
});
```

### 21.5 Background & Quit State Notifications

Handled by `setBackgroundMessageHandler` in index.js:
- Processes notification data
- System displays notification automatically
- Tapping notification opens app and triggers deep link

### 21.6 Permission Flow

**Android 13+ (API 33)**:
```typescript
await PermissionsAndroid.request(
  PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
);
```

**Android < 13**:
- Permissions granted at install time
- No runtime request needed

### 21.7 FCM Token Registration

Tokens are registered with backend when:
1. User logs in
2. Permission is granted
3. Token is refreshed by FCM

```typescript
await apiClient.post('/api/notifications/register', {
  fcmToken: token,
  platform: 'android',
  deviceInfo: {os: 'android', osVersion: Platform.Version},
});
```

### 21.8 Deep Link Handling

**AndroidManifest.xml** deep link schemes:
```xml
<data android:scheme="coffeeshop" android:host="chat" />
<data android:scheme="coffeeshop" android:host="post" />
<data android:scheme="coffeeshop" android:host="profile" />
```

**Notification Payload Example**:
```json
{
  "notification": {
    "title": "New Message",
    "body": "You have a message from Alice"
  },
  "data": {
    "type": "message",
    "userId": "user_123",
    "username": "alice",
    "messageId": "msg_456"
  }
}
```

### 21.9 Settings Integration

**SettingsScreen** displays:
- Notification permission toggle
- FCM token (for debugging)
- Link to device notification settings

**Permission Control**:
- Users can enable/disable via device settings
- App provides quick link via `Linking.openSettings()`

### 21.10 Backend Integration

Backend must implement:
1. **Token Registration Endpoint**: `POST /api/notifications/register`
2. **FCM Admin SDK**: Send notifications via Firebase
3. **Notification Triggers**: Message sent, post liked, etc.

**Example Backend Flow**:
```
User receives message
    │
    ▼
Backend checks recipient's FCM tokens
    │
    ▼
Send notification via FCM Admin SDK
    │
    ▼
Firebase delivers to device
    │
    ▼
App receives and displays notification
```

### 21.11 Testing Notifications

**Local Testing**:
1. Get FCM token from Settings screen
2. Use Firebase Console "Cloud Messaging" → "Send test message"
3. Paste token and send

**Production Testing**:
1. Trigger real events (send message, like post)
2. Backend sends notification
3. Verify notification arrives and deep link works

---

## 22. Future Enhancements

### Phase 9: Advanced Features
- Image/video sharing in chat
- Voice messages
- User blocking
- Content moderation

### Phase 10: Polish & Optimization
- Performance tuning
- Offline support
- Error boundary implementation
- Analytics integration
- Crashlytics

---

## 22. Common Issues & Solutions

### Issue: Cookies not persisting
**Solution**: Ensure `@react-native-cookies/cookies` is linked, rebuild app

### Issue: Location permission denied
**Solution**: Check AndroidManifest.xml, request permission at runtime

### Issue: Deep links not working
**Solution**: Verify AndroidManifest.xml intent-filter, test with `adb shell am start`

### Issue: TypeScript errors after npm install
**Solution**: Restart TS server, check tsconfig.json path aliases

### Issue: Metro bundler cache issues
**Solution**: `npm start -- --reset-cache` and `cd android && ./gradlew clean`

---

## 23. Resources

### Documentation
- [React Native Docs](https://reactnative.dev/docs/getting-started)
- [React Navigation](https://reactnavigation.org/)
- [TanStack Query](https://tanstack.com/query/latest/docs/react/overview)
- [React Native Paper](https://callstack.github.io/react-native-paper/)

### Tools
- [React Native Debugger](https://github.com/jhen0409/react-native-debugger)
- [Flipper](https://fbflipper.com/)
- [Android Studio](https://developer.android.com/studio)

---

## 24. Conclusion

The CoffeeShop.Chat mobile app follows modern React Native best practices with:

✅ **Type Safety**: Full TypeScript coverage
✅ **Manual Cookie Management**: Critical for RN authentication
✅ **Proper State Management**: Context API + TanStack Query
✅ **Component Architecture**: Reusable, composable components
✅ **Material Design 3**: Consistent UI with React Native Paper
✅ **Conditional Navigation**: Auth state determines flow
✅ **Real-time Capabilities**: WebSocket integration ready
✅ **Security**: Secure storage, CSRF protection, input validation
✅ **Performance**: Optimized FlatLists, query caching, image compression

**Current Status**: Phases 1-4 completed (105 tasks)
**Next Milestone**: Phase 5 (Messaging System)

---

*Last Updated: 2025-01-27*
*Framework Version: 1.0*
*React Native Version: 0.76.6*
