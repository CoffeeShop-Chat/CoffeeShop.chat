# Store Submission

The words and answers for Google Play and the App Store, for app version 1.7. The steps are in
[09 Play Store Release](./09_play_store_release.md) and
[the iOS guide](../../mobile/IOS_DEPLOYMENT_GUIDE.md).

The answers follow the [Privacy Policy](../../client/public/PRIVACY.md). **When the policy or the app
changes what it collects, change this page, both store forms and `PrivacyInfo.xcprivacy` too.** The
account owner checks and submits every form: the stores hold them responsible for the answers.

---

## Store page

| Field | Text |
|---|---|
| Name | CoffeeShop.chat |
| Short description (Google, 80 characters) | A calm place to chat with people near you. Short notes, slow talk and trivia. |
| Subtitle (Apple, 30 characters) | Slow talk with people nearby |
| Keywords (Apple, 100 characters) | chat,nearby,local,conversation,friends,trivia,quiz,duel,community,interests,cafe,talk |
| Category | Google: Social · Apple: Social Networking |
| Price | Free, no purchases, no ads |
| Website | https://coffeeshop.chat |
| Support | support@coffeeshop.chat |
| Privacy policy | https://coffeeshop.chat/privacy |
| Account deletion | https://coffeeshop.chat/delete-account |

**Full description** (both stores):

```text
CoffeeShop.chat is a quiet café for conversation. Pull up a chair, see who is around, and talk about the things you both like.

WHAT YOU CAN DO
• Find people near you, or further away when it is quiet, by shared interests
• Send private messages at your own pace
• Post short notes to the people around you, and comment on theirs
• Play trivia duels and earn badges in the topics you know
• Add friends

YOUR PRIVACY
• No real name, phone number or email needed. An email is optional and lets you sign in again
• Your exact position is never stored or shown. Others see only a broad distance range
• No ads, and we do not sell your data
• Download a copy of your data on our website, or delete your account in the app

SAFETY
• For adults only, 18 and over
• Report or ignore anyone, and choose who may start a chat with you
• Messages and posts are checked automatically for signs of harm, and a person reviews reports
• Chats are not end-to-end encrypted

This is a public beta run by a small independent project. The source code is open. Tell us what does not work: support@coffeeshop.chat
```

**What's new:** `The first public version of CoffeeShop.chat for phones.`

### Pictures still needed

| Picture | Google | Apple |
|---|---|---|
| Icon | `mobile/assets/icon/play-store-icon-512.png` | In the build |
| Feature graphic, 1024 × 500, no transparency | Required | Not used |
| Phone screenshots | At least 2 | 6.9-inch iPhone set |

The design request is in
[`docs/design/2026-12-29-store-pictures-claude-design-prompt.md`](../design/2026-12-29-store-pictures-claude-design-prompt.md).
Take screenshots with made-up accounts on a local server, never with real people's profiles or chats.

---

## Data safety (Google)

- Does the app collect or share user data? **Yes.** Encrypted in transit? **Yes.** Can people ask for
  deletion? **Yes**, with the account deletion address above.
- Everything below is **collected**, not processed only in memory.

| Data type | Required or optional | Purposes |
|---|---|---|
| Approximate location | Optional | App functionality |
| Precise location | Optional | App functionality |
| Email address | Optional | Account management, app functionality |
| User IDs | Required | App functionality, account management, fraud prevention and security |
| Other info (age range, gender) | Optional | App functionality |
| Other in-app messages | Optional | App functionality, fraud prevention and security |
| Contacts (friends inside the app, never the phone's address book) | Optional | App functionality |
| App interactions (when the app was last used) | Required | App functionality |
| Other user-generated content (posts, comments, bio, reports) | Optional | App functionality, fraud prevention and security |
| Other actions (likes, ratings, trivia answers) | Optional | App functionality |
| Device or other IDs (notification token) | Optional | App functionality |

**Precise, although the server rounds it:** Google and Apple call a position precise at about 111 m.

**Shared:** the companies in section 3 of the policy work for us, which Google does not count as
sharing. The exception is **Cloudflare Turnstile**, which also uses the signals from the sign-up check
to improve its own bot detection. While that check is on, mark *Device or other IDs* as also
**shared**, for fraud prevention and security.

**Not collected by the app:** name, phone number, address, photos, audio (voice messages are off),
the phone's contact list, payment details, browsing history, advertising ID. Google Analytics is on the
website only.

## App privacy (Apple)

Tracking: **No**. For each type below: linked to the person, purpose **App Functionality** (Apple
includes security and fraud prevention in it). `PrivacyInfo.xcprivacy` lists the same types.

Email Address · Precise Location · Coarse Location · Contacts (Apple includes a "social graph": friends
in the app) · Emails or Text Messages · Gameplay Content · Customer Support · Other User Content ·
User ID · Device ID · Product Interaction · Other Data Types (age range, gender, interests)

---

## Age and content

- **Google target audience:** 18 and over only. Not appealing to children.
- **Google content rating:** category Social. People can talk to each other: yes. Location shared with
  others: yes (a broad range, and the city if set). Purchases: no. Violence, sexual content, drugs or gambling made by us: no.
- **Google child safety standards:** `https://coffeeshop.chat/child-safety`, contact
  `safety@coffeeshop.chat`, reporting is inside the app.
- **Apple age rating:** user-generated content: yes. Messaging and chat: yes. Ads: no. Unrestricted
  web access: no. Then set the higher rating by hand: **18+**.

## Notes for the reviewer

Both stores need a way in. Make one account for the reviewers, link an email to it, and type its
username and password into the store's own form. **Never write them here:** this repository is public.

```text
CoffeeShop.chat is an 18+ social app: profiles, a local feed, private messages and trivia.

It is not random chat. Nobody is paired with a stranger automatically: people see profiles with interests, choose whom to write to, and keep the same profile, friends and ratings. Anyone can choose to receive messages only from people they have written to.

User-generated content:
- Filtering: text is checked automatically on our server for child exploitation, sexual solicitation, threats, harassment, scams and spam. Serious matches are held back or paused, and others go to a moderator.
- Reporting: on every post and every person, also inside a chat. Child-safety reports are reviewed within 24 hours.
- Blocking: "Ignore" on a person stops contact.
- Contact: support@coffeeshop.chat and safety@coffeeshop.chat, also in the published policies.

Account deletion: Settings > Delete Account.
Location is optional. "Anywhere" works without it.
The app can connect to another server run by someone else, if the person types its address. A screen names its operator and warns first. The default server is ours and moderated.
```

**Apple's main risk is guideline 1.2:** Apple may remove apps that are used *primarily* for "random or
anonymous chat". Do not use the words "anonymous" or "strangers" as the headline of the store page or
the screenshots, and keep the note above.

## Related

- [Mobile App](./05_mobile_app.md) · [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md) ·
  [Content Moderation](../08_security/05_content_moderation.md)
