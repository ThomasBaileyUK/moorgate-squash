# Moorgate Squash

A free, installable web app for Virgin Active Moorgate members to find squash partners, post open courts, run leagues and track Padel-style levels.

- **Hosting:** Cloudflare Pages at https://moorgate-squash.pages.dev (free). Files live on GitHub; every upload there redeploys automatically. Old github.io links forward to the new address.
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
| **Leagues** | Anyone can create one. **Round robin**: everyone plays everyone, with live standings. **Box leagues**: players are grouped into boxes by level (3–8 per box), rounds last 1–6 weeks, and the top 1–2 in each box go up and the bottom 1–2 go down. New rounds start automatically. Every player gets their matchups, a play-by date and the times they're both usually free, plus a reminder 2 days before the deadline. |
| **Knockout tournaments** | Draws of 4–32, seeded by level (top seeds kept apart, byes to the top seeds) or random. Each round has a deadline; winners move through the bracket automatically once results are confirmed. Organisers can award walkovers. |
| **Challenges & friends** | Challenge a specific player (competitive) or invite them to a friendly. Only they can accept; if they decline, the court opens to everyone. Add friends to see their open courts first. Propose a time for any league or tournament match in one tap. |
| **Push notifications** | Invites, joins, results to confirm, new matchups, deadlines and reminders arrive on the phone (Android, and iPhone with iOS 16.4+ once the app is on the home screen). |
| **Team leagues (company v company)** | Companies enter a team; the captain ranks the players. Each fixture is played over 1–5 rubbers (No.1 v No.1, No.2 v No.2…) and the team winning most rubbers wins. Fixtures are scheduled automatically (byes for odd numbers), each matchday is announced to both teams, and there's a team table. |
| **Private competitions** | Any league or knockout can be private, e.g. a company's internal championship. It gets a join code and an invite link (`…#/join/CODE`), and isn't shown to anyone else. |
| **Match suggestions** | Every Monday morning each player gets their best-matched opponents (close in level, free at the same times, not played recently, friends get a boost). Also shown live on the Play page. Players can turn the Monday message off. |
| **Call-outs** | A host with a booked court and no partner can ping players at that level who are usually free at that hour. Only for courts already booked, once per game. |
| **Calendar feed** | Each player gets a private calendar link: booked games, open courts and play-by deadlines appear in their iPhone, Google or Outlook calendar and stay up to date. |
| **Players** | Search, filter by level, by day or "free when I am" (availability grid), profiles with level chart, head-to-head and predicted win chance. |
| **Rankings** | Whole club by level, established players only, or most active in the last 30 days. |

Login is **email + password**. A membership number is optional at sign-up and only stops duplicate accounts. Membership numbers aren't checked against Virgin Active (there's no public way to do that).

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

Sign up in the app, then run this in the Supabase SQL Editor with your email:

```sql
update public.profiles set is_admin = true where id = (select id from auth.users where email = 'you@example.com');
```

Admins can delete any game or league.

### 6. Turn on push notifications (one-off, about 10 minutes)

You'll need the private setup sheet that came with this version (it holds your secret keys; never put it on GitHub).

1. **Database → Extensions**: enable **pg_net** (and **pg_cron** if it isn't on yet).
2. **SQL Editor**: run the latest `supabase/schema.sql` again. It's safe to re-run and keeps your data.
3. **Edge Functions → Deploy a new function → Via Editor**. Name it `push`, replace the sample code with everything in `supabase/functions/push/index.ts`, and deploy.
4. Open the `push` function's settings and turn **off** "Verify JWT" (the function checks its own secret instead).
5. **Edge Functions → Secrets**: add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` and `PUSH_SECRET` from the setup sheet.
6. **SQL Editor**: run the short "connect the database to the push function" snippet from the setup sheet.
7. On your phone, open the app (from the home screen on iPhone), go to **Me → Notifications → Turn on**.

### 7. Turn on the calendar feed (one-off, about 3 minutes)

1. **Edge Functions → Deploy a new function → Via Editor**. Name it `calendar`, replace the sample code with everything in `supabase/functions/calendar/index.ts`, and deploy.
2. Open the `calendar` function's settings and turn **off** "Verify JWT" (calendar apps can't sign in; each player's link has its own secret).
3. In the app: **Me → Add your games to your calendar**.

**Later, if Supabase retires the old "anon" key:** both functions read the app's key from `SUPABASE_ANON_KEY`, which Supabase provides automatically. If push clean-up or the calendar stops working after Supabase switches off legacy keys, add a secret `APP_PUBLIC_KEY` set to your publishable key (`sb_publishable_…`, the same one in `js/config.js`).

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
supabase/schema.sql    database tables, security rules, hourly jobs (re-run it after each update)
supabase/functions/push/index.ts       the push notification sender (Supabase Edge Function)
supabase/functions/calendar/index.ts   the personal calendar feed (Supabase Edge Function)
```

## Version history

- **v3.2** (review and fixes): blocked a way for members to run script in other people's browsers (match scores and some names weren't escaped); locked every internal database function so nobody can send fake notifications; removed the old membership-number login (it allowed unlimited password guessing); stopped a fixture or knockout match being reported and confirmed twice; disputed results can now be re-reported; the hourly job keeps running even if one league can't start its next round; large tables load fully past 1,000 rows; half-filled forms are no longer wiped when the app refreshes in the background; game times always use UK time; sign-out fully clears the previous member's details; text length limits.
- **v3**: team (company) leagues, private competitions with join codes, weekly match suggestions, call-outs, calendar feed.
- **v2**: box leagues with promotion/relegation, knockout tournaments, challenges and invites, friends, push notifications, hourly availability.
- **v1**: open courts, Padel-style levels, round-robin leagues, rankings.
