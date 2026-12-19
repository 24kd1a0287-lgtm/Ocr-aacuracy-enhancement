# Project memory

## Product intent & audience

- Legal Metrology Compliance Scanner (vite-react): users capture or upload product package photos; app OCRs the label and runs Indian Legal Metrology compliance checks (MRP, net quantity, mfg/expiry dates, manufacturer name/address, batch number).
- Audience: sellers/brands/regulatory staff verifying Indian product packaging compliance. Accuracy of OCR + honesty of confidence reporting are core user expectations.

## Brand personality & voice

- Trustworthy, precise, technical; emphasizes genuine measurement over cosmetic metrics (user explicitly rejected faking confidence scores).

## Visual design & UX direction

- Preserve existing UI and compliance-check flow. Upload path has a sibling "Scan with camera" button; camera view shows a fixed alignment guide frame, capture-and-scan action, and a front/back camera switch on multi-camera devices.
- Clear fallback messaging when camera permission is denied or unavailable — upload path remains usable.
- OCR result UI shows best confidence score, recognized text, per-pass scores, and cropped label region previews for verification.
- Progress bar reflects actual completed OCR attempts across all parallel engines (smooth updates throughout the scan).
- lucide-react icons; no additional UI/icon packages unless necessary (per `.bolt/prompt`).

## Decisions, constraints & rationale

- Previous app file was a placeholder with no real OCR; full pipeline rebuilt with Tesseract.js.
- Pipeline: detect up to two label regions (front/back) via ink/color density + full-image fallback → per-region enhancement (stepwise 2x upscale, median denoise, sharpen, contrast stretch, adaptive binarization) → skew estimation/deskew (>0.5°) → multi-pass OCR (4 enhanced variants × 2 PSM settings, up to 24 passes) → best pass selected by confidence-weighted word count.
- Performance: OCR runs across 4 parallel worker engines (jobs distributed among them), ~4x scan speedup with identical results/confidence scores. Each worker's jobs are chained sequentially to prevent settings overwrites when sharing a worker. First scan downloads OCR language data once; later scans use browser cache.
- Live camera capture added alongside file upload; camera capture feeds into the same enhancement/OCR pipeline. Requires secure (HTTPS) context for camera access.
- Indian formats: MRP with ₹/Rs./INR/"Rs. 99/-"; net qty g/kg/ml/L/units; dates DD/MM/YYYY, "Jun 2026", MM-YYYY mapped to nearest Mfg/Expiry/Best Before keyword; Indian state + PIN-code awareness for manufacturer address.
- False-match reduction: line merging with word confidences, discard punctuation-only lines, O→0 / I→1 correction in numeric contexts.
- Constraint: real OCR accuracy is photo-quality dependent; confidence score reflects this honestly.

## Open questions & assumptions

- Label-region detection baseline (66% match) may need tuning against real-world label styles (curved/glossy, low light); live camera shots may differ from uploaded photos in lighting/focus.
- Assumption: single-package photos dominate usage; multi-item frames unhandled.
- Whether users need export/reporting of compliance results — not yet requested.