# PetNova

**Every Paw Deserves to Find Its Way Home.**
Pet finding, identification, recovery and rescue platform. Launch market: Bengaluru, then India.

## What's in the box
Frontend and backend are separate, so you can fix either one on its own.

| Folder | What it is |
|---|---|
| `frontend/` | The website: React 18 + Vite + Tailwind, installable on phones (PWA). Pages are in `frontend/src/pages`, shared pieces in `frontend/src/components`, logic in `frontend/src/lib` |
| `backend/supabase/schema.sql` | Database: tables, Row Level Security, license numbers, matching and alert functions, storage |
| `backend/supabase/seed.sql` | Optional demo rows (badged "Demo", excluded from statistics) |
| `backend/supabase/functions/send-push` | Edge Function that delivers push alerts to phones |
| `backend/ai-service/` | **Python** (FastAPI + PyTorch + CLIP) service: checks photos show a pet, detects species, creates match embeddings |

## Setup
### Run a clone with PetNova's shared database
1. Copy `frontend/.env.example` to `frontend/.env`. Its public Supabase URL and publishable key connect the clone to PetNova's shared database.
2. From `frontend/`, run `npm install` and `npm run dev`.
3. For a deployed clone, its URL must be allowed under the shared project's *Authentication > URL Configuration* so confirmation links can return to it.

### Use your own Supabase project
1. Create a Supabase project. Under *Authentication > Providers > Email*, make sure **Confirm email is ON**. In *SQL Editor*, run `backend/supabase/schema.sql` on the new project.
2. Copy `frontend/.env.example` to `frontend/.env`, then replace `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` with that project's URL and public publishable key. Never put a `service_role` or secret key in the frontend or GitHub.
3. From `frontend/`, run `npm install` and `npm run dev`.

**AI service (optional).** See `backend/ai-service/README.md`. Set `VITE_AI_URL` to its address. Without it the app runs the CLIP model inside the visitor's browser (about 90 MB download, cached afterwards).

**Admin for a project you own.** Sign up and confirm your e-mail, then in that project's SQL Editor run `update profiles set role = 'admin' where id = '<your auth user id>';`. Do not run this against the shared project unless you own it.

If the schema was already run before its table grants were added, do not rerun the full schema; run these grants in the Supabase SQL Editor. Row-level security policies still control which rows and actions are allowed:

```sql
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
```

**Shared database notice:** clones using the included public configuration share the same user accounts, records, storage quota, and Supabase limits. Keep email confirmation enabled and the schema's row-level security policies in place. Add each deployed clone's allowed redirect URL under Supabase *Authentication > URL Configuration*.

### GitHub and configuration safety
* Upload the source folders, SQL schema, public assets, lockfile, README, `.gitignore`, and `frontend/.env.example`.
* Do not upload `frontend/.env`, `node_modules/`, `dist/`, Python virtual environments, or any service-role, webhook, or VAPID private key. `.gitignore` excludes local environment files and generated dependencies/build output.
* The Supabase URL and publishable key in `.env.example` are public browser configuration. Since the repository is intended to be cloned, every clone using them writes to the same Supabase project; never replace the publishable key with a `service_role` key.

### Cloudflare Pages deployment
1. Connect the GitHub repository to Cloudflare Pages and set the root directory to `frontend`, the build command to `npm run build`, and the build output directory to `dist`.
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build environment variables using the public values in `frontend/.env.example`. Never use a `service_role` key or any other secret in frontend code or build variables.
3. The current public deployment is <https://petnova-civic-ai-p.pages.dev>. In Supabase *Authentication > URL Configuration*, set the Site URL to the deployed address and add `https://petnova-civic-ai-p.pages.dev/**` to the allowed redirect URLs. Keep local redirect URLs for local testing. If using the shared database, changes require access to the PetNova Supabase project.
4. Cloudflare Pages automatically builds and deploys commits pushed to the connected production branch. Add the deployed HTTPS address as a URL-prefix property in Google Search Console and request indexing if desired; Google decides when and whether to show it. A custom domain must be owned and pointed at Cloudflare before it can be used.

After a new account confirms its email, PetNova offers to register a pet and upload photos, with an option to explore without registering one.

## Rules the platform enforces
* **Verified accounts.** Sign-up sends a confirmation e-mail. Until it is confirmed the user cannot sign in, and the database itself rejects every write from an unverified account (`is_verified()` in each policy). Use *Forgot password?* on the sign-in page to request a reset link; open it in the same browser to choose a new password.
* **Any number of pets per account.** There is no limit.
* **Photo must be a pet.** Every pet registration and every lost or found report is checked by AI: photos that are not an animal are rejected, and a photo that looks like a different species than the one selected is flagged.
* **License number for every pet,** issued automatically and never changed:

  `<species letter>-<BREED>-<6-character unique code>`, e.g. `D-LABRADOR-7K3M9Q`, `C-PERSIAN-4HX2NB`

  | D dog | C cat | B bird | O cow | G goat | H horse | R rabbit | S sheep | P pig | X other |
  |---|---|---|---|---|---|---|---|---|---|

  Cow uses **O** because **C** belongs to cat. Anyone can look a license up from *Find a Pet*, and it is printed on the QR card and tag page. The code alphabet skips 0, O, 1 and I so it is easy to read aloud.

## How matching and alerts work
1. A **lost** report is compared with all found reports. A **found** report is compared with all lost reports **and every registered pet**, so an owner is warned even before they report the pet missing. A newly registered pet is also checked against existing found reports.
2. Matches above the "Possible" threshold create AI-match records and notify both sides.
3. **If nothing matches, every PetNova member is alerted** (members can opt out under Settings > Community alerts). People inside their chosen 1/5/10/25 km radius get the "nearby" alert as before.
4. Alerts appear in the app instantly (live badge and toast), as phone notifications while the site is open, and, once push is configured, even when it is closed.

AI results are **suggestions, not confirmed identities**. Thresholds are stored in the `ai_settings` table and editable by admins (*Admin > AI matching*). The defaults (0.88 high, 0.78 possible) are starting points, not measured values: calibrate them with real lost/found photo pairs before relying on them.

## Mobile
* Fully responsive with a bottom navigation bar, a large "+" report button, and phone-friendly forms (photos are shrunk before upload).
* Registration, pet details, QR tags and alerts all work in the phone browser. On Android Chrome, *Settings > Install PetNova* adds it to the home screen. On iPhone use Share > Add to Home Screen (required by iOS before it allows notifications).
* **Phone notifications.** Open Settings > "Enable alerts on this device". Out of the box this shows alerts while the site is open or in the background. For alerts when the app is fully closed:
  1. Generate VAPID keys: `npx web-push generate-vapid-keys`. Put the public key in `VITE_VAPID_PUBLIC_KEY`.
  2. `cd backend && supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com WEBHOOK_SECRET=<random string>`
  3. `cd backend && supabase functions deploy send-push --no-verify-jwt`
  4. Dashboard > *Database > Webhooks*: new webhook on table `notifications`, event **Insert**, type *Supabase Edge Functions* (or HTTP) pointing to `send-push`, with header `x-webhook-secret: <the same string>`.

## Privacy
* Phone numbers live in `report_private` (owner and admin only). Finders contact owners through in-app messages.
* Report coordinates are rounded to about 110 m by a database trigger. Forms tell users to pick a landmark, not a home.
* QR and license pages expose only name, breed, colour, marks, photo, license and the owner's first name.
* Notification helper functions cannot be called from the browser (spam protection).

## Known limits (please read)
* The frontend production build and browser import of the photo AI library have been verified. Full account creation, pet registration, and lost/found matching still need end-to-end verification against the live Supabase project.
* **AI accuracy is unmeasured.** CLIP is good at "is this a dog" and "do these two photos look alike", but telling two similar-looking dogs apart is hard. Treat matches as leads. Photo checks run in the user's browser when no AI service is set, so a determined user could bypass them. Use the Python service (with `SUPABASE_URL`/`SUPABASE_ANON_KEY` set) for stricter checks, and have admins moderate reports.
* Phone verification by SMS OTP is not included (needs an SMS provider). E-mail verification is enforced.
* WhatsApp uses the standard click-to-share link. Automated WhatsApp Business messages need a Meta business account.
* The Python service uses CLIP ViT-B/32. A larger model is more accurate but needs a different vector size in the schema.
* Reports are published immediately and moderated afterwards by admins.
* Distance filtering in search runs in the browser over the latest 500 reports of each type.

## Migrated Features (Migration 002)
1. **Database Upgrade (Non-Destructive)**: Run `backend/supabase/migrations/002_migrate_petnova_features.sql` in the Supabase SQL Editor to enable multi-angle `pet_photos`, per-pet & per-user privacy tables, QR rotation (`rotate_qr_code`), confirmation-gated `missing_pet_reports`, Instagram-style `missing_pet_posts` community feed, `found_pet_reports`, `verify_ai_match`, and `recovery_records`.
2. **Optional Gemini AI**: Set `GEMINI_API_KEY` (and optional `GEMINI_MODEL=gemini-2.5-flash`) in `backend/ai-service/` and `VITE_AI_URL` in `frontend/.env` to enable multimodal missing-pet post generation and found-pet feature comparison. Without `GEMINI_API_KEY`, CLIP verification/embeddings and local draft templates still operate transparently.

## AI Camera Identification & Recovery (Migration 003)
Run `backend/supabase/migrations/003_ai_camera_identification.sql` in the Supabase SQL Editor (after 002) to enable this feature. It is additive and reuses the existing `pets`, `pet_photos`, `ai_matches`, `found_reports`, `found_pet_reports`, `notifications` and `pet-photos` storage infrastructure. If the migration cannot be applied (for example on the shared database), identification falls back to querying public profile data in the browser and found reports fall back to the existing `community_form` workflow; the camera-specific dashboard and delivery status then stay unavailable.

* **Home → "Identify a Pet Using AI Camera"** (`/identify`): live camera preview, capture, front/rear switch, upload, retake and an animated AI progress indicator. Camera streams stop on close/unmount; permission, no-camera and unsupported-browser errors show friendly messages.
* **Identification**: the photo is verified as a pet and embedded with CLIP ViT-B/32 (512-d). The Python service exposes `POST /identify-pet` (guests allowed, returns only privacy-safe fields). Without `VITE_AI_URL`, the browser CLIP model calls the `identify_pet_candidates` RPC directly. Candidates are deduplicated per pet, species-filtered, privacy-filtered, compared with cosine similarity and limited to the top 10.
* **Categories**: >80% very high, 65–80% high, 50–65% potential; below 50% is never returned or notified. A score is a visual lead, not a confirmed identity.
* **Found report**: identification creates nothing by itself. Only after the finder reviews and confirms a form does the app save the photo, create the found report, store the AI results in `found_pet_reports.ai_analysis`, link matching pets/lost reports via `ai_matches` (`match_source = camera_capture`) and notify matching owners once per owner/report (`dedupe_key`).
* **Notifications**: in-app (live Realtime badge/toast) immediately; browser/system and web push through the existing `send-push` Edge Function. `notifications` now tracks `delivery_status` (pending/sent/read/failed), `delivered_at`, `last_error` and a privacy-safe `photo_url`. Deploy the updated `send-push` function and keep the webhook configured as described in *Phone notifications*. There is no transactional email provider in this project, so email delivery is not included; in-app and push are the supported channels.
* **Owner dashboard → "AI Found Pet Matches"**: review similarity, found location/date, report and notification status; confirm interest, message the finder securely, mark reunited or reject. Confirming interest does not close the report — only an explicit reunion confirmation does.

## AI Social Media Promotion & Pet Rescue Automation (Migration 005)
1. **Database**: Run `backend/supabase/migrations/005_social_media_campaigns.sql` in your Supabase SQL Editor (additive: adds `social_media_accounts`, `social_media_settings`, `pet_campaigns`, `campaign_posts`, `campaign_analytics`, `campaign_history`, `track_campaign_click`, and owner social consent flags on `lost_reports`).
2. **Edge Function (`social-campaign`)**:
   - `cd backend && supabase secrets set SOCIAL_TOKEN_ENCRYPTION_KEY=<random-32-char-secret>`
   - `cd backend && supabase functions deploy social-campaign --no-verify-jwt`
3. **Admin Dashboard → "Social Media Campaigns"**: includes all 9 modules (Dashboard, Connected Social Accounts, AI Campaign Generator, Post Preview & Editor, Campaign Approval, Campaign Scheduler, Campaign History, Campaign Analytics, and Social Media Settings) plus `/c/:slug` click tracking and explicit-approval Meta Ads staging.
4. **Security & Policies**: API access tokens are AES-GCM encrypted server-side and never returned to browser code; Instagram/Facebook publishing uses official Graph APIs and never claims success unless confirmed by the platform API; paid advertising requires explicit admin approval of budget, audience, and duration before staging a `PAUSED` Meta campaign.
