# Deploying Family Archive to Your Own GCP Environment

This guide walks you through hosting a **private, invite-only** instance of Family Archive on Google Cloud Platform (Cloud Run + Cloud SQL Postgres + private GCS + Firebase Auth).

---

## Architecture & Estimated Cost

| Service | Configuration | Typical Low-Traffic Cost |
| :--- | :--- | :--- |
| **Cloud Run** (`family-tree-web`) | Scale-to-zero (`min-instances=0`) | ~\$0/mo within free tier |
| **Cloud SQL (PostgreSQL)** | Small single-zone instance | ~\$8–15/mo |
| **Cloud Storage (GCS)** | Private buckets (media + exports) | < \$1/mo for typical archive |
| **Firebase Auth / Identity Platform** | Invite-only Google + Email Link | \$0/mo (free tier) |
| **Artifact Registry + Cloud Build** | Container image builds | ~\$0/mo within free tier |

---

## Prerequisites

- A Google Cloud account with billing enabled
- [`gcloud` CLI](https://cloud.google.com/sdk/docs/install) installed and authenticated (`gcloud auth login`)
- A Firebase project linked to your GCP project (for Auth)
- Your own fork or clone of `mwielonski/family-archive`

---

## Step 1: Configure Your Archive

```bash
cp .env.example .env
cp archive.config.example.json archive.config.json
```

Edit `archive.config.json` with your archive title, line labels (`line_a` / `line_b`), and optional documentary title.

---

## Step 2: Bootstrap GCP Infrastructure

Review and run `infra/gcp-bootstrap.sh` with your own unique GCP project ID:

```bash
export PROJECT_ID="my-family-archive-123"
export REGION="us-east1"
export BILLING_ACCOUNT="XXXXXX-XXXXXX-XXXXXX"

chmod +x infra/gcp-bootstrap.sh
PROJECT_ID="$PROJECT_ID" REGION="$REGION" BILLING_ACCOUNT="$BILLING_ACCOUNT" \
  ./infra/gcp-bootstrap.sh
```

This creates/enables:
- Required APIs (Cloud Run, Cloud Build, Artifact Registry, Cloud SQL, Secret Manager, Storage)
- Private GCS buckets (`$PROJECT_ID-media-originals` and `$PROJECT_ID-exports-backups`) with **uniform bucket-level access** and **no public access**
- Artifact Registry Docker repository
- Service accounts for Cloud Run and optional Research Agent access
- Secret Manager placeholders (DB URL, agent API key, optional Gemini/Resend keys)

> [!IMPORTANT]
> Update `ADMIN_EMAILS` in `infra/cloudbuild.yaml` (or via Cloud Run env vars) to your own email address before deploying.

---

## Step 3: Set Up Firebase Authentication

1. Open [Firebase Console](https://console.firebase.google.com/) and link your GCP project (`$PROJECT_ID`).
2. Go to **Authentication → Sign-in method** and enable:
   - **Google** (recommended primary login)
   - **Email/Password → Email link (passwordless sign-in)** (optional, for non-Google family members)
3. Under **Authentication → Settings → Authorized domains**, add your Cloud Run hostname (`your-service-url.run.app`) and any custom domain.
4. Note your Web API key (`VITE_FIREBASE_API_KEY`) and auth domain (`VITE_FIREBASE_AUTH_DOMAIN`).

---

## Step 3b: Set Up Your Gemini API Key (Optional — AI & Live Research Agent)

Family Archive uses a single `GEMINI_API_KEY` to power **Ask AI**, **Ancestor Chat**, and the **Research Agent** tab.

1. Create a key at [Google AI Studio](https://aistudio.google.com/apikey).
2. *(Recommended for Research Agent live web search)* **Enable billing** on the key's Google AI Studio project.
   - Without billing, free-tier keys still work for **Ask AI**, and the **Research Agent** automatically falls back to a tailored research plan + pre-filled links to free genealogy archives (FamilySearch, Chronicling America, Internet Archive, Find a Grave).
3. Store the key securely in **Secret Manager** (never commit it to git):
   ```bash
   printf '%s' "YOUR_GEMINI_API_KEY" | \
     gcloud secrets create GEMINI_API_KEY --project="$PROJECT_ID" --data-file=- \
     || printf '%s' "YOUR_GEMINI_API_KEY" | \
     gcloud secrets versions add GEMINI_API_KEY --project="$PROJECT_ID" --data-file=-
   ```
4. Mount it on Cloud Run after your first deploy (or via `infra/cloudbuild.yaml`):
   ```bash
   gcloud run services update family-tree-web \
     --project="$PROJECT_ID" \
     --region="$REGION" \
     --update-secrets=GEMINI_API_KEY=GEMINI_API_KEY:latest
   ```
   *(For local development, simply paste `GEMINI_API_KEY=...` into your gitignored `.env` file.)*

---

## Step 4: Deploy via Cloud Build → Cloud Run

```bash
gcloud builds submit \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --config=infra/cloudbuild.yaml \
  --substitutions="_REGION=$REGION,_TAG=v1,_VITE_FIREBASE_API_KEY=YOUR_KEY,_VITE_FIREBASE_AUTH_DOMAIN=$PROJECT_ID.firebaseapp.com,_API_PUBLIC_URL=https://YOUR_SERVICE_URL" \
  .
```

Security defaults enabled automatically:
- Strict `Content-Security-Policy` (including `media-src 'self' https://storage.googleapis.com blob:` for private documentary playback)
- `X-Robots-Tag: noindex, nofollow` on every response
- Invite-only authentication gate on all archive API routes

---

## Step 5: Verify & Invite Family

1. **Health check:**
   ```bash
   curl -sI https://YOUR_SERVICE_URL/healthz
   ```
   Confirm `HTTP/2 200` and `x-robots-tag: noindex, nofollow`.
2. **Sign in as Admin** using the email configured in `ADMIN_EMAILS`.
3. **Populate data:**
   - Either load the fictional demo dataset (`npm run seed:sample`) to verify the UI, **or**
   - Upload your own export bundle via `POST /api/v1/ingest/bulk` ([Ingest Contract](methodology/ingest-contract.md)).
4. **Invite family members** from **Admin → Users & Invites**.

---

## Step 6: Optional Upgrades

- **Ask AI & Live Research Agent:** See [Step 3b](#step-3b-set-up-your-gemini-api-key-optional--ai--live-research-agent) to add `GEMINI_API_KEY` in Secret Manager. Toggle beta features (like Ancestor Chat) per user in **Admin → Users**.
- **Invite Email Delivery:** Set `EMAIL_MODE=resend` and `RESEND_API_KEY` in Secret Manager.
- **Private Documentary Streaming:** Upload your MP4 + `.srt` to `gs://$PROJECT_ID-media-originals/documentary/` ([Documentary Pipeline](methodology/documentary-pipeline.md)).
- **Custom Domain:** Map your domain in **Cloud Run → Manage Custom Domains** and add it to Firebase Authorized Domains.

---

## Troubleshooting

| Symptom | Likely Cause & Fix |
| :--- | :--- |
| **Sign-in popup blocked / unauthorized domain** | Add your exact Cloud Run URL or custom domain in Firebase → Authentication → Settings → Authorized domains. |
| **Documentary video shows `0:00` and won't play** | Verify CSP includes `media-src 'self' https://storage.googleapis.com blob:` (default in `apps/api/src/app.ts`) and object `content-type` is `video/mp4`. |
| **403 on signed GCS URLs** | Ensure the Cloud Run service account has `roles/iam.serviceAccountTokenCreator` (for `signBlob`) and read access to the media bucket. |
| **Research Agent shows fallback notice (429)** | Your `GEMINI_API_KEY` hit Google Search grounding quota. Enable billing on the key in Google AI Studio for live web search; the pre-filled archive links still work immediately. |
| **Empty tree after deploy** | Expected! The database starts empty until you run `npm run seed:sample` or ingest your own export bundle. |
