# Private Archival Documentary Pipeline

Family Archive includes an optional **Documentary Theater** card inside **Stories** that streams a private, invite-only `.mp4` film stored in your private GCS bucket (never public).

## Design Principles

- **Every photo real:** Use family scans and public-domain historical photos of towns, streets, ships, and workplaces — no AI-generated portraits of real ancestors.
- **Show the evidence:** Display real record images with translucent amber highlight boxes calling out the exact line being narrated.
- **Honest narration:** State what the record proves and clearly say when a date or link is unproven or conflicted.
- **Subtitles + music:** Burned-in captions + downloadable `.srt` sidecar + gently ducked ambient background music.

## Production Workflow

1. **Script Gate:** Draft a 10–12 minute script grounded strictly in `record-verified` and `family-confirmed` claims, noting open leads plainly.
2. **Voice Synthesis (Local & Free):** Render narration locally using **Kokoro ONNX** (e.g., `am_onyx` or your preferred voice) and pick from 2–3 short samples before rendering the full track.
3. **Visual Assembly (`1920×1080 @ 24fps`):**
   - Use **float-precision Ken Burns affine pan & zoom** (Pillow/FFmpeg) so slow pans stay silky smooth without pixel jitter.
   - Overlay captions naming each photo/source and amber highlight boxes over cited document lines.
   - Export H.264 `yuv420p` + AAC `128k` with `-movflags +faststart` for instant browser streaming.
4. **Private Upload:**
   ```bash
   gcloud storage cp family_documentary_1080p.mp4 \
     gs://$PROJECT_ID-media-originals/documentary/family_documentary_1080p.mp4 \
     --content-type="video/mp4"
   gcloud storage cp family_documentary.srt \
     gs://$PROJECT_ID-media-originals/documentary/family_documentary.srt \
     --content-type="text/plain; charset=utf-8"
   ```
5. **Streaming & Security:** `GET /api/v1/documentary` requires authenticated invite-only access and returns short-lived signed GCS URLs (`<=15 min`). Ensure your CSP includes `media-src 'self' https://storage.googleapis.com blob:` (already configured in `apps/api/src/app.ts`).
