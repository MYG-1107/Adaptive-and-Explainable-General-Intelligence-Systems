#!/bin/sh
set -eu
# The service must fail health checks until a real ClamAV database is available.
freshclam --stdout || true
exec uvicorn app:app --host 0.0.0.0 --port 10000 --workers 1
