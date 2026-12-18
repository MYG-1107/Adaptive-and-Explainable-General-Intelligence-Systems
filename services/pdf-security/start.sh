#!/bin/sh
set -eu

# Attempt an initial signature refresh; the health endpoint remains 503 until
# the ClamAV database is present and the scan command is usable.
freshclam --stdout || true

# Keep signatures current while the service is running. A freshclam failure does
# not make the scanner report "ready"; /healthz checks the database files.
freshclam --daemon --checks=6 || true

exec uvicorn app:app --host 0.0.0.0 --port 10000 --workers 1
