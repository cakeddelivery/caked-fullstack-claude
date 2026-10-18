# CI/CD GitHub Actions

Workflow ini mengikuti urutan yang disetujui Owner:

1. Perbaikan dikerjakan dan diverifikasi di local.
2. Perubahan dipush ke `migration/vps-source-20261016-195308`.
3. GitHub Actions menjalankan CI lalu deploy staging otomatis.
4. Setelah staging direview, buat Pull Request ke `main`.
5. Setelah approval akun `cakeddelivery` dan merge ke `main`, production hanya bisa dijalankan manual melalui GitHub Environment approval.

## Required GitHub configuration

Repository variable/secret yang diperlukan:

- `STAGING_SSH_PRIVATE_KEY`
- `STAGING_KNOWN_HOSTS`
- `STAGING_HOST`
- `STAGING_USER`
- `STAGING_GHCR_USERNAME`
- `STAGING_GHCR_PULL_TOKEN`
- `STAGING_HEALTH_URL`
- `PRODUCTION_SSH_PRIVATE_KEY`
- `PRODUCTION_KNOWN_HOSTS`
- `PRODUCTION_HOST`
- `PRODUCTION_USER`
- `PRODUCTION_GHCR_USERNAME`
- `PRODUCTION_GHCR_PULL_TOKEN`
- `PRODUCTION_HEALTH_URL`

Runtime secrets such as `POSTGRES_PASSWORD`, `TOKEN_SECRET`, R2 credentials, backup passphrase, email credentials, and provider tokens remain on their respective servers. They are not copied into GitHub Actions.

## Required server adapters

The workflows deliberately call two root-owned server adapters so the deployment procedure remains explicit and reviewable:

- `/usr/local/bin/cak-ed-staging-deploy <commit-sha> <image>`
- `/usr/local/bin/cak-ed-production-deploy <commit-sha> <image>`

The staging adapter must preserve the documented `/home/ubuntu/cak-ed-staging` backup, file allowlist, `staging.env`, messaging/job protections, and `cak-ed-staging.service` restart boundary.

The production adapter must:

1. verify the requested image digest/tag;
2. create and validate a pre-deploy backup;
3. run the Compose `migrate` service;
4. start the Compose stack with `APP_IMAGE` set to the requested immutable image;
5. verify `/health/live` and `/health/ready`;
6. retain the previous image reference for manual rollback.

The adapters are intentionally not created or executed by these workflow changes. They require server-side review and installation before enabling deployment.

## Branch protection

Configure `main` so direct pushes are disabled, CI is required, and the production environment requires approval from `cakeddelivery`. The staging branch is `migration/vps-source-20261016-195308`.

## Verification log

- 2026-10-18: `ci.yml`/`production.yml` merged to `main` (PR #24). This line is a deliberate no-op push to confirm the push → CI → `workflow_run` → staging-deploy trigger chain fires end-to-end on this branch now that the "CI" workflow is registered on the default branch.
