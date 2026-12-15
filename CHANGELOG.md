# Changelog

All notable changes to Vibe Tower are documented here.

## Convention

### Versioning scheme
- `MAJOR.MINOR.PATCH` in `app.json` + `package.json`, `buildNumber` in `app.json`
- **PATCH** (`1.1.x`) — bug fixes, copy/i18n tweaks, performance fixes, infra/DB patches
- **MINOR** (`1.x.0`) — new user-facing features or significant UX additions; resets PATCH to 0
- **MAJOR** (`x.0.0`) — breaking changes (new engine, full redesign, incompatible server API)
- `buildNumber` increments with **every** release regardless of semver tier

### Workflow
1. While working, update the **[Unreleased]** section below as you go
2. Before releasing: move `[Unreleased]` entries → new `[x.y.z] - YYYY-MM-DD` block, bump `app.json` + `package.json`
3. Keep categories: **Added**, **Changed**, **Fixed**, **Removed**, **Performance**, **Security**
4. Commit message style already in use: `type(scope): description` — mirror that in changelog entries

---

## [Unreleased]

---

## [1.2.0] - build 9 - 2026-12

### Added
- Businessman tasks: periodic objectives from the businessman NPC with rewards
- Lobby: lifter card appears when lobby is empty — one tap fills + delivers all guests 5 rounds in a row for `(fillCost + 1) × 5` gems; shows aggregated DeliverAll summary modal at the end
- i18n keys `game.registerBannerPrefix` / `game.registerBannerSuffix` (EN + UK) — banner now translatable with gem icon embedded between parts
- i18n `achievement.actionLabel.*` keys (EN + UK) for all 6 achievement categories — popup now shows e.g. "20 floors built" / "20 поверхів збудовано" instead of "20 actions"
- Lobby: 10% chance for guest `targetFloor=1` (hotel) when floors have empty worker slots and hotel has room — prevents worker drought at high floor counts where natural 1/N chance becomes too rare

### Fixed
- Payments: track `gemsPurchased` in `dailyTasksProgress` on gem purchase so daily task progress is counted correctly
- Achievements: Tower Construction progress was 1 less than the actual floor count — lobby (floor 1) was not counted in `currentOpenedFloors`; fixed with `+1` in sync.service.ts
  > Note: existing players with a saved `floors` progress row keep their current value (off by 1) until they open the next floor. A one-time DB fix: `UPDATE "PlayerCategoryProgress" SET progress = progress + 1 WHERE "categoryKey" = 'floors'`
- AchievementModal: bonus reward text (+% coins / +% XP) was hardcoded Ukrainian — now uses `achievement.coinsBonus` / `achievement.xpBonus` i18n keys

---

## [1.1.2] - 2026-11

### Added
- Website: TestFlight + APK download buttons

### Fixed
- iOS: compatibility with Xcode 27.2
- Android: game overlay now covers tab bar; adaptive icon respects safe zone
- DB: add missing migration for `Player.platform` column
- Onboarding: `JobPickerSheet` hint text i18n; `screen.height` used correctly on Android
- Onboarding: full-screen overlay, correct spotlights, i18n translations

---

## [1.1.1] - build 7

### Added
- Track player platform (ios/android) from `/sync` for all users
- Admin: city buildings icons; player resources / upgrades / vehicles panel
- Admin: Cities tab on player detail page with join/leave/kick history
- Admin: delete city functionality
- Admin: iOS/Android platform icon next to player name

### Changed
- Admin: renamed "City Tasks" → "City Tournament" in nav and page title
- Admin: city history moved from tab to inline section on player detail

### Fixed
- City: count truly happy workers (dreamJob matches production, not just assigned)
- Lobby: stop fallback worker generation when `newWorker` is absent in `collect_tip`
- DB: `onDelete: Cascade` on `Purchase.player` relation
- Welcome: catch `Linking.openURL` rejection for terms / privacy links
- Tests: add `platform: null` to `mockPlayer` in auth spec; fix onboarding tests after intro step added

### Website
- Updated all 7 phone mockup screenshots; added 7th screenshot to carousel

---

## [1.1.0] - build 6

### Added
- Onboarding: animated manager images (fly in from left, slide-in hint cards, spotlight morph)
- Onboarding: per-step manager image position/size config; configurable i18n keys
- Onboarding: `open_business`, `speed_up`, `expand_floor_card`, `buy_floor`, `choose_floor_type`, `assign_worker`, `deliver_visitor` manager visuals

### Fixed
- Onboarding: lock LobbyPanel / HotelPanel / JobPickerSheet interactions during active step
- Onboarding: disable FlatList scroll, swipe-to-dismiss, close button during steps
- Onboarding: prevent hint card rendering at wrong position before `targetRect` measured
- Onboarding: skip re-animation on `deliver_visitor` isCheckIn state change
- Tournament: use `isWeekClosed()` for week status instead of calendar-week comparison
- TypeScript: remove `estimatedItemSize` prop removed in FlashList v2

### Performance
- Fix 300ms scroll freeze caused by Sentry `mobileReplayIntegration`
- Lower background music volume from 1.0 → 0.3
