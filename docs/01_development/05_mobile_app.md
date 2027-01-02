# Mobile App

The mobile application is a bare React Native 0.82.1 project (not Expo) located in `mobile/`. It has its own `package.json`, `node_modules`, and build toolchain, entirely independent of the root monorepo. The app connects to the same Express backend as the web client.

---

## Tech stack

| Library | Version | Role |
|---------|---------|------|
| `react-native` | 0.82.1 | Core framework |
| `react` | 19.1.1 | UI runtime |
| `@react-navigation/native` | ^7.1.22 | Navigation container |
| `@react-navigation/stack` | ^7.6.8 | Stack navigator |
| `@react-navigation/bottom-tabs` | ^7.8.7 | Bottom tab navigator |
| `@react-native-firebase/app` | ^23.5.0 | Firebase core |
| `@react-native-firebase/messaging` | ^23.5.0 | FCM push notifications |
| `@tanstack/react-query` | ^5.90.11 | Server state management |
| `react-native-paper` | ^5.14.5 | Material Design UI components |
| `react-native-geolocation-service` | ^5.3.1 | GPS location |
| `react-native-keychain` | ^10.0.0 | Secure credential storage |
| `@react-native-async-storage/async-storage` | ^1.24.0 | Local persistence |
| `react-native-permissions` | ^5.4.4 | Runtime permission requests |
| `react-native-markdown-display` | ^7.0.2 | Renders the live canonical ToS markdown on the Terms screen |
| `react-native-nitro-modules` | ^0.31.10 | Direct dep required by `react-native-audio-recorder-player`'s autolinking (Gradle needs it as a direct project dependency — see mobile/README "Known unknowns") |
| `zod` | ^4.1.13 | Runtime schema validation |
| TypeScript | ^5.8.3 | Type-checking |

---

## Theme — Café Quotidien (`mobile/src/theme/`)

The app renders in the **Café Quotidien** design system — the same warm-paper/crema system
as the web client — via `mobile/src/theme/cafeQuotidien.ts`, generated from the vendored
design export (`docs/design/2026-07-11-mobile-auth-tokens.md`, the binding token sheet;
implementation spec: `docs/superpowers/specs/2026-07-11-mobile-cafe-quotidien-theme-design.md`).

- `cafeLightTheme` / `cafeDarkTheme` — full `MD3Theme` objects (spread over
  `MD3LightTheme`/`MD3DarkTheme`), `roundness: 3`, plus four custom color roles
  (`cremaText`, `warn`, `warnText`, `success`) not part of stock MD3.
- A `configureFonts` map assigns the three bundled typefaces to MD3 variants:
  `displayLarge`/`headlineMedium` → Bricolage Grotesque SemiBold, `titleMedium` → Geist
  Medium, `bodyMedium` → Geist Regular, `labelSmall` → JetBrains Mono Regular (the mono
  eyebrow labels). MD3 variants not listed here (e.g. `displaySmall`) silently fall back to
  the system font — map a variant (or avoid it for themed headings) rather than using an
  unmapped one.
- `useAppTheme()` — a typed wrapper around Paper's `useTheme()` (`AppTheme = MD3Theme &
  {colors: MD3Theme['colors'] & {cremaText, warn, warnText, success}}`) so the four custom
  roles are usable without a per-call cast.
- Wired into `App.tsx`'s existing `ThemeContext` light/dark switch — `cafeLightTheme`/
  `cafeDarkTheme` replace the stock `MD3LightTheme`/`MD3DarkTheme`.
- **Convention (required):** every screen/component reads color via `useAppTheme()` — never
  a hardcoded hex outside `cafeQuotidien.ts` (and `theme/duelTokens.ts`, below).
  `LocationSelector`, the five auth/onboarding screens (Onboarding, Invite, Landing, Terms,
  Location), the six legacy auth/onboarding screens
  (`Login`/`ForgotPassword`/`ResetPassword`/`MagicLink`/`ProfileSetup`, themed in
  the v1.2 feedback wave) **and all five main tabs** (Discover, Chats, Feed, Profile, Duels)
  are fully converted; treat any new hex literal outside the theme modules as a bug. (The
  `BadgeChip` fixed palette in `components/badgeTheme.ts` is a documented exception.)
- Design primitives: `components/ui/Eyebrow.tsx` (mono uppercase micro-label, e.g.
  `INVITE ONLY`, `STEP 02 / 04`) and `components/ui/WarnCallout.tsx` (boxed warn-toned
  callout for rate-limits/permission-denied hints — inline field-validation errors stay in
  the plain `error` color, not `WarnCallout`).
- **Custom tab bar** — `components/CafeTabBar.tsx` themes the five main tabs (design sheet
  §0): a drop-in `Tab.Navigator` `tabBar` prop with a crema active tint + 2px top indicator,
  a hairline top border, JetBrains-Mono uppercase micro-labels, and a `tabBarBadge`
  notification dot. Built custom (not Paper's `BottomNavigation`) so the treatment is exact.
  *Follow-up:* the dot renders when a tab sets `tabBarBadge`, but no live count (unread /
  Duels-challenge) is wired into it yet. The dot size is resolved to 11px-total (a 7px
  `primary` core + a 2px `surface` ring, per sheet §0); on-device visual confirmation is
  still pending.
- **Duels follow the theme toggle** — `theme/duelTokens.ts` (a small Duels-only palette
  layered on the shared roles) replaced the retired `screens/main/duelsTheme.ts`. Its fixed
  palette meant `DuelsHubScreen`/`DuelScreen` ignored dark mode; they now render correctly in
  both light and dark. Deliberate light-mode deltas from the consolidation: four soft-tint
  rgba washes flattened to flat hexes and pine-tinted opponent avatars.
- **Accepted deviation:** Paper's MD3 `Checkbox`/`Checkbox.Item` draws a library-controlled
  ripple/check shape that isn't a true radius-6 square even with `theme.colors.primary`
  applied — a known `react-native-paper` limitation, shipped as-is; see `mobile/README.md`
  → "Visual verification — Café Quotidien theming".
- **Accepted deviation:** Paper's MD3 `Checkbox`/`Checkbox.Item` draws a library-controlled
  ripple/check shape that isn't a true radius-6 square even with `theme.colors.primary`
  applied — a known `react-native-paper` limitation, shipped as-is; see `mobile/README.md`
  → "Visual verification — Café Quotidien theming".

### Fonts (`mobile/assets/fonts/`)

Bundled as OFL-licensed assets (sources + licenses in
`mobile/assets/fonts/OFL-LICENSES.md`): Bricolage Grotesque SemiBold, Geist Regular +
Medium, JetBrains Mono Regular, and Young Serif Regular. Young Serif is the name's font
only (`wordmarkStyle` in `theme/cafeQuotidien.ts`: "CoffeeShop.Chat" on the welcome screen,
"Coffeeshop" in the step-2 headline). **Every font file is named after its PostScript name**
(`Geist-Regular.ttf`, `JetBrainsMono-Regular.ttf`): Android finds a font by its file name, iOS by
the PostScript name inside, and iOS falls back to its own font without a word. Until app build 11
three of them had other names and never showed on an iPhone; `theme/fontNames.test.ts` pins it. Linked via `mobile/react-native.config.js`
(`assets: ['./assets/fonts']`) + `react-native-asset` — Android copies the `.ttf` files into
`android/app/src/main/assets/fonts/`; iOS registers them in `Info.plist` (`UIAppFonts`) and
the Xcode project (`project.pbxproj`).

---

## Source structure (`mobile/src/`)

### Screens

Screens are organised into three sub-directories that mirror the navigation flows:

**`screens/auth/`**

| File | Description |
|------|-------------|
| `OnboardingScreen.tsx` | Welcome screen — first screen of the unauthenticated stack; shows an `Eyebrow` "invite only" (rule `code`) + a one-line note for every rule except `open` (via `joinApi.policyCached()`), nothing extra when open/unresolved; see "Closed-beta invite gate" and "Joining rules" below |
| `InviteScreen.tsx` | Join gate (closed-beta invite gate) — first gating screen of the signup flow (reached from Onboarding's "Start Brewing"); see "Closed-beta invite gate" below |
| `LoginScreen.tsx` | Email + password login (`POST /api/auth/login`); "Create New Account" leads to the normal sign-up (`InviteScreen`) |
| `ForgotPasswordScreen.tsx` | Password reset request |
| `ResetPasswordScreen.tsx` | New-password form (token from deep link) |
| `MagicLinkScreen.tsx` | Magic-link login callback |

**`screens/onboarding/`**

| File | Description |
|------|-------------|
| `OnboardingScreen.tsx` | First-run onboarding flow |
| `ProfileSetupScreen.tsx` | Profile creation (username, age, gender, interests, location) |
| `TermsOfServiceScreen.tsx` | Terms of service — renders the LIVE canonical ToS (via `tosApi.fetchTos()` + `react-native-markdown-display`); a `softbreak` rule draws a single line break inside a paragraph as a space, as the website does, because the library's default draws a new line and broke the hand-wrapped Terms in mid-sentence), falling back to a built-in summary + visible notice if the fetch fails; on accept, pre-auth signups navigate to `LocationScreen` Links inside the Terms to the other policies (`/PRIVACY.md`) open the page that draws them (`/privacy`, via `readablePolicyPath()`), and so do the Settings rows "Terms of Service" and "Privacy Policy": a browser shows a Markdown file as raw text. |
| `LocationScreen.tsx` | Final pre-auth signup step (mirrors web). Runs the server's human check first when it has one (`components/HumanCheck.tsx`, a web view on `/human-check`): choose GPS / a city / anywhere via `LocationSelector`, then create the account — "anywhere" omits location fields |

**`screens/server/`**

| File | Description |
|------|-------------|
| `ChooseServerScreen.tsx` | Type a server address (fixed `https://` prefix) or arrive with one from a `coffeeshop://server/<host>` link; "Check server" asks the server what it is. Inline errors for a bad address, an unreachable server and "not a CoffeeShop server"; a `WarnCallout` when the server needs a newer app. Opened from Settings it also lists the servers this device has used — one tap switches back |
| `ConfirmServerScreen.tsx` | Name, address, operator, contact and joining rule of the server just checked; a fixed warning that it is run by someone else; what works there and what does not. Its button is the only thing that switches server |

**`screens/main/`**

| File | Description |
|------|-------------|
| `ActiveUsersScreen.tsx` | Nearby/active users list. Loads again by itself after the phone was offline (`hooks/useRetryAfterOffline.ts`); a failed refresh keeps the people already shown |
| `ChatScreen.tsx` | Real-time chat with a user. Lays out the newest 50 messages, all of them mounted, and offers the earlier ones 50 at a time ("Show earlier messages"); someone reading further up is not pulled down by a new message and sees a "new" marker instead (`utils/chatWindow.ts`, `utils/followEnd.ts`) |
| `ConversationsScreen.tsx` | Conversation inbox |
| `FeedScreen.tsx` | Local/global post feed |
| `CreatePostScreen.tsx` | New post form |
| `PostDetailsScreen.tsx` | Post with comments |
| `ProfileScreen.tsx` | Own profile view. Same recovery after being offline as `ActiveUsersScreen` |
| `EditProfileScreen.tsx` | Profile editor — age/gender are **select-only** (picked from `AGE_RANGES`/`GENDERS`, no free text, so the submitted value always satisfies the server enum) and Save enables only when a field is actually dirty (a location-only edit now enables Save); the `InterestsSelector` min is scoped to 2 here vs 3 in `ProfileSetup`. Landed in the v1.2 feedback wave |
| `SettingsScreen.tsx` | App settings, including a Server section (current server, "Switch server") and, where push cannot work, "Push notifications are not available on this server" in place of the switch |
| `IgnoredUsersScreen.tsx` | Manage ignored users |

### Components (`mobile/src/components/`)

Shared RN UI components including `CafeTabBar` (the custom Café-themed bottom tab bar — see "Theme — Café Quotidien" above), `UserCard`, `MessageBubble`, `PostCard`, `ConversationCard`, `ProfileHeader`, `AvatarSelector`, `InterestsSelector`, `LocationSelector`, `FilterSheet`, `CommentBubble`, `CommentInput`, `MessageInput`, `TypingIndicator`, `UserActionsMenu`, `UserProfileSheet`, `SettingsOption`, `PostActions`, `MatchPercentage`, and an `index.ts` barrel export.

`components/ui/` — Café Quotidien design primitives: `Eyebrow.tsx` (mono uppercase micro-label) and `WarnCallout.tsx` (boxed warn-toned callout). See "Theme — Café Quotidien" above.

### Navigation (`mobile/src/navigation/`)

| File | Description |
|------|-------------|
| `AppNavigator.tsx` | Root navigator: authentication gate switches between Auth stack and the main Bottom Tab + Stack navigator |
| `navigationService.ts` | Imperative navigation helper (navigate without access to a component ref) |

### Contexts (`mobile/src/contexts/`)

| File | Description |
|------|-------------|
| `ServerContext.tsx` | `ServerProvider` + `useServer()`: loads the chosen server before anything else renders, and remounts everything below it when the server changes |
| `UserContext.tsx` | Auth state and user profile; hydrates AsyncStorage first, then performs a bounded cookie-session check even when no user was cached |
| `WebSocketContext.tsx` | WebSocket connection lifecycle and message dispatch |
| `ThemeContext.tsx` | Light/dark mode toggle |
| `NotificationContext.tsx` | FCM token registration and foreground notification handling |

### Services (`mobile/src/services/`)

| File | Description |
|------|-------------|
| `apiClient.ts` | Typed fetch helpers that target the same REST API as the web client, on the **active server** (`serverStore`). Cookies and the CSRF token are kept per server; `clearSession()` clears one server only |
| `serverStore.ts` | The one place that knows the server address: `DEFAULT_SERVER`, `getActiveServer()` / `setActiveServer()`, `knownServers()`, `fetchServerInfo()`, `loadActiveServerInfo()`; see "Choosing a server" below |
| `legacySignInMigration.ts` | One-time move of the pre-server-choice keys (`user`, Keychain `csrf_token`) to the default server's per-server keys, so an update signs nobody out |
| `queryClient.ts` | TanStack Query client configured for mobile (appropriate stale times and retry behaviour) |
| `joinApi.ts` | The server's joining rule: `policy()` and `policyCached()` return the rule, or `null` when it could not be read (three tries, 6 s each; never a guessed rule). One fetch per app run; only a successful load is cached, a failed one is read again on the next call. `checkNearby(lat, lng)`; see "Joining rules" below |
| `deviceLocation.ts` | `getDevicePosition()`: location permission + one fresh fix, no UI; rejects `DeviceLocationError` `denied` / `imprecise` (Android: only Approximate allowed) / `unavailable` |
| `inviteApi.ts` | Closed-beta invite gate: fail-closed `required()`, its module-cached wrapper `requiredCached()` (one fetch per app run; no screen calls it now — the welcome and join screens use `joinApi.policyCached()`), `validate(code)`, `request({email, message?, ageAttested})`; see "Closed-beta invite gate" below |
| `tosApi.ts` | `fetchTos()` GETs the active server's `/TOS.md` — the same static asset that server's web client renders; throws on a non-200, network failure, or empty body so the Terms screen owns the summary fallback |

### Config (`mobile/src/config/`)

| File | Description |
|------|-------------|
| `devServer.ts` | One-flip local-dev server targeting — `USE_PRODUCTION_SERVER` (default `true`) and `DEV_SERVER_PORT` (`5001`, matching the server `.env` `PORT`). Read only by `services/serverStore.ts`, which turns it into `DEFAULT_SERVER`; release builds always default to production regardless of these values. |

---

## Closed-beta invite gate

`InviteScreen.tsx` is the first gating screen of the unauthenticated signup stack (Onboarding →
**Invite** → Landing → Terms → Location), mirroring the web invite card (landing-page gate, with
web's standalone `InviteStep` as fallback):

- The welcome screen (`OnboardingScreen.tsx`), one tap before it, already signals the beta is
  invite-only: on mount it calls `joinApi.policyCached()` and, for rule `code`, renders
  an `Eyebrow` "invite only" above the title (every rule except `open` gets a one-line note; see "Joining rules" below). For `code` the note under Quick Start reads "The beta
  is invitation-only — you'll enter your code next, or you can request one." Nothing extra
  renders while the check is unresolved or when the rule is `open` — the welcome screen never
  blocks on the network.
- `InviteScreen` calls the same cached helper, `joinApi.policyCached()` (`GET
  /api/join/policy`, fetched once per app run and shared with the welcome screen), showing
  a loading spinner while it resolves. The check is **fail-closed** — any error (network,
  malformed body) reports the rule as `code`, so the screen never silently opens because the
  flag was unreadable.
- If the server reports rule `open`, the screen self-skips via
  `navigation.replace('Landing', {})` so the back stack doesn't return to it.
- For rules using codes, the screen offers code entry (`inviteApi.validate(code)`, copy mirrors the
  web verbatim) and a "request an invitation" form (email + optional message ≤ 500 chars + an
  18+ checkbox, generic confirmation copy, a distinct message for the 429 rate-limit response —
  `InviteRequestRateLimitError`).
- On successful validation, `inviteCode` threads through `AnonymousSignupData` → the `Landing`
  route param → `Terms` → `Location`, where accepting the location step fires the
  `POST /api/users/anonymous` request body. A creation-time 403 that is one of the joining
  refusals (invite code or near-the-venue) alerts, with wording taken from the server's message
  (`joinRefusalAlert`); its OK clears the cached rule (`joinApi.clearPolicyCache()`) and resets the
  stack to Onboarding → Invite, so the rule is reloaded and no stale routes holding the proof
  position remain. A 409 (username just taken) pops back to the existing `Landing` route and hands
  the pass back in the route params (`popTo` replaces a route's params, so it is passed explicitly).
- `apiClient.ts`'s `csrfExemptEndpoints` list includes `/api/invite/validate`,
  `/api/invite/request` and `/api/join/check` — all POSTs the unauthenticated client must be able to reach
  before any session/CSRF token exists.

See [09 Play Store Release](./09_play_store_release.md) for the closed-beta Play Console
process this gate supports, and `mobile/README.md` → "Invite gate — on-device verification"
for the manual local-testing checklist.

### Joining rules

The first gating screen (`InviteScreen`) renders by the server's joining rule from `GET /api/join/policy`:
`code` shows the invite-code entry, `nearby` shows an "I'm here" location check, `nearby_or_code` shows both,
and `open` skips the screen. The location check takes one fresh position (`services/deviceLocation.ts`),
asks `POST /api/join/check` for a yes/no, and on yes carries the position to account creation as
`joinLatitude` / `joinLongitude`. That position is proof of presence only: the server discards it after the
check, and the profile location is still chosen separately on the Location step. If the rule cannot be
read (no connection, the server restarting) the screen says "We couldn't reach the server. Check your
connection and try again." with a **Try again** button, and the welcome screen shows neither the
"invite only" eyebrow nor a joining note. The app never guesses a rule: until 2026-12-29 a failed read
counted as `code`, so an open server showed the code entry during any hiccup. The server enforces the
rule at account creation whatever the app showed. A failed read is not cached, so the next screen (or
the button) asks the server again. On Android the permission request asks for fine and coarse location together: if
the user chooses Approximate (coarse only) the screen asks for precise location instead of saying
permission was denied. **iOS:** wired, and run on the simulator on 2026-12-02 (see below for what was and was not checked). `mobile/ios/Podfile` calls
`setup_permissions(['LocationAccuracy', 'LocationWhenInUse'])` (`react-native-permissions` compiles in
only the handlers listed; re-run `pod install` after changing the list), and
`mobile/ios/CoffeeShopMobile/Info.plist` carries `NSLocationWhenInUseUsageDescription` plus
`NSLocationTemporaryUsageDescriptionDictionary` → `JoinCheck` (the key `deviceLocation.ts` passes as
`IOS_PRECISE_PURPOSE_KEY`). It also carries `NSLocationAlwaysAndWhenInUseUsageDescription`, with the
when-in-use sentence word for word: the app never asks for "always", but
`react-native-geolocation-service` contains the call and Apple checks the binary (ITMS-90683, build 10).
With "Precise: Off", `getDevicePosition` asks iOS once for precise location
for the session and rejects `'imprecise'` if the user keeps it off; if the accuracy calls themselves
fail it carries on to the fix, because the server decides who is nearby. `deviceLocation.test.ts` pins
the Podfile list and the three `Info.plist` strings. Simulator run (iPhone 17, iOS 26.1, debug build, local
server, location pre-granted or revoked with `xcrun simctl privacy`): inside the radius → continues;
outside → "You need to be within 500 m …"; permission refused → "Allow it in Settings". Not checked:
the system prompt (it cannot be tapped from a script), the "Precise: Off" path, a physical iPhone.

**Profile location (`LocationSelector`) on iOS.** Its "Use GPS" option asks for
`LOCATION_WHEN_IN_USE` on iOS and `ACCESS_FINE_LOCATION` on Android. Until 2026-12-08 it asked for
the Android permission on both, which iOS can never grant, so GPS in the profile and in the sign-up
location step could not work on an iPhone. Unlike the join check it accepts "Precise: Off": a
profile location is coarsened by the server anyway. Pinned by `LocationSelector.test.tsx`; not yet
run on a simulator or a physical iPhone.

**Android — Google's "Location Accuracy" dialog.** When that setting is off, the first fix makes
Android offer to turn it on. Both position requests (`getDevicePosition` and `LocationSelector`) pass
`FIX_OPTIONS` from `deviceLocation.ts`, which sets `forceRequestLocation: true`: a "No thanks" then
carries on with GPS alone. Without the flag `react-native-geolocation-service` fails the fix on "No
thanks" (`SETTINGS_NOT_SATISFIED`) and shows the dialog again on every retry, so a person who declined
could never pass the location check (found on production 2026-12-04, sign-up by location). Emulator
run (Pixel 9a, debug build, local server, setting off): decline → the check passes and sign-up
continues. Not checked: a physical phone indoors, where a GPS-only fix may take longer than the 15 s
timeout and end in "Couldn't get your location".

**Building for iOS at all** needed three fixes, all in the repo now: the Podfile raises any pod whose
minimum iOS is below the app's (current Xcode treats that as an error) and compiles the `fmt` pod as
C++17 (it does not compile as C++20 with current Apple clang); `AppDelegate.swift` no longer imports
`React_RCTLinking` (`RCTLinkingManager` comes with `import React`). The bundle id is `chat.coffeeshop.app` (set 2026-12-24). From 2026-12-02 it was
`com.coffeeshopmobile`, matching Android's application id, but a device build signed by a free
personal Apple team registered that id to the personal team, which blocks every other team from
using it and cannot have push. Android keeps `com.coffeeshopmobile`. The app calls
`FirebaseApp.configure()` at launch, so it needs `ios/CoffeeShopMobile/GoogleService-Info.plist`
registered in Firebase for that bundle id. The file is a member of the Xcode target and is
**gitignored**: without it the build stops with "Build input file cannot be found" instead of the app
crashing at launch. Still open: `CoffeeShopMobile.entitlements` and the `AppAttest` sources are not
wired into the target (see `mobile/ios/IOS_SETUP_INSTRUCTIONS.md`).

---

## Choosing a server

The app is not tied to one server. `services/serverStore.ts` holds the address of the **active server**
and is the only module that does; everything else asks `getActiveServer()`.

- **Default.** `DEFAULT_SERVER` is `https://coffeeshop.chat` in release builds and the `config/devServer.ts`
  switch in dev builds. A fork ships its own default by changing `RELEASE_SERVER` in `serverStore.ts`.
- **Start-up.** `ServerProvider` (`contexts/ServerContext.tsx`) reads the saved choice (AsyncStorage
  `@active_server`) before the first request and renders nothing until it has.
- **One server at a time, each with its own sign-in.** Session cookies are scoped per host by the
  platform cookie store; the CSRF token is in Keychain service `csrf_token:<host>`; the cached user is
  in AsyncStorage `user:<host>`. Nothing from one server is ever sent to another, and logging out clears
  the active server only.
- **Switching.** `useServer().switchServer(url)` saves the choice, drops the per-server caches and
  remounts the user, socket, notification and navigation trees. The server left behind keeps its
  session on the device, so switching back goes straight into the app.
- **Links.** An https verification, login or reset link is acted on only when it belongs to the active
  server; a link for another server shows a message and its token is not sent anywhere.
- **Updating from a version before server choice.** `services/legacySignInMigration.ts` moves the old
  `user` and `csrf_token` entries to the default server's keys once (marker `@signin_per_server_v1`).
- **On-device check (Android emulator, debug build, local server, 2026-12-08).** Signed up on the
  version before this change, then loaded this one without reinstalling: the app opened on the main
  tabs as the same user (profile fetched, WebSocket reconnected, no new sign-up); a message to
  TriviaBot was delivered and answered; AsyncStorage held `user:10.0.2.2:5001` and the marker only;
  after logout the welcome screen showed on two relaunches and the device's cookie store was empty
  (the Android removal by an expired cookie works over http). **Seen there, and since fixed:** on
  the first launch after the update the 5-second session check in `UserContext` logged "Session
  check timed out" although the server had answered within a second. It was not the update: when the
  Android notification-permission prompt appears at launch it puts the app in the background about
  30 ms after the check has sent its request, nothing reaches JavaScript until the prompt is
  answered, and then the response and the overdue timer arrive together. The check's timer used to
  reject outright and so beat the answer. It now only cancels the request (an answer that has
  already arrived is unaffected and is used), with a 2-second backstop for a request that never
  settles. Re-run on the emulator with the prompt left unanswered for 14 seconds: no error. Pinned
  by `UserContext.test.tsx`. **Not checked:** an https server (where the session cookie is
  `Secure`), a release build, a physical phone, iOS.
- **Choosing.** From the welcome screen ("Use a different server") or Settings ("Switch server"):
  `ChooseServerScreen` checks the address, `ConfirmServerScreen` shows who runs the server and what
  does not work there, and only its button switches. A `coffeeshop://server/<host>` link opens the
  first screen with the address filled in and switches nothing by itself. The wording on both
  screens, the welcome screen's server line and the Settings note follows the design canvas
  "Choose a server — mobile screens" (artboards 1–5) and lives in `utils/serverCopy.ts` (plus
  `joinRuleSummary` in `utils/joinPolicy.ts`), pinned by their tests. Kept apart from the canvas
  on purpose: Settings uses the existing option rows; the "On this server" lines follow what the
  server reports, so push and Beans read "Works:" on a server that supports them.
- **An address that redirects** (`www.coffeeshop.chat` → `coffeeshop.chat`). The app goes on with
  the address that answered, so that is what the confirmation screen shows and what is saved. The
  typed one would pass the check, which is a GET, and then fail at sign-up, because a 301 turns a
  POST into a GET. If it leads back to the server in use, the screen says "You are already on this
  server." iOS reports the final address in `response.url`. React Native on Android reports the
  one that was asked for, so `ServerInfoAddressInterceptor.kt` (registered in `MainApplication`,
  acts on `/api/server-info` only) passes it on in the header `X-App-Final-Url`. Jest cannot notice
  a broken interceptor: the app would only show the typed address again. Look at it on a phone after
  a React Native upgrade.
- **What differs on a server that is not the default.** Push: the device token is registered only
  when the server's `features.pushProjectId` is the Firebase project the app was built with
  (`services/pushRegistration.ts`); otherwise nothing is registered and Settings says so. Bean
  earning: no attestation headers unless `features.beanEarning` is true. Emailed login links open
  that server's website. Terms: if the server's `/TOS.md` cannot be loaded, sign-up stops — the
  built-in summary is the default server's and is never shown for another.
- **Leaving a server.** The app asks it to forget this device's push token first (best effort), so
  a notification from a server the app is no longer on cannot open the wrong conversation.
- **Running a server of your own:** [Run Your Own Server](../03_hosting/08_run_your_own_server.md).

---

## Shared types from `shared/`

The mobile app imports domain types directly from the monorepo root's `shared/schema.ts` via a Babel module-resolver alias (`@shared`). This ensures the same `User`, `Message`, `Post`, `INTERESTS`, and `AGE_RANGES` types are used across web and mobile without duplication.

---

## Firebase push notifications

The mobile app uses `@react-native-firebase/messaging` to receive FCM push notifications. The integration has two sides.

### Mobile app side

1. On first authenticated launch, `NotificationContext` requests notification permission via `react-native-permissions`.
2. If granted, it calls `messaging().getToken()` to obtain the device's FCM registration token.
3. The token is sent to the backend: `POST /api/notifications/register` with `{ fcmToken, platform: "android" | "ios", deviceInfo }`.
4. Foreground messages are intercepted by `messaging().onMessage()` and displayed as in-app alerts.
5. Background/quit-state messages are handled natively by the `@react-native-firebase/messaging` background handler registered in `index.js`.

### Backend side

The backend uses `firebase-admin` (version ^13.6.0). Initialisation is handled lazily in `server/notificationService.ts`. Two credential strategies are supported:

- **Development**: set `FIREBASE_SERVICE_ACCOUNT_PATH` to the absolute path of a service account JSON file downloaded from Firebase Console → Project Settings → Service Accounts. Permissions: `chmod 600 /path/to/serviceAccountKey.json`.
- **Docker / the single-VPS production stack**: set `FIREBASE_SERVICE_ACCOUNT_JSON` to the key as one line of JSON, single-quoted in `.env.production` (`jq -c . serviceAccountKey.json` prints the line). The app container cannot see files on the host, so the path variant cannot work there. Until 2026-12-08 it also failed in any production build: the file was loaded with `require()`, which the bundled ESM server does not have; it is now read with `fs`.
- **Google infrastructure**: set `FIREBASE_PROJECT_ID` only. Application Default Credentials (ADC) are used automatically on Google Cloud Run, Cloud Functions, and similar managed environments.

`server/firebaseCredentials.ts#resolveFirebaseCredentials` decides which applies (JSON, then path, then project id) and is pure and unit-tested; an unusable key is reported by the name of its setting, never by its content. If nothing is set, the service logs a warning and push notifications are silently skipped — all other functionality continues normally. `GET /api/server-info` → `features.pushProjectId` shows from outside whether push is configured.

When a message is sent to an offline user, `sendMessageNotification(receiverId, senderUsername, content, senderId)` is called. The service fetches all active `device_tokens` for `receiverId` and sends via `admin.messaging().sendEachForMulticast()`. Tokens that FCM reports as invalid (`messaging/registration-token-not-registered`) are automatically deactivated in the `device_tokens` table.

Device tokens are stored in the `device_tokens` table:

```sql
CREATE TABLE device_tokens (
  id           UUID PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id),
  fcm_token    TEXT NOT NULL UNIQUE,
  platform     VARCHAR(20) NOT NULL,   -- 'android' or 'ios'
  device_info  JSONB,
  is_active    BOOLEAN DEFAULT true,
  created_at   TIMESTAMP DEFAULT NOW(),
  updated_at   TIMESTAMP DEFAULT NOW()
);
```

See `FIREBASE_SETUP_BACKEND.md` (root) for end-to-end setup, testing instructions, and cost notes (FCM is free with no usage limits).

---

## Running the mobile app locally

```bash
cd mobile
npm install

# Android
npm run android    # react-native run-android

# iOS (macOS only)
npm run ios        # react-native run-ios
```

By default a dev build targets production (`USE_PRODUCTION_SERVER = true` in
`mobile/src/config/devServer.ts`) so an unconfigured checkout behaves like the shipped app. To
target a local backend instead: set `USE_PRODUCTION_SERVER = false` in that file, then start the
server on `DEV_SERVER_PORT` (`5001`) from the repo root — `PORT=5001 INVITE_GATE_ENABLED=true npm run dev`. The Android
emulator reaches the host as `10.0.2.2`; the iOS simulator as `localhost`; `services/serverStore.ts` turns this single config into `DEFAULT_SERVER`, which `apiClient.ts` and `WebSocketContext.tsx` follow.
Revert before committing.

---

## Backend API compatibility

The mobile app talks to the same REST endpoints as the web client. Session authentication uses httpOnly cookies (`@react-native-cookies/cookies` provides cookie storage for React Native). CSRF tokens are fetched and attached to state-changing requests identically to the web client pattern described in [API and WebSocket Reference](./06_api_and_websocket.md).
