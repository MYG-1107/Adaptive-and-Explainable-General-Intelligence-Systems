# AEGIS production launch checklist

This checklist records the publisher and infrastructure decisions that must be completed before the journal accepts real manuscripts. Code deployment by itself does not switch the service into production.

## Infrastructure and secrets

- [ ] Create or confirm the dedicated Supabase production project and its hosting region.
- [ ] Provision a separate staging Supabase project with test-only data.
- [ ] Run the versioned migration history in order. A new project applies the baseline migration plus all later migrations with the Supabase CLI. An existing project that previously ran `supabase/schema.sql` must reconcile migration history after checking schema drift; do not blindly re-run the baseline against an already-provisioned database.
- [ ] Configure GitHub repository secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`. The Pages workflow writes only those public client values into the build artifact. Never add `SUPABASE_SERVICE_ROLE_KEY`, Resend credentials or scanner tokens to the public repository or website.
- [ ] Deploy the `aegis-pdf-security` Render service from `render.yaml`. The service has a generated `PDF_SCANNER_TOKEN`; copy that secret into Supabase as `PDF_SECURITY_SERVICE_TOKEN`, and set `PDF_SECURITY_SERVICE_URL` to the deployed HTTPS origin.
- [ ] Configure Supabase Edge Function secrets: `ALLOWED_ORIGINS=https://aegis.siteracademynorge.no`, `APP_URL`, `PDF_SECURITY_SERVICE_URL`, `PDF_SECURITY_SERVICE_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM` and `NOTIFICATION_CRON_SECRET`.
- [ ] Deploy Edge Functions: `admin-create-reviewer`, `admin-manage`, `editorial-decision`, `scan-manuscript`, and `process-notification-queue`.
- [ ] Configure Supabase Auth SMTP, sender identity, password recovery redirects and email templates. Test delivery to controlled test accounts.
- [ ] Configure GitHub repository secrets `NOTIFICATION_CRON_SECRET`, `SUPABASE_ANON_KEY` and `SUPABASE_URL` for the scheduled notification worker.
- [ ] Confirm the Render plan and recurring cost before deploying the scanner service.

## Roles and end-to-end acceptance testing

Create separate test accounts for an author, two approved reviewers and an administrator. Do not use real manuscripts or personal data during staging tests.

- [ ] Author submission: test a valid anonymised PDF, malformed PDF, oversized PDF, PDF with active content, PDF with identifying metadata, and a scanner outage. A database manuscript row must exist only after a clean scan receipt.
- [ ] Reviewer access: verify a reviewer cannot see manuscript content before declaring no conflict; a conflict declaration must revoke access; an earlier/superseded reviewer must not retain private-file access.
- [ ] Two-reviewer requirement: verify that the server refuses zero, one, duplicate, unapproved or conflicted reviewer assignments.
- [ ] Review completion: verify that an editorial decision cannot be recorded until both active independent reviewers have submitted reports.
- [ ] Revisions: verify one current version only, immutable history for earlier versions, a point-by-point response and cleanup of an upload when the registration transaction fails.
- [ ] Notifications: trigger a decision, inspect the queue, simulate Resend failures, verify exponential retry, and verify dead-letter status after the maximum attempts.
- [ ] Publication: deploy a hidden/noindex article draft, verify exact manuscript ID, canonical URL and PDF path, publish the immutable PDF and DB record, then activate the page and sitemap through a second PR.
- [ ] Restore drill: restore a database dump and both file buckets into a separate staging project, compare checksums and open representative PDFs. Record the operator, time and result.

## Editorial governance and public policies

These require explicit publisher approval. Do not generate fictional appointments, registration details or policy decisions.

- [ ] Appoint and verify an appropriately qualified editorial team. The current public page lists the Editor-in-Chief only; wider appointments remain in progress. DOAJ says the board should consist of at least five qualified editors and that each article must receive at least two independent reviews (with an arts/humanities exception). The AEGIS research scope is not an arts/humanities journal, so the code enforces two reviewers.
- [ ] Confirm each editor's full name, academic role, institution, country, areas of expertise, editorial duties, conflicts process and permission to publish a profile.
- [ ] Confirm the publisher's exact registered legal entity and data-controller details; approve the lawful basis, processor list, transfer safeguards, retention schedule, data-rights request process and complaint route. Replace the pre-activation privacy notice before collecting personal data.
- [ ] Obtain and verify at least one ISSN with the International ISSN Portal, then add the confirmed number consistently to the site and metadata. Do not display a placeholder ISSN.
- [ ] Approve and publish an explicit author-charge/APC policy, including a clear statement of zero charges if that is the publisher's actual decision. The site must not imply charges are zero or confirmed while the decision is still under consideration.
- [ ] Decide whether SITER Academy will become a Crossref member or use an authorised sponsoring member, obtain the DOI prefix, and approve DOI fees/operating responsibilities. DOI registration is not active until a real deposit is accepted.
- [ ] Select and formally enrol in an independent long-term preservation service. An offline ZIP export is not equivalent to PKP Preservation Network, CLOCKSS, LOCKSS or Portico participation.
- [ ] Confirm symposium committee, reviewers, submission platform, event schedule and participation arrangements before advertising IS-AEGIS 2027 as an operational event.

## Release approval

Production acceptance requires all automated checks to pass, all staging acceptance tests above to pass, and the publisher to sign off the external legal, governance, ISSN, fee, DOI and preservation decisions. A green GitHub Actions run proves code checks passed; it does not prove external infrastructure or academic governance are live.
