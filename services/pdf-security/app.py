from __future__ import annotations

import io
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Annotated

import pikepdf
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import Response

MAX_BYTES = 15 * 1024 * 1024
TOKEN = os.environ.get("PDF_SCANNER_TOKEN", "")
DANGEROUS_KEYS = {
    "/OpenAction", "/AA", "/JavaScript", "/JS", "/Launch",
    "/EmbeddedFiles", "/RichMedia", "/XFA", "/SubmitForm", "/ImportData"
}

app = FastAPI(title="AEGIS PDF Security Service", docs_url=None, redoc_url=None)


def scan_with_clamav(path: Path) -> str:
    """Return ClamAV's version only after a clean scan; fail closed on scanner errors."""
    version = subprocess.run(
        ["clamscan", "--version"], capture_output=True, text=True, timeout=10, check=True
    ).stdout.strip()
    result = subprocess.run(
        ["clamscan", "--no-summary", str(path)],
        capture_output=True, text=True, timeout=90
    )
    if result.returncode == 1:
        raise HTTPException(status_code=422, detail="The PDF was flagged by malware scanning.")
    if result.returncode != 0:
        raise HTTPException(status_code=503, detail="Malware scanner is unavailable; the upload was not accepted.")
    return version


def reject_active_content(pdf: pikepdf.Pdf) -> None:
    """Reject active actions and embedded attachments rather than silently retaining them."""
    root = pdf.Root
    for key in DANGEROUS_KEYS:
        if key in root:
            raise HTTPException(status_code=422, detail=f"PDF contains active or embedded content ({key}).")
    try:
        for obj in pdf.objects:
            if isinstance(obj, pikepdf.Dictionary):
                for key in DANGEROUS_KEYS:
                    if key in obj:
                        raise HTTPException(status_code=422, detail=f"PDF contains an active action ({key}).")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail="PDF structure could not be inspected safely.") from exc


def sanitize_pdf(source: bytes) -> bytes:
    if len(source) == 0 or len(source) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="PDF must be between 1 byte and 15 MB.")
    if not source.startswith(b"%PDF-") or b"%%EOF" not in source[-2048:]:
        raise HTTPException(status_code=422, detail="The uploaded file is not a complete PDF.")
    try:
        with pikepdf.open(io.BytesIO(source)) as pdf:
            reject_active_content(pdf)
            # Remove document information and XMP metadata that can identify an author.
            pdf.docinfo.clear()
            if "/Metadata" in pdf.Root:
                del pdf.Root["/Metadata"]
            output = tempfile.SpooledTemporaryFile(max_size=MAX_BYTES)
            pdf.save(output, compress_streams=True, recompress_flate=True)
            output.seek(0)
            cleaned = output.read()
            output.close()
        with pikepdf.open(io.BytesIO(cleaned)) as verification:
            if "/Metadata" in verification.Root or len(verification.docinfo) != 0:
                raise HTTPException(status_code=422, detail="PDF metadata sanitisation could not be verified.")
        return cleaned
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail="PDF parsing or metadata sanitisation failed.") from exc


@app.get("/healthz")
def healthz():
    try:
        version = subprocess.run(
            ["clamscan", "--version"], capture_output=True, text=True, timeout=10, check=True
        ).stdout.strip()
        db_path = Path("/var/lib/clamav")
        signatures = list(db_path.glob("*.cvd")) + list(db_path.glob("*.cld"))
        if not signatures:
            raise RuntimeError("ClamAV signature database is missing.")
        return {"status": "ready", "clamav": version, "signature_files": len(signatures), "pikepdf": pikepdf.__version__}
    except Exception:
        raise HTTPException(status_code=503, detail="PDF security service is not ready.")


@app.post("/scan")
async def scan_pdf(
    file: Annotated[UploadFile, File(...)],
    x_scanner_token: Annotated[str | None, Header()] = None,
):
    if not TOKEN or x_scanner_token != TOKEN:
        raise HTTPException(status_code=401, detail="Scanner authentication failed.")
    if file.content_type != "application/pdf" or not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Only PDF manuscripts are accepted.")
    raw = await file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="PDF exceeds the 15 MB limit.")
    cleaned = sanitize_pdf(raw)
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as temp:
        temp.write(cleaned)
        temp_path = Path(temp.name)
    try:
        clamav_version = scan_with_clamav(temp_path)
    finally:
        temp_path.unlink(missing_ok=True)
    return Response(
        content=cleaned,
        media_type="application/pdf",
        headers={
            "X-PDF-Scan-Status": "clean",
            "X-PDF-Metadata-Sanitized": "true",
            "X-PDF-Scanner-Version": clamav_version,
            "Cache-Control": "no-store",
            "Content-Disposition": 'attachment; filename="sanitised-manuscript.pdf"',
        },
    )
