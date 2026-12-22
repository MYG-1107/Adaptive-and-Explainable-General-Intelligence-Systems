# AEGIS security and secret management

This document defines how credentials, client configuration and privileged backend access must be handled in the AEGIS repository.

## 1. Public browser configuration is not a secret store

A value delivered to browser JavaScript is visible to every visitor, even when it was injected during a GitHub Actions build. Do not move a browser-required value into GitHub Actions Secrets and assume that the resulting JavaScript will hide it.

The following AEGIS values are public client identifiers by design:

- Firebase Web SDK `apiKey` in `assets/js/firebase/config.js`. Firebase uses this value to identify the project/app; it is not an Admin credential.
- reCAPTCHA Enterprise **site key** in `assets/js/firebase/config.js`. The matching private Google Cloud credential stays in Google Cloud/Firebase Console.
- Supabase `SUPABASE_URL` and `SUPABASE_ANON_KEY` when the Supabase browser client is enabled. The anon key is safe for browser use only when Row Level Security and the intended policies are active.

Keep these public identifiers scoped to their intended client services. Restrict the Firebase API key to the Firebase APIs required by this app. Do not add Gemini/Generative Language, Maps, or unrelated Google APIs to that public key. Use a different, separately restricted server key for any API that requires a confidential key.

The repository's secret scanner allowlists only the exact Firebase Web SDK key above. It does not allowlist arbitrary `AIza...` keys or broad API-key patterns.

## 2. Values that must remain server-side secrets

Never commit, copy into HTML/CSS/JavaScript, print in CI logs, or send these values through chat or pull-request comments:

- Firebase Admin SDK service-account JSON/private keys.
- `AEGIS_BOOTSTRAP_ADMIN_EMAIL` (the one-time bootstrap allowlist value).
- `AEGIS_RESEND_API_KEY` and any other Resend API key.
- `SUPABASE_SERVICE_ROLE_KEY`.
- Database passwords, signing keys, access tokens, webhook secrets, and credentials for any external API.

### Firebase Cloud Functions

Store the AEGIS Cloud Functions values in Firebase Secret Manager using the Firebase CLI's interactive prompts:

```bash
firebase functions:secrets:set AEGIS_BOOTSTRAP_ADMIN_EMAIL
firebase functions:secrets:set AEGIS_RESEND_API_KEY
firebase functions:secrets:set AEGIS_RESEND_FROM
```

The functions source reads these with `defineSecret()` and binds each secret only to the functions that need it. Do not replace this with hardcoded strings, `.env` files committed to Git, or values in browser configuration.

The current project must have the required billing plan and deployed Cloud Functions before these runtime secrets can be used. Setting a secret does not deploy a function.

### Supabase Edge Functions

Set `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, and any other provider credentials in the Supabase project's Edge Function secrets/environment settings. The Edge Functions may read them with `Deno.env.get()`; browser modules must not read or contain them.

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are public client configuration, not privileged credentials. The Supabase service-role key bypasses Row Level Security and must never be sent to a browser.

### GitHub Actions

Use repository or environment Actions Secrets only for credentials required by CI/deployment jobs. Use the automatically issued `GITHUB_TOKEN` with the minimum workflow permissions. Do not use Actions Secrets as a mechanism to conceal values that must be delivered to a browser.

The current secret-scanning workflow uses the temporary GitHub Actions token and does not require a manually created API-key secret.

## 3. App Check and data-access controls

- Firestore App Check enforcement is configured in Firebase Console and the browser SDK initializes the matching reCAPTCHA Enterprise provider.
- Every Firebase callable function must enforce App Check and independently validate Authentication, verified email, and the required role.
- Cloud Storage uploads must stay disabled until the Storage bucket exists and Cloud Storage App Check enforcement is enabled separately.
- Firestore Rules deny client writes to manuscript lifecycle, editorial decision, publication, and system records. Trusted Admin SDK functions perform those transitions.
- Supabase service-role operations belong only in server-side Edge Functions; enforce Row Level Security on tables and storage policies.

App Check reduces abuse; it does not replace Authentication, authorization, validation, quotas, or database rules.

## 4. Automated repository checks

The validation workflow runs Gitleaks on the commit range introduced by each pull request or push. This catches secrets introduced or changed in those commits, but it is not a retrospective scan of every historical commit. For a full repository-history check, install Gitleaks locally and run `gitleaks git --redact --exit-code 2 .` from a fresh clone. The workflow also audits the Firebase Functions dependency tree for high-severity npm advisories. Dependabot checks the Functions npm dependencies and GitHub Actions references weekly.

Do not add broad path allowlists or generic token-prefix exceptions to `.gitleaks.toml`. If a scanner reports a value, confirm whether it is genuinely public before changing the allowlist.

## 5. If a secret is exposed

1. Revoke or rotate it at the issuing provider immediately. Deleting it from the latest source file does not invalidate a leaked credential.
2. Inspect provider audit logs and usage for unexpected activity.
3. Remove the credential from repository history where appropriate, then rerun the secret scanner. History rewriting does not replace rotation.
4. Update the provider's secret store and redeploy only the affected server functions.
5. Record the incident and verify the least-privilege scope of the replacement credential.

Never paste the leaked value into an issue, pull request, CI log, or support chat.
