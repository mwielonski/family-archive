import { useEffect, useState } from 'react';
import { Upload, CheckCircle2, Clock, AlertCircle } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { VerdictBadge } from '../components/Badges.js';

interface MySubmission {
  id: string;
  type: string;
  targetId: string | null;
  status: string;
  payloadJson: Record<string, unknown>;
  noteMd: string;
  decisionNote: string | null;
  createdAt: string;
  validation_summary: {
    verdict: string;
    findings: Array<{ claim_text: string; result: string; evidence_summary: string }>;
    recommended_action: string;
  } | null;
}

const STATUS_PLAIN: Record<string, string> = {
  'pending-validation': 'Waiting for fact-check',
  validated: 'Fact-checked, waiting for admin review',
  approved: 'Approved, publishing…',
  applied: 'Published',
  rejected: 'Not accepted',
  'needs-info': 'Admin has a question',
  withdrawn: 'Withdrawn',
};

export function ContributeView({
  initialTargetSlug,
  initialTargetName,
}: {
  initialTargetSlug?: string | null;
  initialTargetName?: string | null;
}) {
  const [subTab, setSubTab] = useState<'form' | 'mine'>('form');
  const [type, setType] = useState<'correction' | 'new-fact' | 'new-person' | 'story' | 'media' | 'comment'>(
    initialTargetSlug ? 'correction' : 'new-fact',
  );
  const [targetId, setTargetId] = useState(initialTargetSlug || '');
  const [peopleOptions, setPeopleOptions] = useState<Array<{ id: string; displayName: string; branch: string }>>([]);
  const [personSearch, setPersonSearch] = useState(initialTargetName || '');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [field, setField] = useState('');
  const [proposedValue, setProposedValue] = useState('');
  const [sourceDesc, setSourceDesc] = useState('');
  const [noteMd, setNoteMd] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<Array<{ id: string; previewUrl: string; name: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [myList, setMyList] = useState<MySubmission[]>([]);

  const loadMine = () => {
    apiFetch<{ items: MySubmission[] }>('/api/v1/submissions/mine')
      .then((r) => setMyList(r.items))
      .catch(() => setMyList([]));
  };

  useEffect(() => {
    apiFetch<{ items: Array<{ id: string; displayName: string; branch: string }> }>('/api/v1/people')
      .then((res) => setPeopleOptions(res.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (subTab === 'mine') loadMine();
  }, [subTab]);

  async function handleFileUpload(file: File) {
    setUploading(true);
    setErrorMsg(null);
    try {
      const buf = await file.arrayBuffer();
      const hashBuf = await crypto.subtle.digest('SHA-256', buf);
      const sha256 = Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      const init = await apiFetch<{ id: string; upload_url: string }>('/api/v1/submissions/media/initiate', {
        method: 'POST',
        body: JSON.stringify({
          sha256,
          mime_type: file.type || 'application/octet-stream',
          byte_size: file.size,
          caption_md: file.name,
          kind: file.type === 'application/pdf' ? 'pdf' : 'photo',
        }),
      });

      const putRes = await fetch(init.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: buf,
      });
      if (!putRes.ok) throw new Error('Failed to upload file bytes.');

      const done = await apiFetch<{ id: string; preview_url: string }>(`/api/v1/submissions/media/${init.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({}),
      });

      setUploadedMedia((prev) => [...prev, { id: done.id, previewUrl: done.preview_url, name: file.name }]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const payload_json: Record<string, unknown> =
        type === 'new-person'
          ? { display_name: proposedValue, relation_description: sourceDesc, bio_note: noteMd }
          : type === 'story'
            ? { title: field, body_md: proposedValue, related_person_ids: targetId ? [targetId] : [] }
            : type === 'comment'
              ? { target_type: 'person', target_id: targetId, text: proposedValue }
              : {
                  subject_type: 'person',
                  subject_id: targetId || undefined,
                  field,
                  proposed_value: proposedValue,
                  source_description: sourceDesc,
                  reason: sourceDesc,
                };

      await apiFetch('/api/v1/submissions', {
        method: 'POST',
        body: JSON.stringify({
          type,
          target_type: targetId ? 'person' : null,
          target_id: targetId || null,
          payload_json,
          note_md: noteMd,
          media_ids: uploadedMedia.map((m) => m.id),
        }),
      });

      setSuccessMsg('Thank you! Your contribution has been queued for fact-checking by Research Agent and admin review.');
      setProposedValue('');
      setSourceDesc('');
      setNoteMd('');
      setUploadedMedia([]);
      setSubTab('mine');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-editorial text-2xl font-bold">Contribute to the Archive</h1>
          <p className="text-sm text-[var(--dim)]">
            {initialTargetName
              ? `Suggesting an update for ${initialTargetName}`
              : 'Share facts, corrections, stories, photos, or documents.'}
          </p>
        </div>

        <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
          <button
            type="button"
            onClick={() => setSubTab('form')}
            className={`rounded-full px-3.5 py-1 text-xs font-medium cursor-pointer ${
              subTab === 'form' ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)]'
            }`}
          >
            New Contribution
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mine')}
            className={`rounded-full px-3.5 py-1 text-xs font-medium cursor-pointer ${
              subTab === 'mine' ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)]'
            }`}
          >
            My Submissions
          </button>
        </div>
      </div>

      {subTab === 'form' ? (
        <form onSubmit={handleSubmit} className="card-surface p-6 space-y-5">
          <div className="panel-recessed p-3.5 text-xs text-[var(--dim)]">
            Everything you add is checked against records by Research Agent and reviewed by an admin before it appears in the official archive.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 block">
              <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">
                Contribution Type
              </span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as typeof type)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              >
                <option value="correction">Suggest a correction</option>
                <option value="new-fact">Add a new fact</option>
                <option value="new-person">Add a new relative</option>
                <option value="story">Share a family story</option>
                <option value="media">Upload a photo or document</option>
                <option value="comment">Leave a note for the admin</option>
              </select>
            </label>

            <div className="space-y-1.5 relative">
              <label className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] block">
                Related Relative (optional)
              </label>
              <input
                type="text"
                value={personSearch}
                onFocus={() => setPickerOpen(true)}
                onBlur={() => setTimeout(() => setPickerOpen(false), 180)}
                onChange={(e) => {
                  setPersonSearch(e.target.value);
                  setPickerOpen(true);
                  if (!e.target.value.trim()) setTargetId('');
                }}
                placeholder="Start typing a relative's name…"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              />
              {targetId && (
                <div className="text-[11px] text-[var(--tier-verified)] font-medium">
                  Linked to profile: {personSearch || targetId}
                </div>
              )}
              {pickerOpen && (
                <div className="absolute left-0 right-0 top-[68px] z-20 max-h-52 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl divide-y divide-[var(--border)]">
                  {peopleOptions
                    .filter((p) => {
                      const q = personSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        p.displayName.toLowerCase().includes(q) ||
                        p.branch.toLowerCase().includes(q)
                      );
                    })
                    .slice(0, 12)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setTargetId(p.id);
                          setPersonSearch(p.displayName);
                          setPickerOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[var(--surface-alt)] cursor-pointer"
                      >
                        <span className="font-medium text-[var(--text)]">{p.displayName}</span>
                        <span className="text-[11px] text-[var(--dim)] truncate max-w-[140px]">
                          {p.branch}
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>

          {(type === 'correction' || type === 'new-fact' || type === 'story') && (
            <label className="space-y-1.5 block">
              <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">
                {type === 'story' ? 'Story Title' : 'What are you updating? (e.g., birthplace, marriage date, occupation)'}
              </span>
              <input
                type="text"
                value={field}
                onChange={(e) => setField(e.target.value)}
                placeholder={type === 'story' ? 'e.g. Moving to Ohio in 1974' : 'e.g. Birthplace, marriage date, occupation'}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              />
            </label>
          )}

          <label className="space-y-1.5 block">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">
              {type === 'new-person' ? 'Full Name' : type === 'story' ? 'Story Text' : 'Proposed Detail / Correction'}
            </span>
            <textarea
              required
              rows={3}
              value={proposedValue}
              onChange={(e) => setProposedValue(e.target.value)}
              placeholder="Write the detail as clearly as you remember or see it on the document…"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
            />
          </label>

          <label className="space-y-1.5 block">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">
              How do we know? (Source / Memory)
            </span>
            <input
              type="text"
              value={sourceDesc}
              onChange={(e) => setSourceDesc(e.target.value)}
              placeholder="e.g. Dad's Navy discharge papers, or family Bible"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            />
          </label>

          <label className="space-y-1.5 block">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">
              Additional Note for the admin (optional)
            </span>
            <textarea
              rows={2}
              value={noteMd}
              onChange={(e) => setNoteMd(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
            />
          </label>

          {/* Attachment Upload */}
          <div className="space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] block">
              Attach Photos or Documents (optional)
            </span>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] p-4 text-sm text-[var(--dim)] hover:border-[var(--accent)] transition-colors">
              <div className="inline-flex items-center gap-2 font-medium text-[var(--text)]">
                <Upload className="h-4 w-4 text-[var(--accent)]" />
                <span>{uploading ? 'Uploading & verifying SHA-256…' : 'Choose a photo, scan, or PDF'}</span>
              </div>
              <span className="text-[11px] text-[var(--dim)]">
                JPG, PNG, WebP, GIF, or PDF · up to 20 MB
              </span>
              <input
                type="file"
                className="hidden"
                accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file);
                }}
              />
            </label>

            {uploadedMedia.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                {uploadedMedia.map((m) => (
                  <div key={m.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] p-2 space-y-1">
                    <img src={m.previewUrl} alt={m.name} className="h-24 w-full rounded object-cover" />
                    <div className="text-[11px] text-[var(--dim)] truncate">{m.name}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-3 text-xs text-[var(--accent)]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || uploading}
            className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Submitting…' : 'Submit for Review'}
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          {successMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--status-success)] bg-[var(--status-success)]/10 px-4 py-3 text-sm">
              <CheckCircle2 className="h-4 w-4 text-[var(--status-success)] shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {myList.length === 0 ? (
            <div className="card-surface p-10 text-center text-sm text-[var(--dim)]">
              You haven’t submitted any contributions yet.
            </div>
          ) : (
            myList.map((s) => (
              <article key={s.id} className="card-surface p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                      {s.type} {s.targetId ? `· ${s.targetId}` : ''}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-alt)] px-3 py-1 text-xs font-medium">
                    <Clock className="h-3 w-3 text-[var(--accent)]" />
                    {STATUS_PLAIN[s.status] || s.status}
                  </span>
                </div>

                <pre className="rounded-lg bg-[var(--bg)] p-3 text-xs overflow-x-auto border border-[var(--border)]">
                  {JSON.stringify(s.payloadJson, null, 2)}
                </pre>

                {s.validation_summary && (
                  <div className="panel-recessed p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                        What the record search found
                      </span>
                      <VerdictBadge verdict={s.validation_summary.verdict} />
                    </div>
                    {s.validation_summary.findings.map((f, i) => (
                      <p key={i} className="font-editorial text-sm">
                        <strong>{f.claim_text}:</strong> {f.evidence_summary}
                      </p>
                    ))}
                  </div>
                )}

                {s.decisionNote && (
                  <div className="text-xs text-[var(--text)] border-t border-dashed border-[var(--border)] pt-2">
                    <strong>Note from admin:</strong> {s.decisionNote}
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      )}
    </div>
  );
}
