# AEGIS PDF Security Service

This service sanitises PDF document metadata, rejects active PDF actions and embedded attachments, and runs ClamAV malware scanning. Supabase manuscript registration must remain blocked unless the service returns a clean scan.

## Deploy

Deploy this directory as a Render Web Service using Docker. Set a high-entropy `PDF_SCANNER_TOKEN` secret. Do not enable public Swagger/OpenAPI documentation. Configure Supabase Edge Function secrets:

- `PDF_SECURITY_SERVICE_URL`: HTTPS base URL of this service.
- `PDF_SECURITY_SERVICE_TOKEN`: same secret as `PDF_SCANNER_TOKEN`.

The service is intentionally fail-closed. `/healthz` returns 503 until ClamAV and its signature database are available. Keep the service private to the extent your hosting arrangement permits; every scan request requires the shared token and HTTPS.

## What the scanner does

- Enforces the 15 MB PDF limit and checks the PDF header/EOF.
- Parses the document with pikepdf.
- Rejects active actions, JavaScript, launch actions, embedded files, rich media, XFA and submit/import actions.
- Removes the PDF Info dictionary and XMP metadata.
- Re-opens the sanitised output to verify metadata removal.
- Runs ClamAV over the sanitised file and fails closed if malware signatures are unavailable or scanning errors occur.

Metadata stripping does **not** prove that the manuscript's visible text, acknowledgements, self-citations, figures, tracked changes or document content are anonymous. Reviewers and editors still need a human blind-review check. A clean ClamAV result is not a guarantee against every malicious or malformed PDF.

## Local run

```bash
docker build -t aegis-pdf-security .
docker run --rm -p 10000:10000 -e PDF_SCANNER_TOKEN='replace-with-a-long-random-secret' aegis-pdf-security
curl http://localhost:10000/healthz
```

ClamAV signature updates are required continuously. Monitor `/healthz`, resource consumption, and scan failures.
