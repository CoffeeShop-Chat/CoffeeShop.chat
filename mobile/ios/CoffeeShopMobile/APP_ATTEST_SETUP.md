# App Attest — iOS Native Module Setup

> **Manual, on-device-only setup. This CANNOT be verified in CI.** App Attest
> (`DCAppAttestService`) only works on real iOS hardware with a provisioned App
> ID — the Simulator returns `isSupported == false`. The Xcode project edits
> below (target membership, bridging header, entitlement, capability) must be
> done by hand in Xcode and confirmed on a physical device per the Phase 2c
> on-device verification checklist.

This module (`AppAttest.swift` + `AppAttest.m`) exposes `NativeModules.AppAttest`
to the JS layer with four methods: `isSupported()`, `generateKey()`,
`attest(keyId, challenge)`, and `generateAssertionToken(keyId, userId, duelId)`.
It wraps Apple's `DCAppAttestService` and uses `CryptoKit` for SHA-256.

## Step 1: Add the files to the `CoffeeShopMobile` target

1. In Xcode, open `mobile/ios/CoffeeShopMobile.xcworkspace`.
2. Right-click the `CoffeeShopMobile` group → **Add Files to "CoffeeShopMobile"…**
   and add `AppAttest.swift` and `AppAttest.m` (they already exist on disk in
   `mobile/ios/CoffeeShopMobile/`).
3. In the File Inspector for each file, confirm **Target Membership** →
   `CoffeeShopMobile` is checked. Both files must compile into the app target.

## Step 2: Objective-C bridging header

`AppAttest.m` uses `#import <React/RCTBridgeModule.h>` and the
`RCT_EXTERN_MODULE` / `RCT_EXTERN_METHOD` macros to register the Swift class.

- If this is the first `.m`/Objective-C file in an otherwise-Swift target, Xcode
  prompts to **create an Objective-C bridging header** — accept it. Confirm the
  build setting `SWIFT_OBJC_BRIDGING_HEADER` points at the created header
  (e.g. `CoffeeShopMobile/CoffeeShopMobile-Bridging-Header.h`).
- If Swift cannot resolve `RCTPromiseResolveBlock` / `RCTPromiseRejectBlock`,
  add the following line to the bridging header:

  ```objc
  #import <React/RCTBridgeModule.h>
  ```

The `@objc(...)` selectors in `AppAttest.swift` are matched exactly by the
`RCT_EXTERN_METHOD` declarations in `AppAttest.m` — do not rename one without
updating the other, or React Native will fail to find the method at runtime.

## Step 3: App Attest entitlement + capability

1. Add the App Attest environment key to
   `mobile/ios/CoffeeShopMobile/CoffeeShopMobile.entitlements`:

   ```xml
   <key>com.apple.developer.devicecheck.appattest-environment</key>
   <string>development</string>
   ```

   - Use `development` for dev builds and TestFlight — this matches the server
     running with `APP_ATTEST_ALLOW_DEVELOPMENT=true`.
   - Use `production` for App Store builds — server runs with
     `APP_ATTEST_ALLOW_DEVELOPMENT=false`.

2. Enable the **App Attest** capability on the App ID in the Apple Developer
   portal (Certificates, Identifiers & Profiles → your App ID → DeviceCheck /
   App Attest). Regenerate provisioning profiles afterward so the entitlement is
   honored.

## Step 4: Install pods

```bash
cd mobile/ios && pod install
```

No new pods are required — `DeviceCheck` and `CryptoKit` are system frameworks
that link automatically. Run `pod install` so the workspace picks up the
target/build-setting changes.

## Contract notes (must stay in sync with the server)

- **Nonce**: `base64url(SHA256("userId:duelId"))` — `base64url` = standard base64
  with `+`→`-`, `/`→`_`, and `=` padding stripped. Known vector:
  `base64url(SHA256("u1:d1")) === "1Cu14ZShpzbB_n4Kr3Be7gIbZik6HO8Tg4zGu6oOL6s"`.
- **Assertion `clientDataHash`** = `SHA256(nonce)`.
- **Attestation `clientDataHash`** = `SHA256(challenge)`.
- **Wire token** = `base64( JSON {keyId, assertion} )`, where `assertion` is the
  base64 of the raw assertion bytes.
- On Apple's `DCError.invalidKey`, the module rejects with code `"INVALID_KEY"`
  so the JS layer can clear the stored `keyId` and re-register.
