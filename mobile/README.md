# CoffeeShop.Chat Mobile App

React Native Android application for CoffeeShop.Chat with complete feature parity to the web application.

## Project Status

**Phase 1: Core Infrastructure** ✅ COMPLETED
**Phase 2: Authentication System** ✅ COMPLETED
**Phase 3: User Profile & Onboarding** ✅ COMPLETED
**Phase 4: Discovery & Active Users** ✅ COMPLETED
**Phase 5: Messaging System** ✅ COMPLETED
**Phase 6: Community Feed** ✅ COMPLETED
**Phase 7: User Profile** ✅ COMPLETED
**Phase 8: Push Notifications** ✅ COMPLETED

### Completed Tasks

**Phase 1:**
- ✅ React Native project initialized with TypeScript
- ✅ Folder structure and path aliases configured
- ✅ Android permissions configured (location, notifications, camera)
- ✅ Core dependencies installed (navigation, TanStack Query, Paper, etc.)
- ✅ API client with manual cookie management created
- ✅ TanStack Query configuration set up
- ✅ UserContext for auth state management created
- ✅ WebSocketContext for real-time messaging created
- ✅ Basic navigation structure (bottom tabs + stack) implemented

**Phase 2:**
- ✅ OnboardingScreen with all authentication options
- ✅ LoginScreen for email/password login
- ✅ MagicLinkScreen for passwordless login
- ✅ Deep link handling for email verification (`coffeeshop://verify?token=xxx`)
- ✅ Deep link handling for magic link login (`coffeeshop://magic-link?token=xxx`)
- ✅ Form validation and error handling
- ✅ Anonymous authentication flow

**Phase 3:**
- ✅ TermsOfServiceScreen with scrollable terms and acceptance checkbox
- ✅ ProfileSetupScreen with 5-step wizard (demographics, interests, bio, location, avatar)
- ✅ InterestsSelector component with emoji icons and multi-select (3-10 interests)
- ✅ LocationSelector component with GPS, city picker, and "no location" options
- ✅ AvatarSelector component with auto-generated and upload options
- ✅ Progress indicator and step-by-step navigation
- ✅ Complete form validation for all profile fields
- ✅ Integration with backend API for profile updates

**Phase 4:**
- ✅ UserCard component with avatar, demographics, distance, interests, and match percentage
- ✅ MatchPercentage component with color-coded visual indicator
- ✅ UserActionsMenu dialog with message, rate, report, and ignore actions
- ✅ FilterSheet with distance, age range, gender, and interests filters
- ✅ ActiveUsersScreen with FlatList, pull-to-refresh, and filtering
- ✅ Integration with /api/users/active endpoint using TanStack Query
- ✅ Real-time online status calculation based on lastActive timestamp
- ✅ Complete user discovery flow with actions and filtering

**Phase 5:**
- ✅ MessageBubble component with sent/received styling and read receipts
- ✅ TypingIndicator with animated dots
- ✅ MessageInput with character count and send button
- ✅ ConversationCard with last message, timestamp, and unread badge
- ✅ ChatScreen with message history, WebSocket integration, and auto-scroll
- ✅ ConversationsScreen with pull-to-refresh and real-time updates
- ✅ Nested navigation stack for Chats tab (Conversations → Chat)
- ✅ Mark messages as read functionality
- ✅ Real-time message delivery via WebSocket
- ✅ Complete messaging system with conversation list and individual chats

**Phase 6:**
- ✅ PostCard component with author info, content, timestamp, and distance
- ✅ PostActions component with like, comment, and report buttons
- ✅ CommentBubble component for displaying comments
- ✅ CommentInput component for adding comments
- ✅ CreatePostScreen with location toggle (GPS feature ready for future)
- ✅ PostDetailsScreen with post view and comments section
- ✅ FeedScreen with posts FlatList, pull-to-refresh, and FAB
- ✅ Nested navigation stack for Feed tab (Feed → CreatePost → PostDetails)
- ✅ Like/unlike post functionality with optimistic updates
- ✅ Comment system with real-time updates
- ✅ Post reporting with reason prompt
- ✅ Complete community feed system

**Phase 7:**
- ✅ ProfileHeader component with avatar, username, stats (rating, posts, join date)
- ✅ ProfileSection component for bio, interests, location, and demographics
- ✅ SettingsOption component for reusable settings items
- ✅ ProfileScreen for viewing own profile with edit and settings actions
- ✅ EditProfileScreen for updating profile (avatar, demographics, bio, interests, location)
- ✅ SettingsScreen with account info, privacy toggles, notifications, and danger zone
- ✅ Logout functionality with session cleanup
- ✅ Delete account functionality with confirmation
- ✅ UserProfileSheet modal for viewing other users' profiles
- ✅ Nested navigation stack for Profile tab (Profile → EditProfile → Settings)
- ✅ Complete user profile system

**Phase 8:**
- ✅ Firebase Cloud Messaging (FCM) SDK installed and configured
- ✅ NotificationContext with FCM lifecycle management
- ✅ Android 13+ runtime permission handling
- ✅ Foreground notification handling (Alert dialogs)
- ✅ Background notification handling (System tray)
- ✅ Quit state notification handling (App launch)
- ✅ Deep link navigation for all notification types (message, post_like, post_comment, rating)
- ✅ FCM token generation and refresh
- ✅ Backend notification registration endpoint (POST /api/notifications/register)
- ✅ Backend notification service with Firebase Admin SDK
- ✅ Push notification triggers for messages (when the receiver is offline, or their app is not on screen — the app reports that over its connection)
- ✅ Notification preferences in Settings screen
- ✅ Firebase setup documentation
- ✅ Complete push notification system

### Architecture

#### Tech Stack
- **Framework**: React Native 0.82.1
- **Language**: TypeScript
- **Navigation**: React Navigation (Bottom Tabs + Stack)
- **State Management**: TanStack Query + Context API
- **UI Library**: React Native Paper (Material Design 3)
- **Cookie Management**: @react-native-cookies/cookies
- **Secure Storage**: react-native-keychain

#### Key Files Created

**Services:**
- `src/services/apiClient.ts` - API client with manual cookie and CSRF token management
- `src/services/queryClient.ts` - TanStack Query configuration

**Contexts:**
- `src/contexts/UserContext.tsx` - User authentication and session state
- `src/contexts/WebSocketContext.tsx` - Real-time messaging with auto-reconnection

**Navigation:**
- `src/navigation/AppNavigator.tsx` - App navigation structure with auth flow

**Screens:**
- `src/screens/auth/` - Authentication screens (Onboarding, Register, Login, MagicLink)
- `src/screens/onboarding/` - Profile setup screens (TermsOfService, ProfileSetup)
- `src/screens/main/ActiveUsersScreen.tsx` - User discovery with filtering
- `src/screens/main/ConversationsScreen.tsx` - Conversations list
- `src/screens/main/ChatScreen.tsx` - Individual chat with real-time messaging
- `src/screens/main/FeedScreen.tsx` - Community feed with posts
- `src/screens/main/CreatePostScreen.tsx` - Create new post
- `src/screens/main/PostDetailsScreen.tsx` - Post view with comments
- `src/screens/main/ProfileScreen.tsx` - Own profile view with stats
- `src/screens/main/EditProfileScreen.tsx` - Edit profile form
- `src/screens/main/SettingsScreen.tsx` - App settings and account management

**Components:**
- `src/components/InterestsSelector.tsx` - Multi-select interests with emoji icons
- `src/components/LocationSelector.tsx` - GPS/city/none location picker
- `src/components/AvatarSelector.tsx` - Auto-generated or upload avatar
- `src/components/UserCard.tsx` - User preview card with match percentage
- `src/components/MatchPercentage.tsx` - Color-coded match indicator
- `src/components/UserActionsMenu.tsx` - User action dialog
- `src/components/FilterSheet.tsx` - Advanced user filtering
- `src/components/MessageBubble.tsx` - Message display with read receipts
- `src/components/MessageInput.tsx` - Message composition input
- `src/components/ConversationCard.tsx` - Conversation preview card
- `src/components/TypingIndicator.tsx` - Animated typing dots
- `src/components/PostCard.tsx` - Post preview with author and actions
- `src/components/PostActions.tsx` - Like, comment, report buttons
- `src/components/CommentBubble.tsx` - Individual comment display
- `src/components/CommentInput.tsx` - Add comment input
- `src/components/ProfileHeader.tsx` - Profile header with avatar and stats
- `src/components/ProfileSection.tsx` - Bio, interests, location display
- `src/components/SettingsOption.tsx` - Reusable settings item
- `src/components/UserProfileSheet.tsx` - Modal for viewing other users

**Root:**
- `App.tsx` - Main app component with all providers

#### Path Aliases

The following path aliases are configured for easy imports:

```typescript
@/         → src/
@services/ → src/services/
@contexts/ → src/contexts/
@navigation/ → src/navigation/
@screens/  → src/screens/
@components/ → src/components/
@utils/    → src/utils/
@types/    → src/types/
@shared/   → ../shared/  (shared code from monorepo)
```

### Critical Implementation Details

#### Cookie Management

React Native **does not automatically send cookies** like web browsers. Our `apiClient.ts` implements manual cookie management:

1. Extracts cookies from API responses
2. Stores them using `@react-native-cookies/cookies`
3. Manually attaches `Cookie` header to all requests
4. Handles CSRF tokens via secure keychain storage

Sign-in data is kept **per server** (the app can talk to servers other than the default one — see
"Choosing a server" in `docs/01_development/05_mobile_app.md`): cookies are read and written for the
active server's URL, the CSRF token is in Keychain service `csrf_token:<host>`, and the cached user is
in AsyncStorage `user:<host>`. Logging out clears the active server only — never `CookieManager.clearAll()`.

#### WebSocket Authentication

WebSockets in React Native don't support custom headers. The backend must extract session cookies from the WebSocket upgrade request. Our implementation includes:

- Auto-reconnection with exponential backoff (5 attempts)
- Message queue for offline support (to be implemented)
- Separate message and messageSent event handlers

### Setup Required: Firebase Configuration

To enable push notifications, you need to configure Firebase:

1. **Create Firebase Project**
   - Go to https://console.firebase.google.com/
   - Create a new project or use existing
   - Add an Android app with package name: `com.coffeeshopmobile`

2. **Download Configuration**
   - Download `google-services.json` from Firebase Console
   - Replace `mobile/android/app/google-services.json` with your file

3. **Backend Configuration**
   - Download Firebase Admin SDK service account key from Firebase Console
   - Set environment variable: `FIREBASE_SERVICE_ACCOUNT_PATH=/path/to/serviceAccountKey.json`
   - Or set `FIREBASE_PROJECT_ID=your-project-id` for Application Default Credentials

4. **Build and Test**
   ```bash
   cd mobile/android
   ./gradlew clean
   cd ..
   npm run android
   ```

See `mobile/android/app/FIREBASE_SETUP.md` for detailed instructions.

### Next Steps: Future Enhancements

**Phase 9: Advanced Features**
- Real-time typing indicators
- User blocking
- Image/video sharing in chat
- Voice messages
- Content moderation

**Phase 10: Polish & Optimization**
- Performance tuning
- Offline support
- Error boundary implementation
- Analytics integration
- Crashlytics

### Development Setup

#### Prerequisites

1. Android Studio (latest stable)
2. JDK 17
3. Android SDK (API Level 33+)
4. Node.js 20.19.4 or newer
5. Physical Android device or emulator

#### Installation

```bash
# Install dependencies
cd mobile
npm ci

# Copy environment file
cp .env.example .env

# Edit .env and set your local IP
# Replace 10.0.2.2 with your computer's local network IP (e.g., 192.168.1.100)

# Run on Android
npm run android
```

#### Running the Backend

The mobile app connects to the existing Express backend. Make sure it's running:

```bash
# In workspace root
npm run dev
```

### Known Issues / Limitations

1. **Firebase credentials required** - Push notifications require Firebase project setup (see Setup Required section)
2. **Post likes/comments backend** - Frontend UI ready, backend implementation pending
3. **GPS location for posts** - CreatePostScreen has location toggle but needs @react-native-community/geolocation package
4. **Typing indicators** - WebSocket typing indicators are prepared but need backend support
5. **Rating API not implemented** - User rating submission needs backend endpoint
6. **Navigation types** - Some navigation calls use @ts-ignore due to type complexity
7. **Post count stats** - ProfileHeader shows post count as 0 (needs API endpoint)
8. **Privacy settings** - SettingsScreen has privacy toggles but backend integration needed

### Testing

```bash
# Run TypeScript type check
npx tsc --noEmit

# Run linter
npm run lint

# Run tests (when implemented)
npm test
```

### Project Structure

```
mobile/
├── android/              # Android native code
├── ios/                  # iOS native code (for future)
├── src/
│   ├── contexts/        # React contexts (User, WebSocket)
│   ├── navigation/      # Navigation configuration
│   ├── screens/         # Screen components (to be added)
│   ├── components/      # Reusable components (to be added)
│   ├── services/        # API client, query client
│   ├── utils/           # Utility functions
│   └── types/           # TypeScript type definitions
├── App.tsx              # Root app component
├── index.js             # Entry point
├── package.json         # Dependencies
├── tsconfig.json        # TypeScript configuration
└── babel.config.js      # Babel configuration (with path aliases)
```

### Resources

- [React Native Docs](https://reactnative.dev/docs/getting-started)
- [React Navigation](https://reactnavigation.org/)
- [TanStack Query](https://tanstack.com/query/latest/docs/react/overview)
- [React Native Paper](https://callstack.github.io/react-native-paper/)
- [React Native Firebase](https://rnfirebase.io/)

---

## Café Quotidien fonts — iOS type known-unverified

The five bundled TTFs (`mobile/assets/fonts/`) are registered for iOS (Info.plist `UIAppFonts` + pbxproj resources), **but the theme's `fontFamily` strings are Android-only names** (all except Young Serif, the name's font, whose file is named after its PostScript name `YoungSerif-Regular` so that one string resolves on both platforms; not yet seen on an iPhone screen): Android resolves a family by TTF *filename* (`BricolageGrotesque-SemiBold` etc.), while iOS resolves by the font's *internal* family/PostScript name (`Bricolage Grotesque SemiBold`, `Geist`, `JetBrains Mono`, …) — the two do not match. On iOS the Café type will therefore NOT resolve (dev builds log "Unrecognized font family"; release silently falls back to San Francisco) until the families are `Platform.select`ed or the TTF name tables are patched to match the filenames. Android is the beta target; treat iOS typography as known-broken, not done.

---

## Release build (Android)

`mobile/android/app/build.gradle`'s `release` signing config is founder-held: it looks for four Gradle properties and, when any is missing, the release build **stops with an error**. Use a debug build for local testing. Play enforces upload-key continuity across app updates, so the *first* real release must be signed with a keystore you intend to keep for the app's lifetime.

**One-time setup (founder only):**

1. Generate the upload keystore (keep the resulting file and both passwords somewhere durable — losing it is recoverable only via Play's key-reset process, and that's slow and disruptive):
   ```bash
   keytool -genkeypair -v -keystore ~/keystores/coffeeshop-upload.keystore \
     -alias coffeeshop-upload -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Add these four properties to `~/.gradle/gradle.properties` (**not** the repo — this file lives outside git and is machine-local):
   - `COFFEESHOP_UPLOAD_STORE_FILE` — absolute path to the keystore file
   - `COFFEESHOP_UPLOAD_STORE_PASSWORD` — keystore password
   - `COFFEESHOP_UPLOAD_KEY_ALIAS` — key alias (`coffeeshop-upload` above)
   - `COFFEESHOP_UPLOAD_KEY_PASSWORD` — key password

**Building:**

```bash
cd mobile/android
./gradlew :app:bundleRelease
```

- With the four properties set: produces a signed `.aab` at `mobile/android/app/build/outputs/bundle/release/app-release.aab`, signed with the upload keystore — this is what gets uploaded to the Play Console.
- Without them: the build fails in `:app:preReleaseBuild` and names the missing properties.
- Before a store build, copy the real `google-services.json` over the tracked placeholder in `mobile/android/app/`, and `git checkout --` it afterwards. With the placeholder, notifications do not work.

Verify who signed a given artifact (the tool differs by format — `apksigner` cannot parse `.aab` App Bundles, and `keytool -printcert -jarfile` cannot parse v2/v3-signed `.apk`s):
```bash
# .aab (bundleRelease output):
keytool -printcert -jarfile app/build/outputs/bundle/release/app-release.aab

# .apk (assembleRelease output):
apksigner verify --print-certs app/build/outputs/apk/release/app-release.apk
```
Look for the signer's certificate DN — `CN=Android Debug` means a debug build; a store build should match the `coffeeshop-upload` identity you set at keystore generation.

## Play Integrity — on-device verification (manual; not in CI)
The Kotlin native module and the end-to-end Google handshake can only be validated on a real device — not in CI.

Prereqs:
- A Google Cloud project with the Play Integrity API enabled.
- The app uploaded to Play Console (internal testing track) and linked to that Cloud project.
- `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` in `android/gradle.properties` set to the Cloud project NUMBER (not the ID). The committed `0` placeholder MUST be replaced or token requests fail with an auth error.
- The server running with `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` set.

Verify:
1. Install a Play-distributed build on a genuine device (Play-installed → PLAY_RECOGNIZED; or use a Play Console license-test account on an internal-testing build).
2. Play a human-vs-human duel and submit an answer.
3. Confirm the answer request carried `x-attestation-token` + `x-attestation-platform: android`.
4. Confirm the server logs no `[attestation] Play Integrity decode failed`, the participant's `earn_attested` flips true, and Beans are credited on finalize.
5. Negative: an emulator / rooted device / sideloaded build must NOT earn (verdict fails) — confirm `earn_attested` stays false.

Known unknowns to check first (can't be verified without a build):
- **New Architecture interop:** the app has `newArchEnabled=true`; the module is a legacy `ReactPackage`/`ReactContextBaseJavaModule` run through RN's interop layer. If `NativeModules.PlayIntegrity` is `null` at runtime, either disable new-arch interop for it or migrate it to a TurboModule spec.
- **Integrity API import path:** confirm `com.google.android.play.core.integrity.IntegrityManagerFactory` / `IntegrityTokenRequest` resolve against `com.google.android.play:integrity:1.4.0` on first Gradle sync; Google has shifted this package across versions — fix the import if it doesn't resolve.
- **BuildConfig:** `buildFeatures { buildConfig true }` was added; confirm `BuildConfig.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` generates.

---

## App Attest (iOS) — on-device verification

The `AppAttest` Swift native module + the iOS branch of `getAttestationToken` can only
be verified on a real iOS device — not in CI/JS tests (the Simulator reports
`isSupported == false`). Full Xcode/entitlement setup is in
`ios/CoffeeShopMobile/APP_ATTEST_SETUP.md`. Verification checklist:

1. Complete the Xcode setup (`APP_ATTEST_SETUP.md`): add `AppAttest.swift`/`AppAttest.m`
   to the target, the bridging header, and set
   `com.apple.developer.devicecheck.appattest-environment` (`development` for
   dev/TestFlight, `production` for App Store) with the App Attest capability on the
   App ID.
2. Match the server: `development` ⇄ `APP_ATTEST_ALLOW_DEVELOPMENT=true`; `production`
   ⇄ `false`. The server must have `APP_ATTEST_APP_ID=<TeamID>.<bundleId>` set.
3. Build to a real device (App Attest is unavailable in the Simulator).
4. Play a duel and submit an answer. Expect: the first answer lazily registers a key
   (`POST /api/attestation/ios/challenge` + `/register` succeed) and stores the keyId
   in AsyncStorage; the answer sends `x-attestation-token` + `x-attestation-platform: ios`;
   the server flips `earnAttested` and credits Beans.
5. Self-heal: an uninstall clears the keyId (re-registers next launch); an invalid/cleared
   Secure-Enclave key (`INVALID_KEY`) clears the stored keyId so the next earn re-registers.

---

## App Links — on-device verification (manual; not in CI)

Emailed magic links are `https://coffeeshop.chat/magic-link/<token>`. The `autoVerify`
https intent-filter in `AndroidManifest.xml` (host `coffeeshop.chat`, `pathPrefix=/magic-link`)
makes tapping one open the app instead of the browser; `deepLinkHandler` then consumes the
token at `GET /api/auth/magic-link/:token`, which sets the session cookie and returns the user
(logged in). Domain verification can only be confirmed on a real device / emulator.

Prereqs:
- **PR-A's `assetlinks.json` must be live on prod.** The server serves
  `GET https://coffeeshop.chat/.well-known/assetlinks.json` (`server/wellKnown.ts`); Android
  fetches it at install time to verify the domain delegates URL handling to
  `com.coffeeshopmobile`. If it isn't reachable over https, verification fails and links open
  in the browser.
- **Cert fingerprint must match the installed build, and prod publishes NONE by default.** As of the
  PR-A security fix, `server/wellKnown.ts#resolveCertFingerprints` serves an **empty**
  `sha256_cert_fingerprints` array in production unless `ANDROID_CERT_SHA256_FINGERPRINTS` is set — so
  App-Links verification fails for *every* build (including debug) until you configure it. For on-device
  QA against prod, set `ANDROID_CERT_SHA256_FINGERPRINTS` to the installed build's fingerprint (the
  `DEBUG_CERT_SHA256_FINGERPRINT` constant's value for a debug build, or the upload/Play-signing
  fingerprint for a release build; comma-separated, and append rather than replace when both must
  verify). In dev/test the debug fingerprint is still the default, so local App-Links work needs no
  env var.

Verify:
1. Install the app on a device/emulator, then check the verified state:
   ```bash
   adb shell pm get-app-links com.coffeeshopmobile
   ```
   Expect `coffeeshop.chat` listed as `verified` (a re-verify can be forced with
   `adb shell pm verify-app-links --re-verify com.coffeeshopmobile`).
2. From the Magic Link screen, send a link to a real inbox.
3. Tap the `https://coffeeshop.chat/magic-link/<token>` link in the email — the app should open
   directly (no browser, no disambiguation dialog) and land logged in.
4. Negative: if the domain shows `1024` (unverified) instead of `verified`, assetlinks.json isn't
   reachable or the fingerprint doesn't match the installed build — links will fall back to the
   browser.

---

## Choose a server — on-device verification (manual; not in CI)

The app can talk to a server other than the default one. Jest covers the address handling, the
two screens, the switch, and the push / Bean / Terms rules; what it cannot show is real cookies,
real navigation after a switch, and the share link reaching the app.

Use two **local** servers, never production. They need two host names, because cookies are kept
per host name and ignore the port: `10.0.2.2:5001` (the dev default) and
`http://<your LAN address>:5002`.

1. `USE_PRODUCTION_SERVER = false`; `PORT=5001 npm run dev` and `PORT=5002 npm run dev`;
   rebuild the app (`npm run android`); `adb shell pm clear com.coffeeshopmobile`.
2. Under the welcome card: "SERVER · 10.0.2.2:5001" and "Use a different server". Sign up.
3. Settings → Switch server → `http://<LAN>:5002` → Check server → the confirmation screen
   (name, operator, contact, joining rule, the warning, what does not work) → Continue to their
   Terms → the other server's welcome screen. Sign up there.
4. Settings there says "Push notifications are not available on this server".
5. Settings → Switch server → tap `10.0.2.2:5001` under "Servers you have used" → straight in,
   still signed in. Switch back the same way → still signed in there too.
6. Log out on one server; the other stays signed in.
7. `adb shell am start -W -a android.intent.action.VIEW -d "coffeeshop://server/http://<LAN>:5002" com.coffeeshopmobile`
   → Choose a server with the address filled in, nothing switched. Repeat after
   `adb shell am force-stop com.coffeeshopmobile` (cold start).
8. Unreachable (`http://10.0.2.2:5999`), not a server (any other web server — e.g.
   `python3 -m http.server 5003`, then `http://10.0.2.2:5003`; an outside site only works if the
   emulator has internet), too new (start a server with `API_VERSION = 2` in
   `shared/constants.ts`, uncommitted) each show their own message.
9. On the second server, start sign-up, stop that server before the Terms step, continue: the
   Terms step shows an error and "Try again" with Accept disabled; start the server, Try again.

One step uses the real address, in a release build, and changes nothing there. On
`coffeeshop.chat`, type `www.coffeeshop.chat` and press Check server. Expected: "You are already on
this server." If the confirmation screen opens with the `www` address, the final address after a
redirect is not reaching the app (on Android: `ServerInfoAddressInterceptor.kt`). Do not press its
button. Repeat after every React Native upgrade.

Last run: 2026-12-09, Android emulator, debug build 1.5 — every step above passed.

Tips learned on that run: type addresses slowly (`adb shell input text` drops characters in this
field on a slow emulator — check the field before pressing Check server); dismiss React Native's
debug banners, which sit over the tab bar; and if Android shows "isn't responding" while the
app's threads are idle (seen once, not reproducible), press Wait.

Known unknowns: iOS has been run under Jest only; a release build refuses `http://`, so these
steps need real https servers there.

A fork that wants its own default server changes `RELEASE_SERVER` in
`src/services/serverStore.ts`, and for push and Bean earning also its Firebase project and store
listing.

---

## Invite gate — on-device verification (manual; not in CI)

The closed-beta invite gate (`OnboardingScreen.tsx` welcome signal + `InviteScreen.tsx` +
`inviteApi.ts`) is straightforward enough that Jest covers its logic, but the end-to-end flow —
welcome signal → gate check → code entry or request form → threading `inviteCode` into account
creation — is worth walking on a real emulator/device before each release.

Prereqs:
- A local server running with `INVITE_GATE_ENABLED=true` (gate-on) and, separately, a run with
  it unset/false (gate-off) to exercise the self-skip path. These variables only set the initial
  rule: once a rule is saved, set it in the admin panel's Joining tab instead.
- Local-server targeting: see the one-flip `config/devServer.ts` workflow below.
- A valid invite code minted against whichever DB the server points at:
  ```bash
  DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --count 1 --label "device-test"
  ```

Verify (gate-on):
1. Launch the app fresh (unauthenticated). Confirm the welcome screen (`OnboardingScreen`) shows
   an `Eyebrow` "invite only" above the title and a one-line note under Quick Start ("The beta is
   invitation-only — you'll enter your code next, or you can request one."). Tap "Start Brewing
   Connections" — confirm `InviteScreen` is the next screen shown, with a brief loading spinner
   while `joinApi.policyCached()` resolves. Check the server log: only **one**
   `GET /api/join/policy` hit should appear across both screens — `policyCached()` shares
   the single fetch between the welcome screen and `InviteScreen` (a failed fetch is not cached
   and would be retried by the next screen).
2. Enter an invalid code — confirm the inline error copy matches the web `InviteStep`'s wording.
3. Enter the valid minted code — confirm it proceeds to `Landing`, and that `Landing` → `Terms`
   → `Location` → account creation succeeds (the code has threaded through `AnonymousSignupData`
   all the way to `POST /api/users/anonymous`; `Location` is now the final step, after `Terms`).
4. Consume the same code again (single-use) — confirm the now-invalid code is rejected.
5. From `InviteScreen`, use "Request an invitation" — fill email + optional message + the 18+
   checkbox — confirm a generic success confirmation (no enumeration signal) and, separately,
   trigger the rate limit (4th request in an hour) to confirm the distinct 429 copy.
6. Negative — creation-time gate rejection: if a code becomes stale between validation and
   submission (e.g. revoked or claimed by another device mid-flow), confirm the
   `POST /api/users/anonymous` 403 ("invite code") shows the "Invite code no longer valid" alert
   and, on OK, reloads the rule and restarts from the welcome screen (Onboarding → Invite) rather than dead-ending. Reproduce on-device by
   validating a code, continuing to `Location`, then flipping that code's `revoked` column (or
   consuming it from another session) before tapping "Start brewing" — a code that's already
   consumed *before* validation fails earlier, at the inline `InviteScreen` step, not here.

Verify (gate-off):
1. With `INVITE_GATE_ENABLED` unset/false on the server (or the rule set to open in the admin panel's Joining tab), launch the app fresh and confirm the
   welcome screen shows no eyebrow and no invite-only note, then confirm `InviteScreen`
   self-skips via `navigation.replace('Landing', {})` — the user never sees the gate, and
   back-navigation from `Landing` does not return to it.

Verify (joining rules — nearby):
1. Point the app at a local server (`USE_PRODUCTION_SERVER = false`, server on `DEV_SERVER_PORT`) and set the
   rule in the web admin panel's Joining tab: venue `23.8103, 90.4125`, radius `500`.
2. `adb shell pm clear com.coffeeshopmobile` between runs — the rule is fetched once per app run.
3. Inside: `adb emu geo fix 90.4125 23.8133` (longitude first) → **Check my location** → Landing.
4. Outside: `adb emu geo fix 90.4125 23.8203` → warn callout "You need to be within 500 m of …".
5. Rule "nearby or code": both blocks appear with OR between; a valid code proceeds from anywhere.
6. Deny the location permission → "The app needs your location once …".
6b. (Android 12+) Choose **Approximate** in the permission dialog → "This check needs your precise
   location. Tap Check again and allow precise location." (with "…, or enter a code." under nearby-or-code);
   **Check again** offers the upgrade to Precise and then proceeds.
6c. (iOS — needs [the locked CocoaPods setup](ios/IOS_SETUP_INSTRUCTIONS.md#step-3-install-cocoapods-dependencies), and your Firebase project's `GoogleService-Info.plist` at
   `ios/CoffeeShopMobile/GoogleService-Info.plist` (gitignored; the build fails without it). Run on the simulator on 2026-12-02 for inside / outside / refused with the
   permission set by `xcrun simctl privacy booted grant|revoke location chat.coffeeshop.app` (the bundle id was `com.coffeeshopmobile` at the time); the steps below,
   which need a tap on the system prompt, have **not** been run.) The first **Check my location**
   shows the system location prompt with the usage text from `Info.plist`. Turn **Precise** off in
   that prompt (or in Settings → CoffeeShopMobile → Location) → the app asks iOS for precise location
   once; declining it shows "This check needs your precise location. Tap Check again and allow
   precise location."; allowing it proceeds. Simulator position: Features → Location → Custom Location.
7. A walk-in who picks "anywhere" on the Location step has no stored location on the server
   (`joined_via = nearby`, `latitude`/`longitude` null): the proof position is never saved.

Verify (Terms — live ToS + offline fallback):
1. On `Terms`, confirm a brief loader is shown then the live document renders (`fetchTos()` hits
   `GET /TOS.md`) — spot-check it contains `Version: Beta-1.4` (the hardcoded summary fallback
   below does not have a version string, so this line alone disambiguates which one rendered).
2. Reproduce the offline/fallback path: reach `Terms` (past invite validation, which needs the
   network), then make `GET /TOS.md` fail — either toggle emulator airplane mode
   (`adb shell cmd connectivity airplane-mode enable`) and relaunch/remount the screen, or (faster,
   no reinstall) kill the local dev server right before tapping into `Terms` and restart it once
   the check is done. Confirm the italic "Summary — couldn't load the full Terms..." notice plus
   the bundled six-section summary renders instead, and that accepting still works normally.

Verify (Location — final signup step, `LocationSelector`):
1. **Grant path:** select "Use GPS Location" → "Get GPS Location" → grant the OS permission
   dialog → confirm a coordinate pair renders (`adb emu geo fix <lng> <lat>` sets the emulator's
   fix ahead of time) → "Start brewing" → account created → verify in the DB the new user row has
   non-null `latitude`/`longitude` and null `city`/`country`.
2. **Deny path:** select "Use GPS Location" → "Get GPS Location" → deny the OS permission dialog
   → confirm the in-app "Permission Denied" alert appears *and* the selector remains fully usable
   afterwards (switching to "Select Country & City" and picking a city still works) → "Start
   brewing" → verify the new user row has the picked city's `city`/`country`/coordinates.
3. **Anywhere path:** select "No Location (Browse All)" → "Start brewing" → verify the new user
   row has `latitude`/`longitude`/`city`/`country` all `NULL`.
4. Note: a real device's Play/location-services "Location Accuracy" prompt (separate from the
   app's own permission dialog) must be accepted for `Geolocation.getCurrentPosition` to resolve
   on some emulator images — declining it surfaces the app's own "GPS Error" alert with a
   Google-side `Location settings are not satisfied` message; this is emulator/OS plumbing, not
   an app bug.

**Local-server targeting — one-flip workflow:**
To test a dev build against a local server, edit `mobile/src/config/devServer.ts`:
1. Set `USE_PRODUCTION_SERVER = false`
2. Start the server on `DEV_SERVER_PORT` (repo root):
   ```bash
   PORT=5001 INVITE_GATE_ENABLED=true npm run dev
   ```
   (Android emulator reaches the host as `10.0.2.2`; iOS simulator as `localhost`.)
3. Revert `USE_PRODUCTION_SERVER` to `true` before committing — dev builds default to production
   on purpose so an unconfigured checkout behaves like the shipped app.
4. The flag sets the **default** server only. If a different server was chosen in the app, that choice
   is saved on the device and wins; clear it with `adb shell pm clear com.coffeeshopmobile`.

Known unknowns to check first:
- The CSRF-exempt list in `apiClient.ts` must include `/api/invite/validate` and
  `/api/invite/request` — without it, an unauthenticated POST throws client-side before ever
  reaching the server (no CSRF token exists pre-session). Already wired on this branch; confirm
  it survives future `apiClient.ts` refactors.
- **Android `npm run android` build breakage: `react-native-nitro-modules` must be a direct
  dependency.** `react-native-audio-recorder-player`'s `android/build.gradle` does
  `implementation project(":react-native-nitro-modules")`, but nitro-modules is only its
  *peerDependency* — npm auto-installs it into `node_modules`/`package-lock.json`, but RN's
  autolinking (`autolinkLibrariesFromCommand()`) only discovers packages reachable from the app's
  own `package.json` `dependencies`, not peer deps of a dependency. Symptom: Gradle fails
  evaluating `:react-native-audio-recorder-player` with `Project with path
  ':react-native-nitro-modules' could not be found`. Fixed by adding
  `"react-native-nitro-modules"` directly to `mobile/package.json` (already done); if a future
  dependency bump strips it again, re-add it and re-run `npm install`.

**Visual verification — Café Quotidien theming (light + dark), 2026-07-11:**
All five signup screens (Onboarding, Invite, Landing, Terms, Location) were walked on-emulator
in both themes per the token sheet (`docs/design/2026-07-11-mobile-auth-tokens.md`), using the
same `USE_PRODUCTION_SERVER=false` + `INVITE_GATE_ENABLED=true` local-server workflow above.
Dark mode is driven by the OS setting pre-auth (`ThemeContext` defaults to `'system'`; the
in-app light/dark/system picker in `SettingsScreen` only applies post-signup) — toggle via
`adb shell "cmd uimode night yes|no"`. Covered: gate loader, code entry + inline error, request
form + inline error + rate-limit `WarnCallout`, request confirmation; interest chips (outlined →
filled `primary`/`onPrimary` when selected) and the age `Checkbox.Item`; Terms live-markdown +
offline-fallback (italic `warnText` notice) + accepted state; Location default/GPS
permission-dialog/denied-hint (`WarnCallout`)/city-accordion states. One full signup (code →
Landing → Terms → Location → "Start brewing") completed successfully in dark mode as a
functional regression, confirming the restyle didn't break account creation.
- **Accepted deviation:** Paper's MD3 `Checkbox`/`Checkbox.Item` renders a library-drawn ripple
  shape (not a true square) even with `theme.colors.primary` applied — per the brief (task-5,
  checklist item 7) this is a known `react-native-paper` limitation, not a bug; ship as-is unless
  product flags it in the design side-by-side.
- **Fixed during this pass:** the live-fetched Terms markdown (`react-native-markdown-display`)
  carried no explicit text color, so it rendered in Android's default black — invisible against
  the light theme's white/tan card by coincidence, but a real contrast failure once the dark
  theme's dark `surfaceVariant` card was wired in. `TermsOfServiceScreen.tsx` now passes a
  `style={{text: {...}, link: {...}}}` prop to `<Markdown>` so both themes stay legible.

**Café elevation ramp (design-audit PR A, 2026-07-16):** `theme/cafeQuotidien.ts` sets
`colors.elevation` (`level0`–`level5`) in both light and dark themes to café steps (paper → card →
muted). Without it, Paper's `adaptNavigationTheme` (nav header background = `elevation.level2`)
and `Menu`/`Dialog` surfaces fall back to stock MD3's purple elevation tints instead of the café
palette — this showed up as a purple-tinted Log In header, theme menu, and dialogs before the fix.
Any new Paper theme added to this app must set the same ramp.

**Avatar tiles (design-audit PR A, 2026-07-16):** card-style avatars (Discover, Chats, Profile
header) render through `src/components/AvatarTile.tsx`, which resolves the server's avatar-proxy
path via `src/utils/avatarUrl.ts#resolveAvatarUrl` (absolutizes to the API host and requests
`?format=png`, since RN's `Image` cannot render SVG) and falls back to a stamped-initial tile when
there's no resolvable URL or the image fails to load. Do not render a raw Paper `Avatar.Image`
with `user.avatarUrl` directly — the stored value is a relative SVG-proxy path, and `Avatar.Image`
neither absolutizes it nor decodes SVG, so it renders blank.

**Error logging policy (design-audit PR B, 2026-07-16):** expected failures must not
`console.error` — that's what feeds red LogBox error chips in dev, and a routine, handled failure
shouldn't look like a crash. "Expected" means: a `401` that's really a session expiry (`UserContext`
already handles it — clears the session and routes to the welcome screen), an `AbortError` from our
own request timeout or an unmount cancelling an in-flight fetch, and a transient WebSocket `onerror`
(the socket's reconnect logic recovers on its own). All three still get a `console.log` so the
signal isn't lost, just downgraded. Anything else — a genuine unexpected failure — still
`console.error`s. See `src/services/apiClient.ts`'s request `catch` block and
`src/contexts/WebSocketContext.tsx`'s `ws.onerror` for the exemplars; follow the same expected-vs-
unexpected split when adding new request/socket error handling.

---

**Full Implementation Plan:** `.claude/plans/warm-skipping-nygaard.md`

### Mobile build dependencies

The mobile lockfile uses npm overrides while React Native 0.82, its CLI and the Markdown renderer still request older dependencies. Keep the following checks together when changing the overrides.

- The Markdown renderer uses markdown-it 14. The Terms tests render the real component and exercise links and offline fallback.
- Glob 14 and minimatch 11 support the code generation and build tools. Keep minimatch 3 for consumers using its older callable API. Babel uses the explicit aliases in `babel.config.js` because its optional root discovery expects the old glob default export.
- The Edge launcher, rimraf and test-exclude overrides replace callers of the old glob callback API. Check the CLI configuration, Jest coverage, ESLint cache and native code generation alongside both release bundles.
- The CLI parses native project metadata with fast-xml-parser. Firebase brings in gRPC.

Run `npm ci --ignore-scripts`, `npm ls --all`, `npm audit`, `npm test -- --runInBand` and `npm run lint` from `mobile` using the CI npm version. Install the repository root dependencies first for the shared TypeScript types.
