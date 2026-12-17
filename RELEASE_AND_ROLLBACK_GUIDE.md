# Release, Upgrade & Rollback Guide (Plan A — Multi-App Standard)

This workflow applies to **Brumby's Customer Order** and can be copied directly to **Project Rostering**, **Project Ordering**, and **Carrot App** so every Android app supports:
1. **Seamless In-Place Upgrades** (update right over the existing app with **zero data loss**).
2. **Permanent Versioned Releases (`v1.x.x`)** on GitHub Releases for **1-minute Rollback**.
3. **Parallel BETA App** (`*.beta` package ID) so you can test new features side-by-side on your phone without touching the live shop app.
4. **1-Tap Full Backup / Restore (`.json`)** saved directly to `Downloads/` + Android Share Sheet.

---

## Step 1 (One-Time Setup Per GitHub Repo): Add the 4 Signing Secrets

Your private 25-year developer signing keystore is stored locally on your Windows PC (outside Git) at:
- `C:\Users\quiet\.brumbys-signing\brumbys-suite-release.p12`
- Ready-to-copy values: `C:\Users\quiet\.brumbys-signing\GITHUB_SECRETS_COPY_PASTE.txt`

> **Important:** Back up `C:\Users\quiet\.brumbys-signing\` to a private USB or private cloud drive, and **never** commit it into a public GitHub repo.

For each app repo (`Customer Order`, `Project Rostering`, `Project Ordering`, `Carrot App`):
1. Open the repo on GitHub → **Settings → Secrets and variables → Actions → New repository secret**.
2. Add these 4 secrets from `GITHUB_SECRETS_COPY_PASTE.txt`:
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_PASSWORD`
   - `ANDROID_KEYSTORE_BASE64`

Once added, every future GitHub Actions build automatically switches from temporary Debug signing to **Fixed Release Signing** (`assembleRelease`).

---

## Step 2: Safe Upgrade Workflow (Test on BETA First)

1. Push experimental changes to the **`beta`** branch (or trigger **Actions → Build Android APK → Run workflow → `beta`**).
2. Download **`Brumbys-Orders-BETA.apk`** from GitHub Releases (`beta-latest`).
   - It installs **side-by-side** with the production app (`Brumby's Orders BETA`), so live shop orders are 100% untouched.
3. Verify the 3 critical flows on your phone: **Niimbot B1 Bluetooth Print**, **Export Excel/Backup to Downloads**, and **Daily Alarm**.
4. When verified:
   - Bump `"version"` in `package.json` (e.g. `1.2.0` → `1.3.0`) and update the version label in the UI.
   - Merge into `main` and push.
   - GitHub Actions automatically publishes:
     - Permanent archive tag **`v1.3.0`** (`Brumbys-Orders-v1.3.0.apk`)
     - Rolling direct link **`latest-apk`** (`Brumbys-Orders.apk`)
5. Update **1 shop phone first** (tap **Full Backup (.json)** first as a safety net, then install the new APK right over the old one), then update the remaining phones.

---

## Step 3: How to Roll Back if a New Version Has a Bug

1. Open **GitHub → Releases** for the app.
2. Pick the previous working version tag (e.g. **`v1.2.0`**) and download `Brumbys-Orders-v1.2.0.apk`.
3. *(If Android blocks downgrading `versionCode` directly)*:
   - Tap **Full Backup (.json)** in the app first (saved to `Downloads/`), uninstall the buggy version, install `v1.2.0`, and tap **Restore Backup** — all orders are back in 10 seconds.
   - Or revert the bad commit on `main`, bump `package.json` patch version (e.g. `1.3.1`), and push so every phone can install-over cleanly without uninstalling!

---

## Step 4: Replicating to Project Rostering, Project Ordering & Carrot App

For each of the other 3 apps:
1. Paste the **exact same 4 GitHub Secrets** into that app's GitHub repository settings.
2. Copy the `build.gradle` version/beta/signing patch block from `scripts/prepare-android.js`.
3. Copy `.github/workflows/build-android-apk.yml` (adjusting only the APK filename prefix, e.g. `Brumbys-Rostering`, `Brumbys-Ordering`, `Carrot-App`).
4. Add the version badge + 1-tap JSON Backup/Restore button in the app's settings/DB screen.
