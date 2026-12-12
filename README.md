# StudyNest — Multi-Cloud Study Planner (GCP + AWS + Entra ID)

**StudyNest** is a small, complete multi-cloud web application built for **CSE415**. Signed-in students manage courses, study tasks, and attach PDF/image study materials. Every uploaded file goes straight to a private **AWS S3** bucket, triggers an event-driven **AWS Lambda** function that verifies the real file type via magic bytes and computes its SHA-256 digest (quarantining invalid or spoofed files), and calls back into the **Google Cloud Run** API via an HMAC-signed request to update **Firestore**.

- **Live URL (when deployed):** `https://studynest-cse415-web.web.app` *(currently torn down via `terraform destroy` to maintain $0 cost; re-deployable in ~3 minutes via GitHub Actions `CD — Deploy Multi-Cloud`)*
- **CI/CD Verification Runs:**
  - PR checks + Gitleaks + GCP & AWS `terraform plan` comments: [Pull Request #1](https://github.com/Nightwolf37/cse415-cloud-project/pull/1)
  - Full 4-stage multi-cloud OIDC deployment: [GitHub Actions Run `48532389657`](https://github.com/Nightwolf37/cse415-cloud-project/actions/runs/48532389657)

---

## 1. Architecture Diagram

```mermaid
flowchart LR
    U["Browser (React + Vite SPA)"] -->|"1. Sign-in (MSAL PKCE)"| E[("Microsoft Entra ID")]
    U -->|"2. Static assets"| FH["GCP Firebase Hosting"]
    FH -->|"/api/** rewrite (Bearer JWT)"| CR["GCP Cloud Run API (europe-west3)"]
    CR -->|"Validate JWT via JWKS"| E
    CR <-->|"Courses, Tasks, Materials"| FS[("GCP Firestore (eur3)")]
    CR -->|"Inject HMAC secret"| GSM["GCP Secret Manager"]
    CR -->|"3. Google ID Token -> STS AssumeRoleWithWebIdentity (no AWS keys)"| IAM["AWS IAM Role (eu-north-1)"]
    IAM -->|"Short-lived S3 presign"| S3[("AWS S3 Private Bucket")]
    U -->|"4. Direct PUT via presigned URL"| S3
    S3 -->|"5. s3:ObjectCreated event"| L["AWS Lambda Verifier (eu-north-1)"]
    L -->|"Read HMAC key"| ASM["AWS Secrets Manager"]
    L -->|"6. HMAC-SHA256 signed callback POST"| CR
    U -.->|"gtag custom events"| GA["Google Analytics 4"]
    GH["GitHub Actions (OIDC)"] -->|"PR plan / main deploy"| AWS["AWS (eu-north-1)"]
    GH -->|"PR plan / main deploy"| GCP["GCP (europe-west3)"]
```

---

## 2. Cloud Placement & Rationale

| Component | Service | Cloud / Provider | Why this provider |
|---|---|---|---|
| **Web Interface** | React + Vite SPA on **Firebase Hosting** (`studynest-cse415-web`) | Google Cloud | Free tier CDN hosting with built-in `/api/**` rewrite to Cloud Run, eliminating CORS complexity. |
| **Backend API** | Node 20 + TypeScript (Fastify) on **Cloud Run** (`europe-west3`, min 0) | Google Cloud | Serverless container that scales to zero with a generous always-free tier and native Firestore/Secret Manager integration. |
| **Database** | **Cloud Firestore** (Native mode, `eur3`) | Google Cloud | Serverless NoSQL database with daily always-free quotas (50k reads, 20k writes, 1 GiB storage) colocated with the API in Europe. |
| **Private Object Storage** | **Amazon S3** (`eu-north-1`, Block Public Access, SSE-S3) | AWS | Keeps files completely private (direct URLs return HTTP 403); accessed only via short-lived presigned URLs. |
| **Event-Driven Function** | **AWS Lambda** (`nodejs20.x`, triggered by `s3:ObjectCreated:*` on `uploads/`) | AWS | Runs automatically on every upload (not HTTP) to verify magic bytes, compute SHA-256, quarantine spoofed files to `quarantine/`, and notify GCP. |
| **Secrets Management** | **GCP Secret Manager** + **AWS Secrets Manager** | Both | Each cloud reads the shared HMAC callback key from its own vault; zero secrets exist in git, CI, or plaintext env vars. |
| **Cross-Cloud Auth (GCP → AWS)** | **Google OIDC → AWS STS `AssumeRoleWithWebIdentity`** | Both | Cloud Run mints a Google ID token from the GCP metadata server and exchanges it with AWS STS for 15-minute credentials—zero long-lived AWS keys exist anywhere. |
| **Cross-Cloud Auth (AWS → GCP)** | **HMAC-SHA256 + Timestamp Replay Protection** | Both | Lambda signs callbacks with the shared secret from AWS Secrets Manager; Cloud Run validates in constant time against GCP Secret Manager. |
| **User Authentication** | **Microsoft Entra ID** (MSAL.js PKCE + `jose` JWKS validation) | Microsoft Entra (Free) | Satisfies mandatory Entra sign-in without requiring an Azure subscription; API checks signature, issuer, audience, expiry, and `access_as_user` scope. |
| **Analytics** | **Google Analytics 4** (`G-CC2MH0FH1R`) | Google | Tracks page views plus custom events: `login`, `create_course`, `create_task`, `complete_task`, and `upload_material`. |
| **Infrastructure as Code** | **Terraform** (`infra/gcp` + `infra/aws`) with remote state (GCS + S3 native lockfile) | Both | Reproducible multi-cloud infrastructure with one-way dependency (`infra/aws` reads `infra/gcp` remote state). |
| **CI/CD** | **GitHub Actions** with **OIDC / Workload Identity Federation** | Both | PRs run tests, Gitleaks secret scan, and `terraform plan` on both clouds; merges to `main` apply Terraform and deploy containers, Lambda, and SPA without stored cloud keys. |

---

## 3. Repository Structure

```text
.
├── apps/
│   ├── api/                 # Fastify TypeScript API for Cloud Run (+ Dockerfile & Vitest tests)
│   ├── verifier-lambda/     # S3-triggered AWS Lambda verifier (+ esbuild & Vitest tests)
│   └── web/                 # React + Vite SPA with MSAL.js & GA4
├── infra/
│   ├── bootstrap-gcp/       # One-time local bootstrap: GCS state bucket, WIF pool/provider, CI SAs
│   ├── bootstrap-aws/       # One-time local bootstrap: S3 state bucket, GitHub OIDC provider, CI roles
│   ├── gcp/                 # Cloud Run, Firestore, Artifact Registry, Secret Manager, Firebase Hosting
│   └── aws/                 # Private S3, Lambda, CloudWatch Logs, Secrets Manager, GCP-trusted IAM role
├── .github/workflows/
│   ├── ci.yml               # Pull requests: app tests, Gitleaks, terraform plan (GCP & AWS)
│   └── deploy.yml           # Push to main: terraform apply (GCP -> AWS), API image, Lambda, Hosting
├── firebase.json            # Firebase Hosting site + /api/** rewrite to Cloud Run
├── .firebaserc              # Default Firebase project (studynest-cse415)
└── docs/                    # Cost screenshots and supporting artifacts
```

---

## 4. Resources Created Manually (Justified)

All application cloud resources are created and destroyed by Terraform. Only the following prerequisite items were created manually:

1. **Billing Budget Alerts ($5 on AWS, $5 on GCP):** Created in the AWS Billing Console and GCP Billing Console before provisioning any infrastructure, because GCP billing budget APIs require Billing Account Admin permissions outside the project-scoped Terraform CI service account and must be active before the first `apply`.
2. **GCP Project (`studynest-cse415`):** Created in the GCP Console with billing linked, since Terraform operates inside this project.
3. **Microsoft Entra ID App Registrations (API + SPA):** Registered in the existing free Entra tenant (`708fd725-93c6-4bc6-ad90-362a82d926fa`) without an Azure subscription; avoids adding a third Terraform provider (`azuread`) solely for two static app IDs.
4. **Google Analytics 4 Property & Web Stream (`G-CC2MH0FH1R`):** GA4 Admin API has no official HashiCorp Terraform provider resource for web data streams.
5. **One-Time Bootstrap Stacks (`infra/bootstrap-gcp`, `infra/bootstrap-aws`):** Defined in Terraform and executed once locally to break the chicken-and-egg problem of creating the remote state buckets and GitHub OIDC trust before GitHub Actions can run Terraform.

> **Known Trade-off:** The Terraform remote state files store the generated callback HMAC secret so `infra/aws` can sync it into AWS Secrets Manager. Both state buckets are strictly private (`public_access_prevention = enforced` / S3 Block Public Access), encrypted at rest, versioned, and never committed to git.

---

## 5. How to Deploy

### Prerequisites
- Node.js 20+, Terraform ≥ 1.10, AWS CLI (`aws configure`), Google Cloud CLI (`gcloud auth application-default login`), Docker.

### Step 1 — Run One-Time Bootstrap (Local)
```bash
# 1. Bootstrap GCP (creates GCS state bucket + GitHub WIF provider + CI service accounts)
cd infra/bootstrap-gcp
terraform init
terraform apply
terraform output workload_identity_provider   # Copy this value for GitHub repo variable GCP_WIF_PROVIDER

# 2. Bootstrap AWS (creates S3 state bucket + GitHub OIDC provider + CI IAM roles)
cd ../bootstrap-aws
terraform init
terraform apply
```

### Step 2 — Configure GitHub Repository Settings (No Secrets Required!)
1. In **Settings → Secrets and variables → Actions → Variables**, add:
   - `GCP_WIF_PROVIDER`: `<output from bootstrap-gcp>` (format: `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions-pool/providers/github-oidc`)
   - *(Optional overrides — defaults for this project are already set in workflows: `GCP_PLAN_SA`, `GCP_DEPLOY_SA`, `AWS_PLAN_ROLE_ARN`, `AWS_DEPLOY_ROLE_ARN`, `ENTRA_TENANT_ID`, `ENTRA_SPA_CLIENT_ID`, `ENTRA_API_CLIENT_ID`, `GA4_MEASUREMENT_ID`)*
2. In **Settings → Environments**, create an environment named **`production`**.
3. In **Microsoft Entra ID → App registrations → SPA App → Authentication**, ensure both SPA redirect URIs are added:
   - `http://localhost:5173`
   - `https://studynest-cse415-web.web.app`

### Step 3 — Deploy via CI/CD
- Open a **Pull Request** to `main`: `.github/workflows/ci.yml` runs unit tests, typechecks, builds, Gitleaks secret scanning, and posts `terraform plan` output for both GCP and AWS.
- **Merge to `main`** (or trigger `CD — Deploy Multi-Cloud` manually): `.github/workflows/deploy.yml` applies `infra/gcp`, applies `infra/aws` (with freshly bundled Lambda), builds/pushes the Cloud Run container image, and deploys the React SPA to Firebase Hosting.

### Step 4 — Tear Down When Idle / After Demo
Always destroy AWS first (reverse dependency order), then GCP:
```powershell
# If authenticated via `aws login`, export short-lived session creds for Terraform first:
(aws configure export-credentials --format powershell) | Out-String | Invoke-Expression
cd infra/aws; terraform init; terraform destroy
cd ../gcp; terraform init; terraform destroy
```

> **OIDC Security Note:** Both AWS (`bootstrap-aws`) and GCP (`bootstrap-gcp`) restrict GitHub Actions OIDC tokens using GitHub's immutable owner/repository identifiers (`repo:Nightwolf37@79461296/cse415-cloud-project@1479770582`) and branch conditions (`refs/heads/main` for deploy roles), with zero long-lived cloud secrets stored in GitHub.

---

## 6. Cost Estimate & Actual Cost

Target: **~$0–$1/month** (well under the $30 project limit). No NAT gateways, VMs, or managed Kubernetes clusters are used; every compute component scales to zero.

| Service | Region | Tier / Usage | Estimated Monthly Cost |
|---|---|---|---|
| GCP Firebase Hosting | Global CDN | Spark / Blaze free tier (10 GB storage, 360 MB/day) | $0.00 |
| GCP Cloud Run (`min=0`) | `europe-west3` | Always-free quota (180k vCPU-s, 360k GiB-s, 2M reqs) | $0.00 |
| GCP Firestore | `eur3` | Always-free quota (1 GiB, 50k reads/day, 20k writes/day) | $0.00 |
| GCP Artifact Registry | `europe-west3` | First 0.5 GB free (cleanup keeps last 3 images) | $0.00 |
| GCP Secret Manager | Global | First 6 active secret versions free | $0.00 |
| AWS S3 (`materials` + `tfstate`) | `eu-north-1` | < 100 MB, 7-day quarantine expiry | ~$0.01 |
| AWS Lambda + CloudWatch Logs | `eu-north-1` | Always-free 1M requests/mo; 7-day log retention | $0.00 |
| AWS Secrets Manager | `eu-north-1` | 1 secret (30-day free trial, then $0.40/mo) | $0.00–$0.40 |
| Microsoft Entra ID, GA4, GitHub Actions | — | Free tier / public repo | $0.00 |
| **Total** | | | **< $0.50 / month** |

### Actual Cost Screenshots
Both accounts remained at **$0.00 actual spend** using free tiers and trial credits, and all billable resources were destroyed via `terraform destroy` after verification.

**AWS Cost & Usage (`eu-north-1` — $0.00 current month, $140.00 credits remaining):**

![AWS Actual Cost](docs/cost-aws.png)

**Google Cloud Free Trial (`studynest-cse415` — ₺0 of ₺14,951 credits used):**

![GCP Actual Cost](docs/cost-gcp.png)

---

## 7. Team Contribution

- **Furkan Şenol** (Solo project): Designed and implemented the full multi-cloud architecture, backend API, AWS Lambda verifier, React SPA, Entra ID authentication, GA4 instrumentation, Terraform stacks (`bootstrap-gcp`, `bootstrap-aws`, `gcp`, `aws`), GitHub Actions OIDC CI/CD pipelines, and documentation.
