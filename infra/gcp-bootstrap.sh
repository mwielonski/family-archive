#!/usr/bin/env bash
# Phase 5: Idempotent single-project GCP bootstrap (us-east1, target idle cost <= $15/mo)
# Usage:
#   PROJECT_ID=your-gcp-project-id BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX ./infra/gcp-bootstrap.sh
set -euo pipefail

PROJECT_ID="${PROJECT_ID:?Set PROJECT_ID (globally unique GCP project ID)}"
REGION="${REGION:-us-east1}"
SQL_INSTANCE="${SQL_INSTANCE:-familytree-pg}"
DB_NAME="${DB_NAME:-familytree}"
MEDIA_BUCKET="${PROJECT_ID}-media-originals"
EXPORTS_BUCKET="${PROJECT_ID}-exports-backups"
AR_REPO="familytree"
AGENT_SA_NAME="claude-agent"

echo "==> Configuring project ${PROJECT_ID} in ${REGION}"
if ! gcloud projects describe "${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud projects create "${PROJECT_ID}" --name="Family Archive"
fi
if [ -n "${BILLING_ACCOUNT:-}" ]; then
  gcloud billing projects link "${PROJECT_ID}" --billing-account="${BILLING_ACCOUNT}"
fi
gcloud config set project "${PROJECT_ID}"

echo "==> Enabling required GCP APIs"
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  storage.googleapis.com \
  identitytoolkit.googleapis.com \
  secretmanager.googleapis.com \
  pubsub.googleapis.com \
  cloudscheduler.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com

echo "==> Creating Artifact Registry repository"
gcloud artifacts repositories describe "${AR_REPO}" --location="${REGION}" >/dev/null 2>&1 || \
  gcloud artifacts repositories create "${AR_REPO}" --repository-format=docker --location="${REGION}"

echo "==> Provisioning Cloud SQL for PostgreSQL 16 (db-f1-micro + 14-day backups + PITR)"
if ! gcloud sql instances describe "${SQL_INSTANCE}" >/dev/null 2>&1; then
  gcloud sql instances create "${SQL_INSTANCE}" \
    --database-version=POSTGRES_16 \
    --edition=ENTERPRISE \
    --tier=db-f1-micro \
    --region="${REGION}" \
    --storage-size=10 \
    --storage-type=SSD \
    --backup-start-time=04:00 \
    --retained-backups-count=14 \
    --enable-point-in-time-recovery
fi
gcloud sql databases describe "${DB_NAME}" --instance="${SQL_INSTANCE}" >/dev/null 2>&1 || \
  gcloud sql databases create "${DB_NAME}" --instance="${SQL_INSTANCE}"

echo "==> Creating private Cloud Storage buckets (uniform bucket-level access, zero public access)"
for B in "${MEDIA_BUCKET}" "${EXPORTS_BUCKET}"; do
  if ! gcloud storage buckets describe "gs://${B}" >/dev/null 2>&1; then
    gcloud storage buckets create "gs://${B}" \
      --location="${REGION}" \
      --uniform-bucket-level-access \
      --public-access-prevention
  fi
done

# 90-day lifecycle retention on exports bucket (§12.2)
cat <<EOF > /tmp/exports-lifecycle.json
{"rule": [{"action": {"type": "Delete"}, "condition": {"age": 90}}]}
EOF
gcloud storage buckets update "gs://${EXPORTS_BUCKET}" --lifecycle-file=/tmp/exports-lifecycle.json
rm -f /tmp/exports-lifecycle.json

echo "==> Creating Pub/Sub topics (§3.2)"
for TOPIC in familytree-submission-created familytree-submission-validated familytree-submission-decided familytree-ingest-completed; do
  gcloud pubsub topics describe "${TOPIC}" >/dev/null 2>&1 || gcloud pubsub topics create "${TOPIC}"
done

echo "==> Creating Research Agent agent service account (§5.5)"
gcloud iam service-accounts describe "${AGENT_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "${AGENT_SA_NAME}" --display-name="Research Agent Genealogy Agent"

echo "==> Creating Secret Manager placeholders (populate values before deploying)"
for SECRET in DATABASE_URL AGENT_API_KEY GEMINI_API_KEY RESEND_API_KEY LOCAL_SIGNING_SECRET; do
  gcloud secrets describe "${SECRET}" >/dev/null 2>&1 || \
    gcloud secrets create "${SECRET}" --replication-policy="automatic"
done

echo "==> Bootstrap complete!"
echo "Next steps:"
echo "  1. Enable Google + Email Link sign-in providers in Identity Platform console."
echo "  2. Add secret versions for DATABASE_URL, AGENT_API_KEY, GEMINI_API_KEY, RESEND_API_KEY."
echo "  3. Deploy via Cloud Build: gcloud builds submit --config infra/cloudbuild.yaml ."
