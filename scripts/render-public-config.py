#!/usr/bin/env python3
"""Render the public Supabase browser configuration into a deployment artifact.

Only the project's public anon/publishable key is accepted. Service-role keys are rejected.
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

target = Path(sys.argv[1] if len(sys.argv) > 1 else "_site/assets/js/config.js")
url = os.environ.get("SUPABASE_URL", "").strip()
key = os.environ.get("SUPABASE_ANON_KEY", "").strip()

if not url and not key:
    print("WARNING: Supabase deployment secrets are not configured; publishing the inactive placeholder client.")
    raise SystemExit(0)
if not url or not key:
    raise SystemExit("Both SUPABASE_URL and SUPABASE_ANON_KEY deployment secrets must be set together.")
if not re.fullmatch(r"https://[A-Za-z0-9-]+\.supabase\.co", url):
    raise SystemExit("SUPABASE_URL must be a valid HTTPS Supabase project URL.")
if "service_role" in key.lower() or "YOUR_" in key or len(key) < 30:
    raise SystemExit("SUPABASE_ANON_KEY must be the public anon/publishable key, never a service-role secret.")

target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(
    'import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";\n\n'
    '// Generated during GitHub Pages deployment from repository secrets.\n'
    'export const SUPABASE_URL = ' + repr(url) + ';\n'
    'export const SUPABASE_ANON_KEY = ' + repr(key) + ';\n'
    'export const isSupabaseConfigured = true;\n'
    'export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { '
    'autoRefreshToken: true, persistSession: true, detectSessionInUrl: true, flowType: "pkce" } });\n',
    encoding="utf-8"
)
print("Generated browser Supabase configuration. No service-role secret was written.")
