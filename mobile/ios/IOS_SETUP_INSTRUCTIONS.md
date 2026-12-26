# iOS Setup Instructions

This document contains the steps required to complete iOS setup for the CoffeeShop mobile app.

## Prerequisites

- Apple Developer Account (for push notifications and Associated Domains)
- Firebase Console access
- Xcode installed on macOS

## Step 1: Firebase Configuration

1. Go to [Firebase Console](https://console.firebase.google.com)
2. Select your project (or create one)
3. Add an iOS app if not already added:
   - Bundle ID: `chat.coffeeshop.app`
   - The Xcode project uses this bundle ID. Firebase does not let you edit it after registering,
     so if you change the project's ID, register a new iOS app in Firebase to match.
4. Download `GoogleService-Info.plist`
5. Place the file at: `mobile/ios/CoffeeShopMobile/GoogleService-Info.plist`
   - The file is already a member of the Xcode target, so nothing needs adding in Xcode.
   - It is gitignored (`mobile/.gitignore`). Do not commit it.
   - Without it the build stops with "Build input file cannot be found".
   - To download it again later: Firebase Console → gear icon → Project settings → General → Your apps.

## Step 2: APNs Key Setup (Push Notifications)

1. Go to [Apple Developer Portal](https://developer.apple.com/account/resources/authkeys/list)
2. Create a new Key with "Apple Push Notifications service (APNs)" enabled
3. Download the `.p8` key file (save it securely - you can only download once)
4. Note the Key ID and your Team ID
5. In Firebase Console:
   - Go to Project Settings → Cloud Messaging
   - Under "Apple app configuration", upload the APNs key
   - Enter the Key ID and Team ID

## Step 3: Install CocoaPods Dependencies

Use Ruby 3.2 or newer and Bundler 4.1. Run these commands from the repository root.

```bash
cd mobile
npm ci
bundle install
cd ios
bundle exec pod install
```

Keep both `Gemfile.lock` and `ios/Podfile.lock` under version control.
CocoaPods Core 1.17.0 requires ActiveSupport below 8. The locked 7.2.4
release is still listed in [GHSA-8474-xrp6-wh69](https://github.com/advisories/GHSA-8474-xrp6-wh69).
Use this bundle only for building the app. Check for a compatible patched
release when upgrading CocoaPods.

## Step 4: Xcode Project Configuration

Open `CoffeeShopMobile.xcworkspace` (not `.xcodeproj`) in Xcode.

### Add Capabilities

1. Select the project in the navigator
2. Select the `CoffeeShopMobile` target
3. Go to "Signing & Capabilities" tab
4. Click "+ Capability" and add:
   - **Push Notifications**
   - **Associated Domains** (for Universal Links)

### Configure Associated Domains

After adding the Associated Domains capability:
1. Add: `applinks:coffeeshop.chat`

### Configure Signing

1. Select your Team in "Signing & Capabilities"
2. Ensure "Automatically manage signing" is checked
3. Verify the Bundle Identifier is `chat.coffeeshop.app`. Sign with a **paid** team: a free personal
   team cannot have push, and a device build made with one registers the bundle id to that personal
   team, after which Apple refuses it to every other team (this is why the id changed on 2026-12-24)

### Add Entitlements File Reference

The project's "Code Signing Entitlements" build setting points at
`CoffeeShopMobile/CoffeeShopMobile.entitlements` (push and Associated Domains). Until
2026-12-23 it did not: the file existed but every build was signed without it, so iOS never
gave the app a push address. Because the app is now signed with those entitlements:

1. The App ID needs the **Push Notifications** and **Associated Domains** capabilities. With
   "Automatically manage signing" and an Apple account signed in to Xcode (Settings →
   Accounts), Xcode adds them and renews the provisioning profile on the next build. Without
   an account the build stops with "Provisioning profile … doesn't include the
   aps-environment entitlement".
2. Firebase needs an Apple push key: Apple Developer → Keys → new key with "Apple Push
   Notifications service (APNs)", then Firebase console → Project settings → Cloud Messaging
   → Apple app configuration → upload the `.p8` with its Key ID and the Team ID.

## Step 5: Server-Side Universal Links (Optional)

For Universal Links to work, deploy this file to your server:

**URL:** `https://coffeeshop.chat/.well-known/apple-app-site-association`

**Content:**
```json
{
  "applinks": {
    "apps": [],
    "details": [
      {
        "appID": "TEAM_ID.chat.coffeeshop.app",
        "paths": [
          "/verify",
          "/verify/*",
          "/magic-link",
          "/magic-link/*",
          "/api/magic-link/*",
          "/api/users/verify-email/*",
          "/password-reset",
          "/password-reset/*"
        ]
      }
    ]
  }
}
```

Replace `TEAM_ID` with your Apple Developer Team ID.

**Requirements:**
- Must be served over HTTPS
- Content-Type: `application/json`
- No file extension in URL

## Step 6: Build and Run

```bash
# From mobile directory
cd mobile

# Run on iOS simulator
npm run ios

# Or run on physical device (requires device to be connected)
npm run ios -- --device
```

## Troubleshooting

### Pod Install Fails

From `mobile`, run `bundle check` and `bundle exec pod --version` to verify the
locked tools. If a pod specification is missing, run
`cd ios && bundle exec pod install --repo-update`.

### Firebase Import Errors in Swift

Ensure the Podfile has modular headers:
```ruby
pod 'FirebaseCore', :modular_headers => true
pod 'FirebaseMessaging', :modular_headers => true
pod 'GoogleUtilities', :modular_headers => true
```

### Push Notifications Not Working

1. Verify APNs key is uploaded to Firebase
2. Check device is registered (not simulator - simulators can't receive push)
3. Verify entitlements include `aps-environment`
4. Check FCM token is being generated in logs

### Deep Links Not Opening App

1. Verify URL scheme is in Info.plist (`coffeeshop`)
2. For Universal Links, verify:
   - Associated Domains capability is added
   - AASA file is accessible at `/.well-known/apple-app-site-association`
   - App is signed with correct Team ID

### Simulator Localhost Connection Issues

The app is configured to use `localhost:5000` for iOS simulator. Ensure:
1. Backend server is running on port 5000
2. No firewall blocking connections

## Files Modified for iOS Support

| File | Purpose |
|------|---------|
| `Info.plist` | URL schemes for deep linking |
| `AppDelegate.swift` | Firebase init, push notifications, deep link handlers |
| `Podfile` | Firebase pod dependencies |
| `CoffeeShopMobile.entitlements` | Push notifications and Associated Domains |

## Testing Checklist

- [ ] App builds without errors
- [ ] Deep link `coffeeshop://verify?token=test` opens app
- [ ] Push notification permission prompt appears
- [ ] FCM token is generated (check console logs)
- [ ] Push notifications received on physical device
- [ ] WebSocket connects successfully
- [ ] Session persists after app restart
