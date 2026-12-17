# Google Drive Auto-Sync Setup (2 Minutes — One-Time Only)

Once you deploy this script on your Google account, **Brumby's Orders** on every shop phone will automatically:
1. Create **`Brumbys_Bakery_Apps / Brumbys_Pakenham_Orders_DB`** in your Google Drive on first launch.
2. Sync every new order, edit, picking update, and deletion automatically across all phones (with offline queue support).
3. Archive deleted orders into the **`Deleted_Orders`** sheet so nothing is ever lost accidentally.

---

## 4 Simple Steps (Do Once on Your Computer)

1. Open **https://script.google.com/** (signed in with the store owner's Google account) and click **New project**.
2. Name the project **`Brumbys Orders Drive Sync`**, delete the default `myFunction` text, and **paste the entire contents** of [`Code.gs`](./Code.gs). Press **Ctrl+S** to save.
3. Click **Deploy → New deployment**:
   - Type: **Web app** (gear icon)
   - Description: `Brumbys Orders Auto-Sync v1`
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** → **Authorize access** → choose your Google account → click **Advanced → Go to Brumbys Orders Drive Sync (unsafe) → Allow**.
4. Copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).

## Connect Your Phones (2 Options)
- **Fastest (on any phone right now)**: Open **Brumby's Orders → Excel DB tab → Configure Sync URL** → paste the Web app URL → tap **Save & Sync Now**.
- **Pre-baked for all future installs**: Send the Web app URL to the agent to set `DEFAULT_SYNC_URL` in `drive-sync.js` so every newly installed phone connects automatically on first launch without typing anything!
