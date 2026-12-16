# Rooka Development Backlog

Synced with Linear workspace **[linear.app/rooka](https://linear.app/rooka)** (Team `ROO`) and [NEW_BUILD_WISHLIST.md](NEW_BUILD_WISHLIST.md).
- **Workflow Guide in Linear:** [How We Ship: Backlog -> User Story -> Definition of Done -> Build](https://linear.app/rooka/document/how-we-ship-backlog-user-story-definition-of-done-build-7069bb73b483)

---

## How We Work From Linear (1 Issue at a Time)

1. **`Backlog`** — Seeded item with a draft User Story and initial Definition of Done checkboxes. Unassigned so **My Issues** stays empty and distraction-free.
2. **`Todo` *(DoD Locked — Ready to Build)*** — Say *"Let's focus on `ROO-2`"* in chat (or run `/grill-me`). We resolve any open UX tradeoffs, update the Linear issue's **User Story** and **Definition of Done (DoD)** checkboxes directly via MCP, move it to `Todo`, and assign it to Rutger.
3. **`In Progress`** — Antigravity implements only that single issue, verifies every DoD checkbox (`npx tsc --noEmit` + tests), and ticks them off on the Linear issue.
4. **`Done`** — Shipped (`eas update --channel production`, server deploy, or `1.2.0` branch) and marked `Done` in Linear.

---

## Project 1 — [1.1.x Growth, Activation & Admin (OTA + Server)](https://linear.app/rooka/project/11x-growth-activation-and-admin-ota-server-2aebf9461ea1)
*Ship now without a store binary: lift watch-connection activation, turn `/admin` into a founder cockpit, sharpen `rooka+` value clarity, and grow from ~23 → 75–100 active athletes so Day-7 survey responses reach statistical signal.*

| Linear ID | Priority | Surface | Title | Milestone |
|---|---|---|---|---|
| **[ROO-2](https://linear.app/rooka/issue/ROO-2/week-1-setup-checklist-card-on-home)** | Urgent | `App (OTA)` | Week-1 Setup Checklist Card on Home | Activation & Admin Cockpit |
| **[ROO-3](https://linear.app/rooka/issue/ROO-3/needs-attention-athlete-triage-strip-on-admin-dashboard)** | Urgent | `Admin` · `Server & Ops` | "Needs Attention" Athlete Triage Strip on Admin Dashboard | Activation & Admin Cockpit |
| **[ROO-4](https://linear.app/rooka/issue/ROO-4/in-app-athlete-feedback-inbox-in-admin)** | Urgent | `Admin` · `Server & Ops` | In-App Athlete Feedback Inbox in `/admin` | Activation & Admin Cockpit |
| **[ROO-5](https://linear.app/rooka/issue/ROO-5/ux-paper-cut-sweep-cycle-widget-crisis-regex-and-healthkit-workout-hr)** | High | `App (OTA)` | UX Paper-Cut Sweep: Cycle Widget, Crisis Regex & HealthKit Workout HR | Activation & Admin Cockpit |
| **[ROO-6](https://linear.app/rooka/issue/ROO-6/campaign-clicks-and-waitlist-attribution-panel-in-admin)** | High | `Admin` · `Server & Ops` | Campaign Clicks & Waitlist Attribution Panel in `/admin` | Activation & Admin Cockpit |
| **[ROO-7](https://linear.app/rooka/issue/ROO-7/off-vm-encrypted-database-backup-sync)** | Urgent | `Server & Ops` | Off-VM Encrypted Database Backup Sync | `rooka+` Clarity & Scale Safeguards |
| **[ROO-8](https://linear.app/rooka/issue/ROO-8/day-1-full-access-welcome-pass-framing)** | High | `App (OTA)` | Day-1 Full-Access Welcome Pass Framing | `rooka+` Clarity & Scale Safeguards |
| **[ROO-9](https://linear.app/rooka/issue/ROO-9/free-vs-rooka-feature-comparison-card-on-profile)** | High | `App (OTA)` | Free vs. `rooka+` Feature Comparison Card on Profile | `rooka+` Clarity & Scale Safeguards |
| **[ROO-10](https://linear.app/rooka/issue/ROO-10/per-athlete-iana-timezone-support-userstimezone)** | High | `App (OTA)` · `Server & Ops` | Per-Athlete IANA Timezone Support (`users.timezone`) | `rooka+` Clarity & Scale Safeguards |
| **[ROO-11](https://linear.app/rooka/issue/ROO-11/strava-token-aes-256-encryption-expiry-caching-and-github-actions-ci)** | Medium | `Server & Ops` | Strava Token AES-256 Encryption, Expiry Caching & GitHub Actions CI | `rooka+` Clarity & Scale Safeguards |
| **[ROO-21](https://linear.app/rooka/issue/ROO-21/tactile-send-to-watch-pulse-and-400ms-optimistic-plan-shift-pulse-to)** | High | `App (OTA)` | Tactile Send-to-Watch Pulse & `<400ms` Optimistic Plan Shift *(Pulse to Confirm + Doherty Threshold)* | UI Craft & Tactile Polish (OTA) |
| **[ROO-22](https://linear.app/rooka/issue/ROO-22/same-element-day-card-expansion-and-44pt-touch-target-pass-expand)** | Medium | `App (OTA)` | Same-Element Day-Card Expansion & `44pt` Touch-Target Pass *(Expand Element + Fitts's Law)* | UI Craft & Tactile Polish (OTA) |

---

## Project 2 — [1.2.0 Native Store Release](https://linear.app/rooka/project/120-native-store-release-a3affa961d95)
*Batched App Store & Play Store native build (consolidating [NEW_BUILD_WISHLIST.md](NEW_BUILD_WISHLIST.md)), triggered once Day-7 survey responses confirm top priorities.*

| Linear ID | Priority | Surface | Title | Milestone |
|---|---|---|---|---|
| **[ROO-12](https://linear.app/rooka/issue/ROO-12/open-food-facts-barcode-scanner-zero-token-food-logging)** | High | `Native 1.2.0` · `Server & Ops` | Open Food Facts Barcode Scanner (Zero-Token Food Logging) | Zero-Token Nutrition & Camera |
| **[ROO-13](https://linear.app/rooka/issue/ROO-13/direct-in-chat-camera-for-meal-and-training-photos)** | Medium | `Native 1.2.0` | Direct In-Chat Camera for Meal & Training Photos *(blocked by `ROO-12`)* | Zero-Token Nutrition & Camera |
| **[ROO-14](https://linear.app/rooka/issue/ROO-14/home-screen-widget-today-tomorrow-and-week-progress-strip)** | High | `Native 1.2.0` | Home Screen Widget: Today, Tomorrow & Week Progress Strip (`expo-widgets`) | Widget, Health Connect & Voice Coach |
| **[ROO-15](https://linear.app/rooka/issue/ROO-15/android-health-connect-workouts-and-recovery-sync)** | High | `Native 1.2.0` | Android Health Connect Workouts & Recovery Sync | Widget, Health Connect & Voice Coach |
| **[ROO-16](https://linear.app/rooka/issue/ROO-16/real-time-spoken-voice-conversation-with-coach)** | Medium | `Native 1.2.0` · `Server & Ops` | Real-Time Spoken Voice Conversation with Coach | Widget, Health Connect & Voice Coach |
| **[ROO-17](https://linear.app/rooka/issue/ROO-17/120-store-cut-privacy-declarations-and-onboarding-funnel-unlock)** | High | `Native 1.2.0` | `1.2.0` Store Cut, Privacy Declarations & Onboarding Funnel Unlock | `1.2.0` Store Submission |

---

## Project 3 — [1.3+ Future Dreams & Icebox](https://linear.app/rooka/project/13-future-dreams-and-icebox-e7fc7f06982a)
*Explicitly parked until post-`1.2.0`.*

| Linear ID | Priority | Surface | Title |
|---|---|---|---|
| **[ROO-18](https://linear.app/rooka/issue/ROO-18/premium-tier-custom-coach-builder-and-persona-studio)** | Low | `Feature` | `Premium` Tier: Custom Coach Builder & Persona Studio |
| **[ROO-19](https://linear.app/rooka/issue/ROO-19/live-workout-watch-cues-via-garmin-livetrack)** | Low | `Server & Ops` | Live Workout Watch Cues via Garmin LiveTrack ([LIVE_COACHING.md](LIVE_COACHING.md)) |
| **[ROO-20](https://linear.app/rooka/issue/ROO-20/ios-lock-screen-live-activity-during-workouts)** | Low | `Feature` | iOS Lock-Screen Live Activity During Workouts *(blocked by `ROO-14`)* |
