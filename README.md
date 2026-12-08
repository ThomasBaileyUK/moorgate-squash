# Moorgate Squash

A free, installable web app for Virgin Active Moorgate members to find squash partners, post open courts, run leagues and track Padel-style levels.

- **Hosting:** GitHub Pages (free)
- **Database and logins:** Supabase free tier (free, no card needed)
- **On iPhone:** open the site in Safari → Share → **Add to Home Screen**. It then opens full-screen with its own icon, like an app.

Until you add Supabase keys, the app runs in **demo mode**: it's fully clickable with made-up players, but data only lives in that one browser.

---

## What it does

| Area | Features |
|---|---|
| **Play** | Post a court you've booked (time, length, court, level range, competitive or friendly, optional league). Anyone can join; the host gets notified. Filters for "my level", "today & tomorrow", competitive and friendly. Share a game to WhatsApp, add it to your calendar. |
| **24-hour reminder** | If nobody has joined your court 24 hours before play, you get a notification (and a banner on the home screen) reminding you to cancel the booking in the Virgin Active app. The calendar file you download also carries a 25-hour alert for open courts. |
| **Results** | Report a score (best of 3 or 5, optional game scores). Your opponent confirms or disputes it; levels only change after they confirm. |
| **Levels** | 0.5–7.0, like padel. Starting level from 4 sign-up questions. Beating a higher-rated player moves you more; 3–0 counts more than 3–2; a winner never drops. A reliability % shows how settled a level is (new players move faster). Friendly matches don't change levels. |
| **Leagues** | Anyone can create one: name, day, time of day, level range, max players, best of 3/5, points for win, loss and per game, rated or friendly, start and end dates, house rules. Live standings, "your remaining fixtures", results list, organiser tools (remove players, finish or delete the league). |
| **Players** | Search, filter by level, by day or "free when I am" (availability grid), profiles with level chart, head-to-head and predicted win chance. |
| **Rankings** | Whole club by level, established players only, or most active in the last 30 days. |

Login is **membership number + password**. Members also give an email at sign-up, used only for password resets. Membership numbers aren't checked against Virgin Active (there's no public way to do that).

---

## Set-up (about 20 minutes, all free)

### 1. Put the app on GitHub Pages

1. Create a free account at [github.com](https://github.com).
2. Click **+ → New repository**. Name it e.g. `moorgate-squash`, set it to **Public**, and create it.
3. On the new repo page click **uploading an existing file**. Drag in **everything inside** the unzipped `moorgate-squash` folder (`index.html`, `styles.css`, `sw.js`, `manifest.webmanifest`, `README.md`, and the `js`, `icons` and `supabase` folders). Click **Commit changes**.
4. Go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
5. After a minute your app is live at `https://YOUR-USERNAME.github.io/moorgate-squash/`. It works now in demo mode.

### 2. Create the database (Supabase)

1. Sign up at [supabase.com](https://supabase.com) and create a **New project** (pick the **London** region; save the database password somewhere safe).
2. When it's ready, open **Database → Extensions**, search for **pg_cron** and enable it. (This runs the 24-hour reminders.)
3. Open **SQL Editor → New query**, paste in the whole of `supabase/schema.sql`, and click **Run**. You should see "Success".

### 3. Set up logins

1. **Authentication → Sign In / Providers → Email**: turn **Confirm email** **off** and save. (The free plan only sends a few emails an hour, so confirmation emails would block sign-ups. Password resets still work.)
2. **Authentication → URL Configuration**: set **Site URL** to your GitHub Pages address and add the same address under **Redirect URLs**.

### 4. Connect the app to the database

1. In Supabase, go to **Project Settings → API** (or **API Keys**). Copy the **Project URL** and the **anon / publishable** key. That key is designed to be public; the security rules in `schema.sql` protect the data. **Never** use the `service_role` / secret key in the app.
2. On GitHub, open `js/config.js`, click the pencil icon to edit, and paste them in:
   ```js
   SUPABASE_URL: 'https://abcdefgh.supabase.co',
   SUPABASE_ANON_KEY: 'eyJhbGciOi...',
   ```
3. Commit. Within a minute or two the site switches from demo mode to live (refresh, or close and reopen the home-screen app).

### 5. Make yourself admin (optional)

Sign up in the app, then run this in the Supabase SQL Editor with your membership number:

```sql
update public.profiles set is_admin = true where member_no = '12345678';
```

Admins can delete any game or league.

---

## Running it day to day

- **Advertising:** a QR code to the site on a poster by the courts works well. Check with the club manager before putting anything up, and keep the "unofficial" wording: don't use Virgin Active's logo or branding, so nobody mistakes it for an official Virgin Active app.
- **Forgotten password:** members tap *Forgot password?* and enter their sign-up email. If that fails, reset it for them in the SQL Editor:
  ```sql
  update auth.users set encrypted_password = crypt('NewTempPass1', gen_salt('bf'))
  where id = (select id from public.profiles where member_no = '12345678');
  ```
- **Wrong result confirmed:** delete it in Supabase **Table Editor → matches** (levels won't roll back automatically; adjust `profiles.level` by hand if needed).
- **Free-tier limits:** Supabase pauses a free project after about a week with **no visits at all**. Unpause it from the dashboard if that happens. 500 MB of database is many years of squash results.
- **Updating the app:** edit files on GitHub, or upload new versions. Members get the update the next time they open it.

## Customising

Everything club-specific is in `js/config.js`: app name, club name, court names, default game length and the booking link (it opens the Virgin Active booking page on the game's date).

The level maths is in `js/rating.js` and is mirrored in `confirm_match()` in `supabase/schema.sql`. If you change one, change the other.

## Files

```
index.html             app shell
styles.css             design
manifest.webmanifest   lets phones install it
sw.js                  offline support
icons/                 home-screen icons
js/config.js           your settings and Supabase keys
js/app.js              all screens
js/rating.js           level model and sign-up questions
js/store-supabase.js   live data
js/store-demo.js       demo data (used when no keys are set)
supabase/schema.sql    database tables, security rules, reminder job
```

## Ideas for version 2

- Push notifications on iPhone (supported for home-screen web apps on iOS 16.4+; needs a small Supabase Edge Function)
- Direct challenges and invites to a specific player
- Knockout tournaments with a draw
- Box leagues with automatic promotion and relegation between boxes
- Doubles
