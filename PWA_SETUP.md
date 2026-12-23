# BelConnect PWA & iPhone Web Push Setup Guide

This guide covers Progressive Web App (PWA) installation on iPhone (Safari Add to Home Screen), standards-based Web Push notifications using VAPID, incoming-call notifications, and known iOS limitations.

---

## 1. Files Changed

### Created
- `frontend/public/offline.html` — Branded offline fallback page with retry action.
- `frontend/src/components/settings/WebPushSettingsCard.tsx` — User-triggered **Enable Notifications** / **Disable Notifications** card with iOS standalone guidance.
- `tests/unit/pwa.test.js` — Focused unit tests for manifest, service worker privacy/offline rules, push subscription auth/rate limiting, and expired-call handling.
- `PWA_SETUP.md` — This setup and testing guide.

### Modified
- `frontend/public/manifest.webmanifest` — Standardized PWA metadata (`name: "BelConnect"`, `standalone`, `#2563EB`, `#0B0F19`, `192x192` and `512x512` icons).
- `frontend/public/sw.js` — Updated cache version (`belconnect-cache-v3`), added `/offline.html`, enforced strict bypass for all private/sensitive routes (`/api/`, `/auth`, `/account`, `/book`, `/bookings`, `/provider`, `/admin`, etc.), safe `SKIP_WAITING` update handling, lock-screen-safe `"Incoming BelConnect Call"` notifications, and same-origin `notificationclick` path validation.
- `frontend/src/hooks/usePWAInstall.ts` — Added safe service worker update listener (`updatefound` / `SKIP_WAITING`).
- `frontend/src/components/common/InstallAppButton.tsx` — Added iOS Safari 5-step **Add to Home Screen** installation guide (hidden when already in standalone mode or native APK).
- `frontend/src/lib/registerSW.ts` — Added `getWebPushStatus()` and `unsubscribeWebPush()`.
- `frontend/src/app/api/push/subscribe/route.ts` — Added HTTPS endpoint validation, key-length validation, sliding-window rate limiting, and `DELETE` handler for unsubscribing devices.
- `frontend/src/app/api/push/send/route.ts` — Added rate limiting and same-origin path validation for `data.url`.
- `frontend/src/app/api/calls/route.ts` — Updated Web Push lock-screen payload to `"Incoming BelConnect Call"` without exposing sensitive caller details.
- `frontend/src/components/calls/CallProvider.tsx` — Added recipient check and expired/missed call notice when opening a call notification after it has ended or timed out.
- `frontend/src/app/account/page.tsx` & `frontend/src/app/provider/profile/page.tsx` — Embedded `<WebPushSettingsCard />`.

---

## 2. How to Run on Windows

```powershell
cd C:\BELCONNECT\belconnectt\frontend
npm install
npm run dev
```
For production build verification on Windows:
```powershell
npm run build
npm run start
```
*(Note: Web Push requires HTTPS in production; `localhost` / `127.0.0.1` works for local browser testing.)*

---

## 3. Required Environment Variables

```env
VAPID_PUBLIC_KEY=your_generated_vapid_public_key
NEXT_PUBLIC_VAPID_PUBLIC_KEY=your_generated_vapid_public_key
VAPID_PRIVATE_KEY=your_generated_vapid_private_key
VAPID_SUBJECT=mailto:support@belconnect.com
```
- `VAPID_PUBLIC_KEY` and `NEXT_PUBLIC_VAPID_PUBLIC_KEY` must have the **exact same** public key value.
- `VAPID_PRIVATE_KEY` is server-only and must **never** be prefixed with `NEXT_PUBLIC_` or committed to Git.

---

## 4. How to Generate VAPID Keys Securely

Run this once locally using Node.js (`web-push` is already installed in `frontend`):
```powershell
cd C:\BELCONNECT\belconnectt\frontend
npx web-push generate-vapid-keys
```
Copy the printed **Public Key** into `VAPID_PUBLIC_KEY` and `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, and the **Private Key** into `VAPID_PRIVATE_KEY`.

---

## 5. Vercel Environment Variable Setup

1. Open **Vercel Dashboard → Your Project → Settings → Environment Variables**.
2. Add for **Production** (and Preview if desired):
   - `VAPID_PUBLIC_KEY`
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY` (mark as Sensitive/Secret)
   - `VAPID_SUBJECT` (e.g. `mailto:support@belconnect.com`)
3. **Redeploy** the project so `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is baked into the client bundle.

---

## 6. Backend Environment Variable Setup

If your standalone Socket.IO/push worker on Render triggers `/api/push/send`, ensure `SIGNALING_INTERNAL_SECRET` / `INTERNAL_API_SECRET` matches Vercel. No separate VAPID key setup is needed on Render unless Render itself dispatches Web Push directly.

---

## 7. Database Migration Instructions

The `push_subscriptions` table already exists via `migrations/005_create_push_subscriptions.sql`. No new migration is required. If setting up a brand-new database, run:
```powershell
cd C:\BELCONNECT\belconnectt
node scripts/run-migrations.js
```

---

## 8. iPhone Installation Instructions

1. Open **BelConnect** in **Safari** on your iPhone (`iOS 16.4+` required for Web Push).
2. Tap **Share** (the square with an upward arrow).
3. Tap **Add to Home Screen**.
4. Tap **Add**.
5. Open **BelConnect** from its new Home Screen icon.

*(Once opened from the Home Screen icon, the install button/guide automatically hides.)*

---

## 9. Notification Testing Instructions

1. Open the installed **BelConnect** Home Screen app on iPhone and sign in.
2. Go to **Account** (customer) or **Profile** (service provider) → **Call & Booking Push Notifications**.
3. Tap **Enable Notifications** and tap **Allow** on the iOS permission prompt.
4. From another device/browser, initiate a call to that user:
   - **PWA Open**: Incoming call UI rings and opens directly.
   - **PWA Closed / Screen Locked**: iOS displays **"Incoming BelConnect Call"**. Tap the notification to open BelConnect, verify the call is still active, and tap **Accept** or **Decline**.

---

## 10. Known iOS Limitations

- **iOS 16.4+ Required**: Web Push in iOS PWAs only works on iOS 16.4 or newer and **only after** adding the app to the Home Screen.
- **No Native CallKit / PushKit**: A web PWA cannot show the native full-screen iPhone Phone call screen or ring continuously like a native CallKit VoIP app.
- **User Interaction Required**: Microphone access and audio playback on iOS Safari require a user tap (e.g., tapping the notification and tapping **Accept**).
- **Delivery Timing**: Push delivery on a locked iPhone depends on Apple's APNs web push service and iOS Low Power Mode / Focus settings.

---

## 11. Rollback Instructions

To disable Web Push without changing code:
1. Remove `VAPID_PUBLIC_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, and `VAPID_PRIVATE_KEY` from Vercel Environment Variables and redeploy.
To revert all PWA changes cleanly via Git:
```powershell
git revert <commit-hash>
```
