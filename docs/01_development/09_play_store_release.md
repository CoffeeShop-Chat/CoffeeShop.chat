# Play Store Release

Founder-executable checklist for getting the Android app onto the Play Store, starting from
zero Play Console presence. Pairs with the release-signing setup in
[`mobile/README.md`](../../mobile/README.md#release-build-android) — this document does not
repeat the keystore/signing steps, only links to them.

---

## 1. Account prelude (no account exists yet)

- Register at [play.google.com/console](https://play.google.com/console) — **$25 one-time** registration fee.
- Complete identity verification. This can take **several days** — start it early, it blocks everything else.
- **Important gate for personal accounts created after November 2023:** before you can apply for
  production access, you must run a **closed test with at least 12 testers for 14 consecutive
  days**. Closed testing itself is available immediately (no gate on starting it) — only the
  jump to production is gated.

## 2. Create the app

- Play Console → Create app.
- Name: **CoffeeShop.chat**. Default language: your choice (English recommended).
- App or Game: **App**. Free or paid: **Free**.
- Package name: **`com.coffeeshopmobile`** (already set in `mobile/android/app/build.gradle`).
  **This is fixed at first upload — it cannot be changed later.** Confirm it's correct before
  the first upload.
- Store listing app icon (512×512 PNG, required): use
  `mobile/assets/icon/play-store-icon-512.png` — rendered by `scripts/renderBrandAssets.mjs`
  together with `mobile/assets/icon/app-icon.svg` (same artwork as the launcher icon).

## 3. Closed testing track

- Testing → Closed testing → create a track named **"beta"**.
- Add a tester email list (the 12+ testers needed for the production-access gate).
- Testers join via the track's opt-in link (Play Console generates one per track).
- Releases on a new-ish developer account typically need review — budget **hours to a few
  days** before a release goes live to testers.

## 4. App content (all required before review)

Play Console → App content — every section below must be completed before a release can go to
review:

- **Privacy policy URL:** `https://coffeeshop.chat/privacy`
- **App access:** select "All or some functionality is restricted" and add credentials — a
  working invite code, since the app is gated by `INVITE_GATE_ENABLED`. Mint a dedicated one
  against **production**:
  ```bash
  DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --count 1 --label "play-review"
  ```
  **Re-mint whenever the review code gets consumed** — a stale/used code is the classic
  rejection reason on a resubmission.
- **Content rating questionnaire:** answer honestly — the app has user-generated content, chat
  with strangers, and location sharing. Expect the result to land at **18+**.
- **Target audience:** 18+ only; not appealing to children.
- **Data safety form:** declare —
  - Location (approximate + precise) — required, not shared with third parties.
  - Messages — used for app functionality (chat).
  - Email — optional, used for account management.
  - Deletion path exists: `DELETE /api/users/me` (GDPR erasure) + the in-app delete-account flow.
  - News app: No. COVID-19 contact tracing/status app: No. Government app: No.
  - Cross-check against `mobile/android/app/src/main/AndroidManifest.xml`'s declared permissions
    before submitting — `RECORD_AUDIO` and `CAMERA` are declared but voice ships disabled, and a
    declared-but-dormant sensitive permission with no matching Data safety disclosure (or no
    in-app usage) is a known review friction point.

## 5. Child safety standards

The Social/Dating category (which this app falls under) requires the child-safety standards
section:
- Published CSAE (Child Sexual Abuse and Exploitation) policy URL: `https://coffeeshop.chat/child-safety`
- Confirm in-app reporting exists (it does — the report flow in chat/posts).
- Provide a point of contact for child-safety concerns.

## 6. Upload

- Take the signed `.aab` produced by the release-signing setup in
  [`mobile/README.md` → "Release build (Android)"](../../mobile/README.md#release-build-android)
  (`./gradlew :app:bundleRelease` with the four `COFFEESHOP_UPLOAD_*` properties set).
- Upload it to the "beta" closed-testing track.
- Write release notes.
- Roll out to testers.

## 7. Production later

Once the closed test has run **12+ testers for 14+ consecutive days** (personal-account gate
from Step 1), apply for production access from the Play Console. Production access review is a
separate, additional review from the closed-testing review in Step 3/6.

## If a reviewer asks about servers chosen by the user

The app can connect to a server other than coffeeshop.chat when the user types its address. Apps
that work this way are established on the store, but Google expects apps with user content to be
moderated, so a reviewer may ask. The answer has three parts:

1. **The default server is moderated** — coffeeshop.chat, as described in this submission.
2. **Another server is the user's informed choice.** Before connecting, the app shows a
   confirmation screen naming the server's operator and stating that coffeeshop.chat cannot see or
   act on anything there. A link can never switch the server by itself.
3. **Each server has its own Terms**, shown at sign-up; the app refuses sign-up on a server whose
   Terms it cannot load. The 18+ confirmation is in the app for every server. Reports and blocks
   go to the operator of the server the user is on.

---

## Related

- [Mobile App](./05_mobile_app.md) — RN app architecture, invite-gate section
- `mobile/README.md` — release signing setup, on-device attestation verification checklists
