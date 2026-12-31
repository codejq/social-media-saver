#!/bin/bash
# One-time Google Cloud setup for automatic publishing. Run it in https://shell.cloud.google.com
# It lets only this repo's main branch act as one service account. No key is created.
# The store allows one service account per publisher, so this uses the same one as
# ownbook-extension (chrome-web-store in the project play-publishing-517010).
# Usage: bash setup-publishing.sh   (safe to run again)
set -euo pipefail
REPO=codejq/social-media-saver
PROJECT_ID=${PROJECT_ID:-play-publishing-517010}
echo "Using Google Cloud project: $PROJECT_ID"
SA="chrome-web-store@$PROJECT_ID.iam.gserviceaccount.com"
POOL=github-social-saver
g() { gcloud --project "$PROJECT_ID" --quiet "$@"; }

g services enable chromewebstore.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com
g iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  g iam service-accounts create chrome-web-store --display-name "Chrome Web Store publishing"
g iam workload-identity-pools describe $POOL --location global >/dev/null 2>&1 ||
  g iam workload-identity-pools create $POOL --location global --display-name "GitHub social-media-saver"
g iam workload-identity-pools providers describe github --location global --workload-identity-pool $POOL >/dev/null 2>&1 ||
  g iam workload-identity-pools providers create-oidc github --location global --workload-identity-pool $POOL \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition "assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main'"
POOL_NAME=$(g iam workload-identity-pools describe $POOL --location global --format 'value(name)')
for i in 1 2 3 4 5 6; do # a new service account can take a moment to appear
  g iam service-accounts add-iam-policy-binding "$SA" --role roles/iam.workloadIdentityUser \
    --member "principalSet://iam.googleapis.com/$POOL_NAME/attribute.repository/$REPO" >/dev/null && break
  [ $i -lt 6 ] || exit 1
  sleep 10
done
cat <<OUT

Done. These are not secrets.
1. Chrome Web Store dashboard > Account: this service account email must be there:
   $SA
2. GitHub > $REPO > Settings > Secrets and variables > Actions > Variables:
   GCP_SERVICE_ACCOUNT             $SA
   GCP_WORKLOAD_IDENTITY_PROVIDER  $POOL_NAME/providers/github
   CWS_PUBLISHER_ID                (dashboard > Publisher > Settings)
OUT
