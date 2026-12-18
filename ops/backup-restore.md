# AEGIS backup and restore runbook

## Design

The daily GitHub Actions workflow `.github/workflows/immutable-backup.yml` is designed to export:

1. A PostgreSQL custom-format logical dump using `pg_dump`.
2. Every object from the private `manuscripts` bucket.
3. Every object from the public `published-papers` bucket.

The workflow packages these items and uploads the archive to a separate AWS S3 bucket using S3 Object Lock in **Compliance** mode. The default retention is 90 days. The destination bucket is separate from Supabase and must have Object Lock enabled at bucket creation; the workflow checks this and verifies the retention setting after upload.

Supabase Storage exposes an S3-compatible endpoint for exporting objects. Its own S3 compatibility endpoint does not provide S3 Object Lock/versioning semantics, so it is used only as the source. Immutability comes from the separate AWS bucket. See the [Supabase S3 compatibility documentation](https://supabase.com/docs/guides/storage/s3/compatibility).

## Required configuration

Create an S3 bucket with:
- Object Lock enabled at creation.
- Versioning enabled (required by S3 Object Lock).
- A lifecycle policy that does not shorten Compliance retention.
- Encryption enabled and restricted administrative access.
- A dedicated AWS IAM role trusted only by this repository's GitHub Actions OIDC identity, with permission to put objects and read their retention metadata.

Configure GitHub repository secrets:
- `SUPABASE_DB_URL`: direct database connection string for the production project.
- `SUPABASE_STORAGE_S3_ENDPOINT`: endpoint from Supabase Storage settings after enabling S3 access.
- `SUPABASE_STORAGE_S3_ACCESS_KEY_ID` and `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`: dedicated read-only S3 credentials for the Supabase storage source.
- `SUPABASE_STORAGE_S3_REGION`: actual project storage region used by the S3 connection.
- `AWS_BACKUP_ROLE_ARN`: OIDC role ARN for the destination bucket.
- `AWS_BACKUP_BUCKET`: separate immutable backup bucket name.
- `AWS_REGION`: AWS region for the backup bucket.

Optional repository variable:
- `BACKUP_RETENTION_DAYS`: defaults to 90; values below 90 are refused by the workflow.

Use read-only Supabase S3 credentials for the source. Keep the AWS backup role scoped to the required backup prefix. Do not reuse the Supabase service-role key as an S3 credential.

## Run and verify

1. Configure the secrets and verify the AWS role trust policy restricts the subject to this repository and the `main` branch/workflow.
2. Run the workflow manually from Actions before relying on its daily schedule.
3. Confirm the job reports the S3 key, Compliance mode and retention date.
4. Verify the archive's SHA-256 value and confirm the object is present in the separate bucket.
5. Run a restore drill into a separate staging Supabase project:
   - Download the archive from S3 using an authorised break-glass restore role.
   - Verify the archive checksum and the internal `SHA256SUMS` manifest.
   - Restore the database dump to an isolated project using `pg_restore`.
   - Upload the two storage directories to their matching staging buckets.
   - Confirm the storage object count, representative PDF checksums, article download links, user/role records and publication metadata.
   - Test a sign-in, author file retrieval and published PDF download.
   - Record the recovery time and any discrepancies.
6. Perform a restore drill at least quarterly and after material schema or storage changes.

## Important limitations

- The workflow will fail until the external Supabase and AWS secrets are configured; it does not create either account or bucket.
- The S3 Object Lock destination must be provisioned correctly before the first run. A normal S3 bucket without Object Lock is not an acceptable production backup target.
- The archive contains private manuscripts and must be treated as highly confidential. Limit access to the backup bucket and restore role.
- A successful upload is not a tested restore. Production readiness requires a successful restore drill with recorded evidence.
- GitHub repository history remains the source for website code; this backup focuses on database state and Supabase Storage files.
