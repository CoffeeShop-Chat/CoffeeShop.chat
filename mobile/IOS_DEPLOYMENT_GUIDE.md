# iOS App Build & Deployment Guide for CoffeeShop.Chat

## Overview

You already have a complete React Native mobile app at `mobile/` with full iOS project structure. This guide covers building and deploying it to **TestFlight** for beta testing.

---

## Prerequisites Checklist

- [x] macOS with Xcode installed
- [ ] Apple Developer Account ($99/year) - **You need to enroll first**
- [ ] Xcode Command Line Tools: `xcode-select --install`
- [ ] CocoaPods: `sudo gem install cocoapods`
- [ ] Node.js 20+
- [ ] Firebase project configured (for push notifications)

---

## Phase 0: Enroll in Apple Developer Program

### Step 0.1: Create Apple ID (if needed)
- Go to [appleid.apple.com](https://appleid.apple.com)
- Use an email you'll use for developer activities

### Step 0.2: Enroll in Developer Program
1. Go to [developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll)
2. Sign in with your Apple ID
3. Choose **Enroll as Individual** or **Organization**
   - Individual: Simpler, uses your name
   - Organization: Requires D-U-N-S number, shows company name
4. Pay $99/year fee
5. **Wait for approval** (usually 24-48 hours, sometimes faster)

### Step 0.3: Accept Agreements
After enrollment approval:
1. Sign in to [App Store Connect](https://appstoreconnect.apple.com)
2. Accept all required agreements (Paid Apps, etc.)
3. Complete tax and banking info (for paid apps, optional for free)

**Note**: You can proceed with local setup while waiting for enrollment approval.

---

## Phase 1: Local Environment Setup

### Step 1.1: Install Dependencies

```bash
cd mobile

# Install Node.js dependencies
npm install

# Install iOS CocoaPods dependencies
cd ios
pod install
cd ..
```

### Step 1.2: Configure Environment

```bash
# Create .env file if not exists
cp .env.example .env

# Edit .env with your API URL (production server URL)
# API_BASE_URL=https://your-production-server.com
```

### Step 1.3: Firebase iOS Setup (for Push Notifications)

1. Go to Firebase Console → Project Settings → Add iOS App
2. Bundle ID: `chat.coffeeshop.app` (or your custom bundle ID)
3. Download `GoogleService-Info.plist`
4. Add to `mobile/ios/CoffeeShopMobile/`

---

## Phase 2: Configure iOS Project in Xcode

### Step 2.1: Open Project

```bash
cd mobile/ios
open CoffeeShopMobile.xcworkspace  # Use .xcworkspace, NOT .xcodeproj
```

### Step 2.2: Configure Signing & Capabilities

1. Select `CoffeeShopMobile` target in Xcode
2. Go to **Signing & Capabilities** tab
3. Select your **Team** (Apple Developer account)
4. Check the **Bundle Identifier**: the project is set to `chat.coffeeshop.app`. If you change it,
   the Firebase iOS app and `GoogleService-Info.plist` must be registered for the new ID.
5. Enable **Automatically manage signing**

### Step 2.3: Add Required Capabilities

Add these capabilities in Xcode:
- **Push Notifications** (for FCM)
- **Background Modes** → Remote notifications
- **Associated Domains** (for deep links): `applinks:your-domain.com`

### Step 2.4: Update Info.plist

Key permissions to verify in `ios/CoffeeShopMobile/Info.plist`:
- `NSLocationWhenInUseUsageDescription` - For location-based features
- `NSMicrophoneUsageDescription` - The audio library is in the app, so Apple asks for it even while voice messages are off

The app has no camera or photo feature.

---

## Phase 3: Test on Simulator/Device

### Step 3.1: Run on iOS Simulator

```bash
cd mobile
npm run ios

# Or specify a simulator
npx react-native run-ios --simulator="iPhone 15 Pro"
```

### Step 3.2: Run on Physical Device

1. Connect iPhone via USB
2. Trust the computer on iPhone
3. Select device in Xcode
4. Run: `npx react-native run-ios --device "Your iPhone Name"`

---

## Phase 4: Build for TestFlight

### Step 4.1: Update App Version

Raise `MARKETING_VERSION` (what people see) and `CURRENT_PROJECT_VERSION` (raise it for every upload)
in `CoffeeShopMobile.xcodeproj`, together with Android's `versionName` / `versionCode` and
`mobile/app.json`. `src/utils/storeReadiness.test.ts` fails when they differ.

### Step 4.2: Create Archive

1. In Xcode: **Product** → **Scheme** → **Edit Scheme**
2. Set Build Configuration to **Release**
3. Select **Any iOS Device (arm64)** as destination
4. **Product** → **Archive**

### Step 4.3: Upload to App Store Connect

1. After archive completes, **Organizer** window opens
2. Select archive → **Distribute App**
3. Choose **App Store Connect** → **Upload**
4. Follow prompts (sign, validate, upload)

---

## Phase 5: TestFlight Setup

### Step 5.1: Create App in App Store Connect

1. Go to [App Store Connect](https://appstoreconnect.apple.com)
2. **My Apps** → **+** → **New App**
3. Fill in:
   - Platform: iOS
   - Name: CoffeeShop.Chat (or your app name)
   - Primary Language
   - Bundle ID (must match Xcode)
   - SKU: `coffeeshop-chat-ios` (unique identifier)

### Step 5.2: Minimal TestFlight Requirements

**For TestFlight, you need less than App Store:**
- No screenshots required for internal testing
- No app description required
- No marketing assets needed

**What you DO need:**
- App Icon (in your app bundle - already configured)
- Beta App Description (brief, can be "Beta testing for CoffeeShop.Chat")
- Contact email
- Export compliance answers

### Step 5.3: Configure TestFlight

After build upload and processing:

1. Go to **TestFlight** tab in App Store Connect
2. Your build appears under **iOS Builds**
3. Export compliance is answered in the build (`ITSAppUsesNonExemptEncryption` = false in `Info.plist`:
   the app uses only standard encryption such as HTTPS)
4. Build becomes **Ready to Test**

### Step 5.4: Add Internal Testers

1. In TestFlight → **Internal Testing**
2. Create a group: "Beta Testers"
3. Add testers by email (must have Apple ID)
4. **Up to 100 internal testers** (your team)
5. Testers receive invite email → Download TestFlight app → Install your app

### Step 5.5: Add External Testers (Optional)

For wider beta testing (up to 10,000 testers):
1. Create **External Testing** group
2. Requires **Beta App Review** (simpler than full review, usually 24-48 hours)
3. Can share public link for anyone to join

---

## Critical Files Reference

| File | Purpose |
|------|---------|
| `mobile/ios/CoffeeShopMobile.xcworkspace` | Xcode workspace (use this) |
| `mobile/ios/Podfile` | CocoaPods dependencies |
| `mobile/ios/CoffeeShopMobile/Info.plist` | App configuration |
| `mobile/ios/CoffeeShopMobile/AppDelegate.swift` | iOS entry point |
| `mobile/App.tsx` | React Native root component |
| `mobile/src/services/apiClient.ts` | API configuration |
| `mobile/.env` | Environment variables |

---

## Common Issues & Solutions

### Issue: Pod install fails
```bash
cd ios
pod deintegrate
pod cache clean --all
pod install
```

### Issue: Signing errors
- Ensure Apple Developer account is active
- Check bundle ID matches App Store Connect
- Try: Xcode → Preferences → Accounts → Download Manual Profiles

### Issue: Build fails with "No bundle URL present"
```bash
# Start Metro bundler separately
npx react-native start --reset-cache
# Then build in another terminal
npx react-native run-ios
```

### Issue: Push notifications not working
- Verify `GoogleService-Info.plist` is added to Xcode target
- Check Push Notification capability is enabled
- APNs key must be uploaded to Firebase Console

---

## TestFlight Deployment Checklist

### Before You Start (Do Now)
- [ ] Enroll in Apple Developer Program ($99/year)
- [ ] Install Xcode Command Line Tools: `xcode-select --install`
- [ ] Install CocoaPods: `sudo gem install cocoapods`

### While Waiting for Enrollment Approval
- [ ] Clone project to your Mac
- [ ] Run `npm install` in mobile directory
- [ ] Run `pod install` in mobile/ios directory
- [ ] Test on iOS Simulator

### After Enrollment Approved
- [ ] Accept all agreements in App Store Connect
- [ ] Open Xcode, sign in with Apple ID (Preferences → Accounts)
- [ ] Configure code signing (select your team)
- [ ] Check the Bundle ID (the project is set to `chat.coffeeshop.app`)
- [ ] Create App in App Store Connect with matching Bundle ID

### Firebase Setup (for Push Notifications)
- [ ] Create Firebase iOS app with your Bundle ID
- [ ] Download GoogleService-Info.plist
- [ ] Save it as mobile/ios/CoffeeShopMobile/GoogleService-Info.plist (already in the Xcode target; gitignored)
- [ ] Upload APNs key to Firebase Console

### Build & Upload
- [ ] Set production API URL in .env
- [ ] Set version (1.0.0) and build number (1)
- [ ] Create Archive in Xcode
- [ ] Upload to App Store Connect
- [ ] Answer export compliance questions
- [ ] Add testers to TestFlight group
- [ ] Testers install via TestFlight app

---

## Summary

Your React Native app is already built with 8 completed phases and full feature parity to the web app. The iOS project structure exists.

**Action Items:**

1. **Enroll in Apple Developer Program** (~$99, 24-48h approval)
2. **Set up local environment** (while waiting for approval)
3. **Configure signing in Xcode** (after approval)
4. **Build & upload to TestFlight**
5. **Invite beta testers**

TestFlight builds for internal testing are available almost immediately after upload. External testers require a brief Beta App Review (24-48 hours).

---

## Quick Commands Reference

```bash
# On your Mac, in project directory:

# 1. Install dependencies
cd mobile
npm install
cd ios && pod install && cd ..

# 2. Start Metro bundler
npm start

# 3. Run on iOS Simulator (in another terminal)
npm run ios

# 4. Run on connected iPhone
npx react-native run-ios --device
```
