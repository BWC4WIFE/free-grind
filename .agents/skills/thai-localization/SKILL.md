---
name: thai-localization
description: >-
  Guidelines for idiomatic Thai UI/UX localization, Help/How-To guide conventions,
  i18next key parity, and Android-only Thai APK builds in Free Grind.
---

# Thai Localization & Android Thai Build Guide

Use this skill when authoring or reviewing Thai translations (`public/locales/th/translation.json`), auditing Help/Guide/Onboarding/Settings UI strings for i18next coverage, or configuring Android-only Thai APK builds.

---

## 1. Natural Thai UI/UX Phrasing

- **Be concise and action-oriented** on buttons, tabs, and menu items (e.g. `บันทึก` for Save, `ยกเลิก` for Cancel, `ส่งข้อความ` for Send message, `บล็อก` for Block).
- **Use natural modern Thai app tone**: polite, clear, and conversational without overly formal royal/bureaucratic phrasing (`คุณ` when addressing the user in explanations; omit pronouns on short labels).
- **Avoid word-for-word English calques**: translate intent rather than English word order.
- **Thai spacing & punctuation**:
  - Do not insert spaces between Thai words; use spaces only around English words, numbers, or between distinct clauses/phrases where readability benefits.
  - Keep standard ASCII/Unicode punctuation consistent with Thai UI (no trailing periods on short labels or button text).
- **Preserve technical terms & brand/feature names** where Thai users expect them or where clarity requires it: e.g., `APK`, `PrEP`, `DoxyPEP`, `STI`, `GPS`, `FCM`, `WebSocket`, `PIN`, `JSON`, `CSV`, `GIPHY`, `Free Grind`.
- **Never translate or alter interpolation placeholders**: keep `{{count}}`, `{{name}}`, `{{distance}}`, `{{time}}`, etc. exact.

---

## 2. Thai Help, Onboarding & How-To-Use Guide Conventions

- **Structure**: Present step-by-step instructions clearly (`1.`, `2.`, or bullet points matching the English key structure).
- **Consistent Feature Vocabulary**:
  - Grid / Browse -> `กริด` / `สำรวจ`
  - Chat / Inbox -> `แชท` / `กล่องข้อความ`
  - Taps -> `แท็ป` (หรือ `ส่งแท็ป`)
  - Albums / Shared Albums -> `อัลบั้ม` / `อัลบั้มที่แชร์`
  - Right Now -> `ตอนนี้` (Right Now)
  - Incognito -> `โหมดไม่ระบุตัวตน`
  - Travel / Explore Location -> `โหมดเดินทาง` / `สำรวจพื้นที่`
  - Sexual Health -> `สุขภาพทางเพศ`
  - Settings -> `การตั้งค่า`
  - Help / Guide -> `ความช่วยเหลือ` / `คู่มือการใช้งาน`
- **Clarity over brevity in Help text**: Explain *why* a setting exists and *what happens* when toggled, especially for privacy, blocking, backup/restore, and location spoofing/travel.

---

## 3. i18next Parity Rules

1. **100% Key Parity**: Every key in `public/locales/en/translation.json` must exist in `public/locales/th/translation.json` with a non-empty Thai string (or intentional technical value).
2. **Interpolation Parity**: Every `{{var}}` placeholder in an English string must appear identically in the Thai string.
3. **No Hardcoded User-Facing Strings**: All Help menus, Guides, FAQ/Onboarding/How-To-Use screens, and Settings descriptions in `src/` must use `t("...")` or `<Trans>` with keys defined in `en/translation.json` and `th/translation.json`.
4. **Locale Discovery**: `src/utils/locales.ts` auto-discovers `public/locales/*/translation.json` via `import.meta.glob`. Adding `public/locales/th/translation.json` automatically registers `th` in `SUPPORTED_LOCALES`.

---

## 4. Android-Only Thai APK Build Rules

- **Build-time locale lock (`VITE_FORCE_LOCALE`)**:
  - `src/i18n.ts` checks `import.meta.env.VITE_FORCE_LOCALE`.
  - When `VITE_FORCE_LOCALE=th` is set at build time, i18n initializes with `lng: "th"` (or forced locale), locks/defaults the UI to Thai script cleanly, and does not let `navigator` or stale `localStorage` override it.
  - When `VITE_FORCE_LOCALE` is unset/empty, normal `LanguageDetector` (`localStorage`, `navigator`) behavior is preserved.
- **Dedicated Android-Only Thai APK Workflow**:
  - The Thai build workflow in `.github/workflows/` must build **only** the Android APK with `VITE_FORCE_LOCALE=th` (no iOS, Windows, macOS, or Linux desktop builds in that workflow).
  - Normal multi-platform release workflows must remain unaffected.
