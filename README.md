# ✈️ Comfort Zone Passport

**Collect a stamp every time you step outside your comfort zone.**

A free iPhone app that lives on your Home Screen. You climb a 6-level ladder of social
challenges, log how nervous you *expected* to be against how nervous you *actually* were,
keep a daily journal, and watch month by month what got easier and what is still hard.

- **Today**: one challenge a day from your level, a "travel-you" prompt, and your daily check-in
- **Ladder**: 6 levels × 5 challenges. About 5 stamps unlock the next level, and repeats count
- **Journal**: a timeline of everything, with filters for *hard moments* and *wins*
- **Calendar**: a month grid with dots for stamps, journal and weight. Tap a day to see it
- **Progress**: monthly stats, expected vs. felt, "what became easier", "still hard", "what held you back", a monthly reflection, and all-time charts
- **Reminders**: push notifications from a free Cloudflare Worker, with no reminders from Friday 2 pm through Saturday (Shabbat)
- **Private**: all your data stays on your phone (IndexedDB). Back it up with one tap

It costs nothing to run: no App Store, no Apple Developer account, no paid services.

---

## What's in this folder

| File | What it does |
|---|---|
| `index.html` | The app's page |
| `styles.css` | How it looks (light and dark mode) |
| `app.js` | Everything the app does |
| `data.js` | The ladder, the challenges and the prompts. **Edit this to change challenges.** |
| `db.js` | Saves your data on the phone (IndexedDB) |
| `charts.js` | The charts |
| `push.js` | Turns notifications on and off |
| `sw.js` | Service worker: offline mode and showing notifications |
| `manifest.webmanifest` | Tells the iPhone the name and icon |
| `icons/` | App icons (`icon.svg` is the original drawing) |
| `worker/` | The Cloudflare Worker that sends reminders |

There's no build step. GitHub Pages serves these files exactly as they are.

---

## 0. Try it on your Mac first

1. Open **Terminal** and go to this folder: `cd path/to/Life-2.0`
2. Start a tiny local web server (Python comes with macOS): `python3 -m http.server 8000`
3. Open **Safari** and go to **http://localhost:8000**
4. Click around. To stop the server, press **Ctrl + C** in Terminal.

> Notifications won't work on `localhost`. That's normal. They need the real HTTPS address from step 1 and the Worker from step 2.

---

## 1. Put the app online (GitHub Pages, free)

1. Merge the pull request into `main`.
2. On GitHub, open the repo and click **Settings** (the tab with the gear).
3. In the left menu, click **Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
5. Set **Branch** to **`main`** and the folder to **`/ (root)`**, then click **Save**.
6. Wait about a minute and refresh. GitHub shows your address, something like
   `https://YOUR-USERNAME.github.io/Life-2.0/`. That's your app.

> GitHub Pages on a free account needs the repository to be **public**. Your *journal data*
> is never in the repo (it lives only on your phone), so the only public thing is the app's code.

---

## 2. Set up the reminder server (Cloudflare Worker, free)

You only do this once. It takes about 15 minutes.

### 2a. Install Node.js on your Mac (one time)
Go to **https://nodejs.org**, download the **LTS** version, and run the installer.
Check it worked by running `node --version` in Terminal. It should print v20 or higher.

### 2b. Create a free Cloudflare account
1. Go to **https://dash.cloudflare.com/sign-up**
2. Enter your email and a password, then click **Sign up**.
3. Open the confirmation email and click the link.
   That's it. You don't need a domain or a credit card.

### 2c. Install Wrangler (Cloudflare's official tool)
```bash
cd worker
npm install
```
This installs **Wrangler** into `worker/node_modules`. It's Cloudflare's own command-line tool,
and only this folder uses it.

### 2d. Log in
```bash
npx wrangler login
```
A browser window opens. Click **Allow**. Then come back to Terminal.

### 2e. Create the storage for your subscription (Workers KV)
```bash
npx wrangler kv namespace create PUSH_KV
```
It prints a block containing `id = "abc123..."`. Open `worker/wrangler.toml`, find
`PASTE_YOUR_KV_NAMESPACE_ID_HERE`, and replace it with that id.

### 2f. Make your keys
```bash
npm run keys
```
This prints three values: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `APP_TOKEN`.
Nothing is saved to a file. Keep the Terminal window open for the next step, and save
`APP_TOKEN` in your password manager, because you'll type it into the app.

### 2g. Store them as Cloudflare secrets (never in the repo)
Run each line. Wrangler asks you to paste the value each time:
```bash
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put APP_TOKEN
npx wrangler secret put VAPID_SUBJECT
```
For `VAPID_SUBJECT`, type `mailto:` followed by your email, for example `mailto:me@example.com`.
Apple's push service requires a contact address. It's stored as a secret so it stays out of the public repo.

> The first `secret put` may ask to create the Worker. Answer **yes**.

### 2h. Deploy
```bash
npx wrangler deploy
```
It prints your Worker's address, something like `https://passport-push.YOUR-NAME.workers.dev`. Copy it.

**Optional, a bit safer:** in `worker/wrangler.toml`, set `ALLOWED_ORIGIN` to your Pages address
(for example `"https://your-username.github.io"`) and run `npx wrangler deploy` again.

---

## 3. Install on your iPhone and turn on reminders ✅

- [ ] Open your GitHub Pages address in **Safari** on the iPhone
- [ ] Tap **Share** (the square with the arrow), then **Add to Home Screen**, then **Add**
- [ ] Open **Passport** from your Home Screen (not from Safari)
- [ ] Tap the **gear** (top right), then go to **Notification server**
- [ ] Paste your **Worker URL**, type your **Access code** (`APP_TOKEN`), and tap **Save server settings**
- [ ] Tap **Turn on** next to Reminders, then **Allow** when iOS asks
- [ ] Tap **Send a test notification**. It should arrive within seconds
- [ ] Optional: change the reminder times (New York time, in 15-minute steps)

### When reminders arrive (New York time, daylight saving handled)

| Reminder | When |
|---|---|
| "Today's challenge: …" (the real challenge for your level) | 12:30 pm, Sunday to Friday |
| "Log your stamp and do your check-in" | 9:00 pm, Sunday to Thursday |
| "Monthly reflection: where you started vs. now" | 8:00 pm, first Sunday of the month |
| Nothing at all | Friday from 2 pm, and all of Saturday |

The Worker checks every 15 minutes (96 small runs a day, well inside the free plan) and never sends the same reminder twice in one day.

---

## Updating the app

1. Edit the files. For example, change challenges in `data.js`.
2. In `sw.js`, bump `CACHE_VERSION` (for example `czp-v1.0.0` to `czp-v1.0.1`), and bump `VERSION` in `app.js` to match.
3. Commit and push to `main`. GitHub Pages updates in about a minute.
4. On the phone, open the app. A **"A new version is ready, Refresh"** banner appears. Tap it.

If you changed the Worker (or the challenges, which the Worker also uses for the 12:30 message):
```bash
cd worker && npx wrangler deploy
```

---

## Backing up your data

Your stamps, journal and photos live **only on your phone**. If you delete the app, they're gone.

- **Export:** go to Settings, then **Export backup**. The iOS share sheet opens. Choose **Save to Files** and put it in iCloud Drive.
  It's one `.json` file with everything, photos included. Your access code is left out on purpose.
- **Import:** go to Settings, then **Import backup**, and pick the file. It *adds* entries (nothing is deleted). Importing the same file twice is safe.
- The app reminds you once a month on the Today tab.
- The app also asks iOS to keep its storage safe (`navigator.storage.persist()`). Installing it to the Home Screen helps with that.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| No "Turn on" button, or it says to add to Home Screen | On iPhone, push only works from the Home Screen app (iOS 16.4 or newer). Open it from the icon, not Safari. |
| "Notifications are blocked" | Go to iPhone **Settings**, then **Notifications**, then **Passport**, and turn on **Allow Notifications**. |
| "The Worker said the access code is wrong" | Re-type `APP_TOKEN` in Settings, or set it again with `npx wrangler secret put APP_TOKEN`. |
| The test works but scheduled reminders don't | Run `cd worker && npx wrangler tail` to watch live logs. In the Cloudflare dashboard, go to **Workers**, then **passport-push**, then **Settings**, then **Triggers**, and check that the cron `*/15 * * * *` is listed. |
| Changed times aren't used | Times sync when you change them. If the Worker was unreachable, toggle a switch off and on again. |

## Running the Worker tests
```bash
cd worker && npm test
```
14 tests check the encryption against the official RFC 8291 example, the VAPID signature,
daylight saving, the Shabbat rules, and the subscribe, send and unsubscribe flow.

## How the pieces fit

```
iPhone (Home Screen app)                          Cloudflare (free)
 ├─ IndexedDB: stamps, check-ins, photos           ┌──────────────────────────┐
 ├─ Service worker: offline + shows pushes  ◀──────│ Worker  (cron every 15m) │
 └─ Settings → POST /subscribe (access code) ─────▶│ KV: your subscription    │
                                                   └──────────────────────────┘
                     Apple Push Service delivers the encrypted message
```
