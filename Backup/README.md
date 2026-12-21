# AEGIS Editorial Application Backup

This folder contains a point-in-time backup of files associated with the Editorial Board application and acknowledgement-form upload work.

- Source repository: https://github.com/MYG-1107/Adaptive-and-Explainable-General-Intelligence-Systems
- Source branch: `main`
- Source commit: `db96322281a9699a4483baa7068e7f3207da3596`
- Snapshot date: 21 December 2026
- Snapshot layout: `repository/` mirrors the original repository paths.

## Included files

- `repository/README.md`
- `repository/apply-for-editorial-board/index.html`
- `repository/assets/css/style.css`
- `repository/assets/js/editorial-application.js`
- `repository/assets/js/firebase/config.js`
- `repository/firebase/README.md`
- `repository/firestore.rules`
- `repository/privacy/index.html`
- `repository/storage.rules`
- `repository/tests/browser-smoke.mjs`
- `repository/tests/site-audit.py`
- `repository/editorial board member acknowlegdement.docx`

These are backup copies only. The active website continues to use the original paths outside this folder. The publishing workflow explicitly excludes `Backup/` from the deployed site, and the site audit skips archived HTML.

The snapshots represent the merged AEGIS editorial application and acknowledgement-upload implementation. The upload flow still requires Firebase Blaze billing, a provisioned Storage bucket, Cloud Storage App Check enforcement, and deployment of the updated Firestore and Storage rules before activation.
