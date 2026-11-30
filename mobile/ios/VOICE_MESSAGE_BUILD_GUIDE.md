# iOS Build Guide for Voice Message Feature

## Prerequisites
- macOS with Xcode installed (14.0+ recommended)
- CocoaPods installed (`sudo gem install cocoapods`)
- Node.js 18+ and npm

---

## Step 1: Clone and Setup

```bash
# Navigate to the mobile directory
cd /path/to/workspace/mobile

# Install JavaScript dependencies
npm install
```

---

## Step 2: Install iOS Native Dependencies

```bash
# Navigate to iOS directory
cd ios

# Install CocoaPods dependencies
pod install

# If you encounter issues, try:
pod deintegrate
pod cache clean --all
pod install
```

---

## Step 3: Configure Signing in Xcode

1. Open the workspace in Xcode:
   ```bash
   open CoffeeShopMobile.xcworkspace
   ```
   > **Important**: Open `.xcworkspace`, NOT `.xcodeproj`

2. Select the project in the navigator (left panel)

3. Select "CoffeeShopMobile" target

4. Go to **Signing & Capabilities** tab:
   - Check "Automatically manage signing"
   - Select your Team (Apple Developer account)
   - Xcode will create a provisioning profile

5. Change Bundle Identifier if needed (must be unique):
   - e.g., `com.yourname.coffeeshopmobile`

---

## Step 4: Verify Permissions

The voice message feature requires microphone access. Verify in `ios/CoffeeShopMobile/Info.plist`:

```xml
<key>NSMicrophoneUsageDescription</key>
<string>CoffeeShop needs microphone access to record voice messages.</string>
```

This should already be added by the implementation.

---

## Step 5: Build and Run

### Option A: Via Terminal
```bash
# From the mobile directory
cd /path/to/workspace/mobile

# Run on iOS Simulator
npm run ios

# Or run on a specific simulator
npm run ios -- --simulator="iPhone 15"

# Or run on a connected device
npm run ios -- --device
```

### Option B: Via Xcode
1. Open `ios/CoffeeShopMobile.xcworkspace` in Xcode
2. Select your target device (Simulator or physical device)
3. Click the Play button (Cmd+R)

---

## Step 6: Running on Physical Device

For testing voice recording, a physical device is recommended:

1. Connect your iPhone via USB
2. Trust the computer on your iPhone if prompted
3. In Xcode, select your device from the device dropdown
4. Click Run (Cmd+R)
5. On first run, go to iPhone **Settings > General > VPN & Device Management** and trust your developer certificate

---

## Step 7: Testing Voice Messages

1. Open the app and log in
2. Navigate to a chat conversation
3. Tap the **microphone button** (left of text input)
4. **Grant microphone permission** when prompted
5. Tap to start recording (you'll see the recording UI with timer)
6. Tap **Stop** then **Send**, or tap **X** to cancel
7. Voice messages appear with a play button in the chat

---

## Troubleshooting

### "No bundle URL present" error
```bash
# Start Metro bundler manually
npm start --reset-cache
```

### Pod install fails
```bash
cd ios
rm -rf Pods Podfile.lock
pod cache clean --all
pod install
```

### Microphone permission denied
- Go to iPhone Settings > CoffeeShopMobile > Microphone > Enable

### Audio recording fails on Simulator
- Voice recording works best on physical devices
- Simulator may have limitations with audio recording

### Build errors after adding dependencies
```bash
cd ios
pod deintegrate
pod install
cd ..
npm run ios
```

### "react-native-audio-recorder-player" linking issues
The package uses autolinking. If issues persist:
```bash
cd ios
pod install --repo-update
```

---

## Production Build

### Create Archive for App Store:

1. In Xcode, select **Product > Scheme > Edit Scheme**
2. Set Build Configuration to **Release**
3. Select **Any iOS Device** as destination
4. **Product > Archive**
5. Use **Organizer** to upload to App Store Connect

### Create IPA for Testing:

1. Archive the app (steps above)
2. In Organizer, select archive
3. Click **Distribute App**
4. Choose **Ad Hoc** or **Development**
5. Export the IPA

---

## Key Files Reference

| File | Purpose |
|------|---------|
| `ios/Podfile` | CocoaPods dependencies |
| `ios/CoffeeShopMobile/Info.plist` | App permissions & config |
| `src/hooks/useAudioRecorder.ts` | Recording logic |
| `src/hooks/useAudioPlayer.ts` | Playback logic |
| `src/components/VoiceRecorder.tsx` | Recording UI |
| `src/components/AudioPlayer.tsx` | Playback UI |

---

## Minimum iOS Version

The app targets iOS 13.4+ (set in Podfile). Voice recording requires:
- iOS 10+ for AVAudioSession
- iOS 13+ for modern React Native support
