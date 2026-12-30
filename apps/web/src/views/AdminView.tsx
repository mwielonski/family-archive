import { useEffect, useState } from 'react';
import { Check, X, MessageSquare, Download, RefreshCw, UserPlus, Shield, BarChart3, History, ChevronDown, ChevronRight } from 'lucide-react';
import releasesJson from '../data/releases.json';
import { apiFetch } from '../lib/api.js';
import { VerdictBadge } from '../components/Badges.js';

interface QueueItem {
  id: string;
  type: string;
  targetType: string | null;
  targetId: string | null;
  status: string;
  payloadJson: Record<string, unknown>;
  noteMd: string;
  createdAt: string;
  submitter: { displayName: string; email: string } | null;
  validation_reports: Array<{
    id: string;
    verdict: string;
    recommendedAction: string;
    recommendationNoteMd: string;
    findings: Array<{ claim_text: string; result: string; evidence_summary: string }>;
  }>;
}

interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  betaFeatures?: boolean;
  createdAt?: string | null;
  lastSeenAt?: string | null;
}

interface AdminInviteRow {
  id: string;
  email: string;
  role: string;
  status: string;
  effectiveStatus?: 'pending' | 'consumed' | 'expired' | 'revoked';
  expiresAt: string;
  createdAt?: string;
  acceptedAt?: string | null;
  invitedByName?: string | null;
  acceptedByName?: string | null;
}

interface AdminUsageMetrics {
  total_users: number;
  active_users_count: number;
  disabled_users_count: number;
  active_users_7d: number;
  active_users_30d: number;
  admins_count: number;
  contributors_count: number;
  viewers_count: number;
  beta_testers_count: number;
  invites_total: number;
  invites_pending: number;
  invites_accepted: number;
  invites_expired: number;
  invites_revoked: number;
  submissions_total: number;
  submissions_pending: number;
  question_interest_total: number;
  audit_events_30d: number;
}

interface AdminActivityRow {
  id: number;
  at: string;
  actorType: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatShortDate(value?: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatRelativeTime(value?: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60_000) return 'Just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return formatShortDate(value);
}

function formatActionLabel(action: string): string {
  return action.replace(/[._]/g, ' ');
}

interface AdminUsageResponse {
  range: '7d' | '30d' | '90d' | 'all';
  include_admin: boolean;
  since: string | null;
  summary: {
    active_users: number;
    page_views: number;
    person_views: number;
    document_views: number;
    story_views: number;
    searches: number;
    ask_ai: number;
    persona_chats: number;
    submissions_count: number;
    interest_count: number;
    total_events: number;
  };
  daily_activity: Array<{ date: string; active_users: number; total_events: number }>;
  sections: Array<{ section: string; count: number }>;
  top_people: Array<{ id: string; name: string; count: number }>;
  top_documents: Array<{ id: string; title: string; count: number }>;
  top_persona_chats: Array<{ id: string; name: string; count: number }>;
  by_user: Array<{
    id: string;
    displayName: string;
    email: string;
    role: string;
    lastSeenAt: string | null;
    page_views: number;
    person_views: number;
    document_views: number;
    story_views: number;
    searches: number;
    ask_ai: number;
    persona_chats: number;
    total_events: number;
  }>;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface ReleaseEntry {
  version: string;
  date: string;
  title: string;
  category: string;
  highlights: string[];
}

const APP_RELEASES = releasesJson as ReleaseEntry[];

interface AdminReleasesResponse {
  summary: {
    total_submissions: number;
    pending_submissions: number;
    approved_submissions: number;
    rejected_submissions: number;
    last_sync_at: string | null;
    last_sync_load_id: string | null;
    last_sync_status: string | null;
    audit_events_30d: number;
  };
  drive_syncs: Array<{
    load_id: string;
    status: 'processed' | 'failed';
    sha256: string;
    at: string;
    summary: string;
  }>;
  recent_changes: Array<{
    id: string;
    at: string;
    category: 'user_edit' | 'drive_sync' | 'admin' | 'ingest';
    summary: string;
    actor: string;
    status: string;
  }>;
}

export function AdminView({ onSettingsChanged }: { onSettingsChanged?: () => void } = {}) {
  const [tab, setTab] = useState<'queue' | 'users' | 'usage' | 'releases' | 'visibility' | 'integrity'>('queue');
  const [agentRunning, setAgentRunning] = useState(false);
  const [releasesData, setReleasesData] = useState<AdminReleasesResponse | null>(null);
  const [changeFilter, setChangeFilter] = useState<'all' | 'user_edit' | 'drive_sync' | 'admin'>('all');
  const [expandedVersions, setExpandedVersions] = useState<Record<string, boolean>>(() => ({
    [APP_RELEASES[0]?.version || 'v30']: true,
  }));
  const [usageRange, setUsageRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [usageIncludeAdmin, setUsageIncludeAdmin] = useState(false);
  const [usageData, setUsageData] = useState<AdminUsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [chatMode, setChatMode] = useState<'disabled' | 'admin_only' | 'family'>('admin_only');
  const [savingChatMode, setSavingChatMode] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [usersData, setUsersData] = useState<{
    users: AdminUserRow[];
    invites: AdminInviteRow[];
    metrics?: AdminUsageMetrics;
    recent_activity?: AdminActivityRow[];
  }>({ users: [], invites: [] });
  const [integrity, setIntegrity] = useState<{ counts: Record<string, number>; ai_mode: string } | null>(null);
  const [visData, setVisData] = useState<{
    claims: Array<{
      id: string;
      claim_key: string | null;
      subject_type: string;
      subject_id: string;
      field: string;
      tier: string;
      visibility: string;
      version: number;
      source_id: string;
      source_title: string;
      source_visibility: string;
      has_family_citation: boolean;
    }>;
    reconciliation_flags: Array<{
      id: string;
      flagKey: string;
      entityType: string;
      entityId: string;
      code: string;
      severity: string;
      status: string;
    }>;
  }>({ claims: [], reconciliation_flags: [] });
  const [previewState, setPreviewState] = useState<{
    claimId: string;
    version: number;
    previewHash: string;
    requiresFamilyCitation: boolean;
    preview: Record<string, unknown>;
    reason: string;
    familyCitation: string;
  } | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'contributor' | 'viewer'>('contributor');
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadQueue = () => apiFetch<{ items: QueueItem[] }>('/api/v1/admin/review-queue').then((r) => setQueue(r.items));
  const loadUsers = () => apiFetch<typeof usersData>('/api/v1/admin/users').then(setUsersData);
  const loadReleases = () => apiFetch<AdminReleasesResponse>('/api/v1/admin/releases').then(setReleasesData);
  const loadUsage = (r = usageRange, inc = usageIncludeAdmin) => {
    setUsageLoading(true);
    return apiFetch<AdminUsageResponse>(
      `/api/v1/admin/usage?range=${encodeURIComponent(r)}&includeAdmin=${inc ? '1' : '0'}`,
    )
      .then(setUsageData)
      .finally(() => setUsageLoading(false));
  };

  function exportUsageCsv() {
    if (!usageData) return;
    const lines: string[] = [
      ['Section', 'Name', 'Email', 'Role', 'Last Active', 'Page Views', 'Profiles', 'Documents', 'Stories', 'Searches', 'Ask AI', 'Persona Chats', 'Total Events'].join(','),
    ];
    for (const u of usageData.by_user) {
      lines.push(
        [
          'user',
          u.displayName,
          u.email,
          u.role,
          u.lastSeenAt || 'Never',
          u.page_views,
          u.person_views,
          u.document_views,
          u.story_views,
          u.searches,
          u.ask_ai,
          u.persona_chats,
          u.total_events,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `family-archive-usage-${usageData.range}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const loadIntegrity = () => {
    void apiFetch<typeof integrity>('/api/v1/admin/integrity').then(setIntegrity);
    void apiFetch<{ ancestor_chat_mode: 'disabled' | 'admin_only' | 'family' }>('/api/v1/admin/settings')
      .then((s) => setChatMode(s.ancestor_chat_mode))
      .catch(() => {});
  };
  const loadVisibility = () => apiFetch<typeof visData>('/api/v1/admin/claims/visibility-review').then(setVisData);

  async function toggleBetaFeatures(userId: string, currentBeta: boolean) {
    const next = !currentBeta;
    await apiFetch(`/api/v1/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ beta_features: next }),
    });
    setToast(`Beta features ${next ? 'enabled' : 'disabled'} for user.`);
    await loadUsers();
    onSettingsChanged?.();
  }

  async function updateChatMode(nextMode: 'disabled' | 'admin_only' | 'family') {
    setSavingChatMode(true);
    try {
      const res = await apiFetch<{ ancestor_chat_mode: 'disabled' | 'admin_only' | 'family' }>('/api/v1/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ ancestor_chat_mode: nextMode }),
      });
      setChatMode(res.ancestor_chat_mode);
      setToast(
        nextMode === 'family'
          ? 'Ancestor Persona Chat enabled for all invited family members.'
          : nextMode === 'admin_only'
            ? 'Ancestor Persona Chat set to Admin-only prototype mode.'
            : 'Ancestor Persona Chat disabled.',
      );
      onSettingsChanged?.();
    } finally {
      setSavingChatMode(false);
    }
  }

  useEffect(() => {
    if (tab === 'queue') void loadQueue();
    if (tab === 'users') void loadUsers();
    if (tab === 'usage') void loadUsage(usageRange, usageIncludeAdmin);
    if (tab === 'releases') void loadReleases();
    if (tab === 'visibility') void loadVisibility();
    if (tab === 'integrity') void loadIntegrity();
  }, [tab, usageRange, usageIncludeAdmin]);

  async function openFamilyPreview(claimId: string) {
    const res = await apiFetch<{
      claim_id: string;
      version: number;
      preview_hash: string;
      requires_family_citation: boolean;
      preview: Record<string, unknown>;
    }>(`/api/v1/admin/claims/${claimId}/visibility-preview?audience=family`);
    setPreviewState({
      claimId: res.claim_id,
      version: res.version,
      previewHash: res.preview_hash,
      requiresFamilyCitation: res.requires_family_citation,
      preview: res.preview,
      reason: '',
      familyCitation: '',
    });
  }

  async function confirmLoosenToFamily() {
    if (!previewState || !previewState.reason.trim()) return;
    await apiFetch(`/api/v1/admin/claims/${previewState.claimId}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({
        visibility: 'family',
        expectedVersion: previewState.version,
        reason: previewState.reason.trim(),
        confirmPreviewHash: previewState.previewHash,
        ...(previewState.familyCitation.trim()
          ? { familyCitation: previewState.familyCitation.trim() }
          : {}),
      }),
    });
    setPreviewState(null);
    setToast('Claim visibility updated to family and search index refreshed.');
    void loadVisibility();
  }

  async function tightenToInternal(claimId: string, version: number) {
    const reason = window.prompt('Reason for tightening this claim back to internal:') || '';
    if (!reason.trim()) return;
    await apiFetch(`/api/v1/admin/claims/${claimId}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({
        visibility: 'internal',
        expectedVersion: version,
        reason: reason.trim(),
      }),
    });
    setToast('Claim tightened to internal and removed from family search.');
    void loadVisibility();
  }

  async function decide(id: string, action: 'approve' | 'reject' | 'request-info') {
    const note = noteById[id] || (action === 'approve' ? 'Approved and published.' : 'Please see note.');
    await apiFetch(`/api/v1/admin/submissions/${id}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
    setToast(`Submission ${action}d.`);
    void loadQueue();
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch<{ enrollment_url: string }>('/api/v1/admin/invites', {
      method: 'POST',
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });
    setLastInviteUrl(res.enrollment_url);
    setInviteEmail('');
    void loadUsers();
  }

  async function toggleRole(userId: string, currentRole: string) {
    const nextRole = currentRole === 'viewer' ? 'contributor' : 'viewer';
    await apiFetch(`/api/v1/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: nextRole }),
    });
    setToast(`User role updated to ${nextRole}.`);
    await loadUsers();
  }

  async function toggleDisable(userId: string, currentStatus: string) {
    await apiFetch(`/api/v1/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: currentStatus === 'disabled' ? 'active' : 'disabled' }),
    });
    void loadUsers();
  }

  async function triggerReindex() {
    const res = await apiFetch<{ indexed: number }>('/api/v1/admin/reindex-vectors', { method: 'POST', body: JSON.stringify({}) });
    setToast(`Re-indexed ${res.indexed} archive documents into pgvector.`);
    void loadIntegrity();
  }

  async function triggerExport() {
    const res = await apiFetch<{ signedUrl: string }>('/api/v1/admin/export');
    window.open(res.signedUrl, '_blank');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Shield className="h-5 w-5 text-[var(--accent)]" />
          <div>
            <h1 className="font-editorial text-2xl font-bold">Admin Review &amp; Archive Operations</h1>
            <p className="text-xs text-[var(--dim)]">Nothing goes live without an admin’s explicit approval (R6).</p>
          </div>
        </div>

        <div className="inline-flex flex-nowrap overflow-x-auto max-w-full rounded-full border border-[var(--border)] bg-[var(--surface)] p-1 pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {([
            ['queue', `Review Queue (${queue.length})`],
            ['users', 'Users & Invites'],
            ['usage', 'Usage Metrics'],
            ['releases', 'Releases & Changes'],
            ['visibility', 'Visibility & Unions'],
            ['integrity', 'Integrity & Export'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                tab === id ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-2.5 text-xs flex justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {tab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--dim)]">
              Validate pending submissions with the built-in Research Agent (never publishes without your approval).
            </p>
            <button
              type="button"
              disabled={agentRunning || queue.filter((q) => q.status === 'pending-validation').length === 0}
              onClick={async () => {
                setAgentRunning(true);
                try {
                  const res = await apiFetch<{ processed: number }>('/api/v1/admin/research-agent/run', {
                    method: 'POST',
                  });
                  setToast(`Research Agent validated ${res.processed} pending submission(s).`);
                  await loadQueue();
                } catch (err) {
                  setToast(`Research Agent failed: ${err instanceof Error ? err.message : String(err)}`);
                } finally {
                  setAgentRunning(false);
                }
              }}
              className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              {agentRunning ? 'Running Research Agent…' : 'Run Research Agent on Pending'}
            </button>
          </div>
          {queue.length === 0 ? (
            <div className="card-surface p-10 text-center text-sm text-[var(--dim)]">
              The review queue is clear.
            </div>
          ) : (
            queue.map((item) => {
              const latestReport = item.validation_reports[item.validation_reports.length - 1];
              return (
                <article key={item.id} className="card-surface p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
                        {item.type} {item.targetId ? `→ ${item.targetId}` : ''}
                      </span>
                      <div className="text-xs text-[var(--dim)]">
                        Submitted by {item.submitter?.displayName || 'Unknown'} ({item.submitter?.email}) · Status: {item.status}
                      </div>
                    </div>
                    {latestReport && <VerdictBadge verdict={latestReport.verdict} />}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                        Proposed Change
                      </div>
                      <pre className="text-xs overflow-x-auto">{JSON.stringify(item.payloadJson, null, 2)}</pre>
                      {item.noteMd && <p className="text-xs text-[var(--dim)]">Note: {item.noteMd}</p>}
                    </div>

                    <div className="panel-recessed p-3.5 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                        Research Agent Validation Report (Advisory)
                      </div>
                      {latestReport ? (
                        <>
                          <p className="text-xs font-medium">
                            Recommendation: <strong>{latestReport.recommendedAction}</strong>
                          </p>
                          <p className="font-editorial text-sm">{latestReport.recommendationNoteMd}</p>
                          {latestReport.findings.map((f, i) => (
                            <div key={i} className="text-xs border-t border-[var(--border)] pt-1.5">
                              <strong>{f.claim_text}</strong> ({f.result}): {f.evidence_summary}
                            </div>
                          ))}
                        </>
                      ) : (
                        <p className="text-xs text-[var(--dim)]">Waiting for Research Agent to poll and attach a validation report.</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={noteById[item.id] || ''}
                      onChange={(e) => setNoteById((p) => ({ ...p, [item.id]: e.target.value }))}
                      placeholder="Decision note for the submitter…"
                      className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => void decide(item.id, 'approve')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve &amp; Publish
                    </button>
                    <button
                      type="button"
                      onClick={() => void decide(item.id, 'request-info')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5" /> Ask Info
                    </button>
                    <button
                      type="button"
                      onClick={() => void decide(item.id, 'reject')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--dim)] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" /> Reject
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-editorial text-lg font-bold">Users &amp; Invitations</h2>
              <p className="text-xs text-[var(--dim)]">
                Manage invited family members, roles, beta access, and invitation history.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadUsers()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>

          <form onSubmit={createInvite} className="card-surface p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UserPlus className="h-4 w-4 text-[var(--accent)]" /> Invite a Family Member
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="family.member@example.com"
                className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'contributor' | 'viewer')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              >
                <option value="contributor">Contributor (default)</option>
                <option value="viewer">Viewer (read-only)</option>
              </select>
              <button
                type="submit"
                className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                Send Invite
              </button>
            </div>
            {lastInviteUrl && (
              <div className="panel-recessed p-3 text-xs break-all">
                <strong>Enrollment link (7-day expiry):</strong> {lastInviteUrl}
              </div>
            )}
          </form>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                Registered Users ({usersData.users.length})
              </h3>
            </div>
            <div className="card-surface divide-y divide-[var(--border)]">
              {usersData.users.map((u) => (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div>
                    <div className="font-medium flex flex-wrap items-center gap-2">
                      <span>{u.displayName}</span>
                      {u.betaFeatures && (
                        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                          Beta
                        </span>
                      )}
                      {u.status === 'disabled' && (
                        <span className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                          Disabled
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--dim)]">
                      {u.email} · {u.role} · Joined {formatShortDate(u.createdAt)} · Last active{' '}
                      <span title={formatDateTime(u.lastSeenAt)}>{formatRelativeTime(u.lastSeenAt)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void toggleBetaFeatures(u.id, Boolean(u.betaFeatures))}
                      className={`rounded-lg border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        u.betaFeatures
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85'
                          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)] hover:border-[var(--accent)]'
                      }`}
                    >
                      {u.betaFeatures ? 'Beta Features: ON' : 'Beta Features: Off'}
                    </button>
                    {u.role !== 'admin' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void toggleRole(u.id, u.role)}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                        >
                          {u.role === 'viewer' ? 'Promote to Contributor' : 'Set Read-Only (Viewer)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleDisable(u.id, u.status)}
                          className="rounded-lg border border-[var(--border)] px-3 py-1 text-xs cursor-pointer"
                        >
                          {u.status === 'disabled' ? 'Re-enable' : 'Disable'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                Invite History ({usersData.invites.length})
              </h3>
            </div>
            <div className="card-surface overflow-x-auto">
              {usersData.invites.length === 0 ? (
                <div className="p-6 text-center text-sm text-[var(--dim)]">
                  No invitations have been sent yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border)] bg-[var(--surface-alt)] text-[11px] uppercase tracking-wider text-[var(--dim)]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Email</th>
                      <th className="px-4 py-2.5 font-semibold">Role</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Invited</th>
                      <th className="px-4 py-2.5 font-semibold">Accepted / Expires</th>
                      <th className="px-4 py-2.5 font-semibold">Invited By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {usersData.invites.map((inv) => {
                      const status = inv.effectiveStatus || inv.status;
                      const statusLabel =
                        status === 'consumed'
                          ? 'Accepted'
                          : status === 'pending'
                            ? 'Pending'
                            : status === 'expired'
                              ? 'Expired'
                              : 'Revoked';
                      const statusClass =
                        status === 'consumed'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/30'
                          : status === 'pending'
                            ? 'bg-[var(--surface-alt)] text-[var(--text)] border border-[var(--border)]'
                            : 'bg-[var(--bg)] text-[var(--dim)] border border-[var(--border)]';

                      return (
                        <tr key={inv.id} className="hover:bg-[var(--surface-alt)]/50 transition-colors">
                          <td className="px-4 py-3 font-medium text-[var(--text)]">{inv.email}</td>
                          <td className="px-4 py-3 capitalize text-[var(--dim)]">{inv.role}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${statusClass}`}
                            >
                              {statusLabel}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-[var(--dim)] whitespace-nowrap">
                            {formatDateTime(inv.createdAt)}
                          </td>
                          <td className="px-4 py-3 text-[var(--dim)] whitespace-nowrap">
                            {status === 'consumed'
                              ? `${formatDateTime(inv.acceptedAt)}${inv.acceptedByName ? ` · ${inv.acceptedByName}` : ''}`
                              : status === 'pending'
                                ? `Expires ${formatDateTime(inv.expiresAt)}`
                                : `Expired ${formatDateTime(inv.expiresAt)}`}
                          </td>
                          <td className="px-4 py-3 text-[var(--dim)]">
                            {inv.invitedByName || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {usersData.recent_activity && usersData.recent_activity.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                Recent Archive Activity
              </h3>
              <div className="card-surface divide-y divide-[var(--border)]">
                {usersData.recent_activity.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--text)] capitalize">
                        {formatActionLabel(ev.action)}
                      </span>
                      <span className="text-[var(--dim)]">
                        {ev.entityType}
                        {ev.entityId ? ` / ${ev.entityId.length > 24 ? `${ev.entityId.slice(0, 24)}…` : ev.entityId}` : ''}
                      </span>
                      <span className="text-[var(--dim)]">· {ev.actorName}</span>
                    </div>
                    <span className="text-[var(--dim)] whitespace-nowrap" title={formatDateTime(ev.at)}>
                      {formatRelativeTime(ev.at)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {tab === 'usage' && (
        <div className="space-y-6">
          {/* Controls Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[var(--accent)]" />
              <div>
                <h2 className="font-editorial text-lg font-bold">Usage Metrics</h2>
                <p className="text-xs text-[var(--dim)]">
                  Lightweight engagement telemetry stored privately in Postgres — no search or chat text is ever saved.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
                {([
                  ['7d', '7d'],
                  ['30d', '30d'],
                  ['90d', '90d'],
                  ['all', 'All time'],
                ] as const).map(([r, label]) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setUsageRange(r)}
                    className={`rounded-full px-3 py-1 font-medium cursor-pointer ${
                      usageRange === r ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--dim)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={usageIncludeAdmin}
                  onChange={(e) => setUsageIncludeAdmin(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Include Admin
              </label>

              <button
                type="button"
                onClick={() => void loadUsage(usageRange, usageIncludeAdmin)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>

              <button
                type="button"
                disabled={!usageData || usageData.by_user.length === 0}
                onClick={exportUsageCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Export CSV
              </button>
            </div>
          </div>

          {usageLoading && !usageData ? (
            <div className="card-surface p-10 text-center text-sm text-[var(--dim)]">Loading usage metrics…</div>
          ) : usageData ? (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="card-surface p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Active Members
                  </div>
                  <div className="mt-1 font-editorial text-2xl font-bold">{usageData.summary.active_users}</div>
                  <div className="mt-1 text-[11px] text-[var(--dim)]">
                    {usageIncludeAdmin ? 'Including Admin' : 'Family only'}
                  </div>
                </div>
                <div className="card-surface p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Page Views
                  </div>
                  <div className="mt-1 font-editorial text-2xl font-bold">{usageData.summary.page_views}</div>
                  <div className="mt-1 text-[11px] text-[var(--dim)]">
                    {usageData.summary.total_events} total events
                  </div>
                </div>
                <div className="card-surface p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Profile Views
                  </div>
                  <div className="mt-1 font-editorial text-2xl font-bold">{usageData.summary.person_views}</div>
                  <div className="mt-1 text-[11px] text-[var(--dim)]">
                    {usageData.summary.story_views} story reads
                  </div>
                </div>
                <div className="card-surface p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    AI &amp; Chat
                  </div>
                  <div className="mt-1 font-editorial text-2xl font-bold">
                    {usageData.summary.ask_ai + usageData.summary.persona_chats}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--dim)]">
                    {usageData.summary.ask_ai} Ask AI · {usageData.summary.persona_chats} Persona
                  </div>
                </div>
                <div className="card-surface p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Archive Opens
                  </div>
                  <div className="mt-1 font-editorial text-2xl font-bold">{usageData.summary.document_views}</div>
                  <div className="mt-1 text-[11px] text-[var(--dim)]">
                    {usageData.summary.interest_count} interest marks
                  </div>
                </div>
                <div className="card-surface p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Searches
                  </div>
                  <div className="mt-1 font-editorial text-2xl font-bold">{usageData.summary.searches}</div>
                  <div className="mt-1 text-[11px] text-[var(--dim)]">
                    {usageData.summary.submissions_count} submissions
                  </div>
                </div>
              </div>

              {/* Daily Activity Bar Chart + Top Sections */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="card-surface p-5 lg:col-span-2 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                      Daily Activity ({usageData.range === 'all' ? 'All time' : usageData.range})
                    </h3>
                    <span className="text-[11px] text-[var(--dim)]">
                      {usageData.summary.total_events} events
                    </span>
                  </div>
                  {usageData.daily_activity.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--dim)]">No activity recorded in this window yet.</div>
                  ) : (() => {
                    const maxEvents = Math.max(1, ...usageData.daily_activity.map((d) => d.total_events));
                    return (
                      <div className="space-y-2">
                        <div className="flex h-36 items-end gap-1 border-b border-[var(--border)] pb-1">
                          {usageData.daily_activity.map((d) => {
                            const heightPct = d.total_events > 0 ? Math.max(8, Math.round((d.total_events / maxEvents) * 100)) : 2;
                            return (
                              <div
                                key={d.date}
                                title={`${d.date}: ${d.total_events} events · ${d.active_users} active member${d.active_users === 1 ? '' : 's'}`}
                                className="flex-1 flex flex-col justify-end h-full group"
                              >
                                <div
                                  style={{ height: `${heightPct}%` }}
                                  className={`w-full rounded-t-xs transition-opacity ${
                                    d.total_events > 0 ? 'bg-[var(--accent)] opacity-85 group-hover:opacity-100' : 'bg-[var(--border)] opacity-50'
                                  }`}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <div className="flex justify-between text-[10px] font-mono text-[var(--dim)]">
                          <span>{usageData.daily_activity[0]?.date}</span>
                          <span>{usageData.daily_activity[usageData.daily_activity.length - 1]?.date}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="card-surface p-5 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                    Top Sections
                  </h3>
                  {usageData.sections.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[var(--dim)]">No section views yet.</div>
                  ) : (() => {
                    const maxSec = Math.max(1, usageData.sections[0]?.count || 1);
                    return (
                      <div className="space-y-2.5">
                        {usageData.sections.slice(0, 8).map((s) => (
                          <div key={s.section} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="capitalize font-medium text-[var(--text)]">{s.section}</span>
                              <span className="font-mono text-[var(--dim)]">{s.count}</span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-[var(--surface-alt)] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[var(--accent)]"
                                style={{ width: `${Math.max(4, Math.round((s.count / maxSec) * 100))}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Top Content Row */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="card-surface p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                    Most Viewed People
                  </h3>
                  {usageData.top_people.length === 0 ? (
                    <p className="text-xs text-[var(--dim)] py-3">No profile views recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {usageData.top_people.map((p) => (
                        <div key={p.id} className="flex items-center justify-between py-1.5 text-xs">
                          <span className="truncate font-medium text-[var(--text)] pr-2">{p.name}</span>
                          <span className="font-mono text-[var(--dim)] shrink-0">{p.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="card-surface p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                    Most Opened Documents
                  </h3>
                  {usageData.top_documents.length === 0 ? (
                    <p className="text-xs text-[var(--dim)] py-3">No document opens recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {usageData.top_documents.map((d) => (
                        <div key={d.id} className="flex items-center justify-between py-1.5 text-xs">
                          <span className="truncate font-medium text-[var(--text)] pr-2">{d.title}</span>
                          <span className="font-mono text-[var(--dim)] shrink-0">{d.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="card-surface p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                    Most Chatted Ancestors
                  </h3>
                  {usageData.top_persona_chats.length === 0 ? (
                    <p className="text-xs text-[var(--dim)] py-3">No ancestor chats recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {usageData.top_persona_chats.map((c) => (
                        <div key={c.id} className="flex items-center justify-between py-1.5 text-xs">
                          <span className="truncate font-medium text-[var(--text)] pr-2">{c.name}</span>
                          <span className="font-mono text-[var(--dim)] shrink-0">{c.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Per-User Engagement Table */}
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                  Engagement by Family Member ({usageData.by_user.length})
                </h3>
                <div className="card-surface overflow-x-auto">
                  {usageData.by_user.length === 0 ? (
                    <div className="p-6 text-center text-sm text-[var(--dim)]">
                      No matching family members yet.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--border)] bg-[var(--surface-alt)] text-[11px] uppercase tracking-wider text-[var(--dim)]">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Member</th>
                          <th className="px-3 py-2.5 font-semibold">Role</th>
                          <th className="px-3 py-2.5 font-semibold">Last Active</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Pages</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Profiles</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Docs</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Ask AI</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Persona</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Searches</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {usageData.by_user.map((u) => (
                          <tr key={u.id} className="hover:bg-[var(--surface-alt)]/50 transition-colors">
                            <td className="px-4 py-3">
                              <div className="font-medium text-[var(--text)]">{u.displayName}</div>
                              <div className="text-[11px] text-[var(--dim)]">{u.email}</div>
                            </td>
                            <td className="px-3 py-3 capitalize text-[var(--dim)]">{u.role}</td>
                            <td className="px-3 py-3 text-[var(--dim)] whitespace-nowrap" title={formatDateTime(u.lastSeenAt)}>
                              {formatRelativeTime(u.lastSeenAt)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono">{u.page_views}</td>
                            <td className="px-3 py-3 text-right font-mono">{u.person_views}</td>
                            <td className="px-3 py-3 text-right font-mono">{u.document_views}</td>
                            <td className="px-3 py-3 text-right font-mono">{u.ask_ai}</td>
                            <td className="px-3 py-3 text-right font-mono">{u.persona_chats}</td>
                            <td className="px-3 py-3 text-right font-mono">{u.searches}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold text-[var(--text)]">{u.total_events}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            </>
          ) : null}
        </div>
      )}

      {tab === 'releases' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-[var(--accent)]" />
              <div>
                <h2 className="font-editorial text-lg font-bold">Releases &amp; Recent Changes</h2>
                <p className="text-xs text-[var(--dim)]">
                  App version history alongside live Research Agent Drive syncs, user suggested edits, and archive activity.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadReleases()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="card-surface p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                Latest Version
              </div>
              <div className="mt-1 font-editorial text-2xl font-bold text-[var(--accent)]">
                {APP_RELEASES[0]?.version || '—'}
              </div>
              <div className="mt-1 text-[11px] text-[var(--dim)]">
                {APP_RELEASES[0]?.date} · {APP_RELEASES.length} releases tracked
              </div>
            </div>
            <div className="card-surface p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                Last Research Agent Drive Sync
              </div>
              <div className="mt-1 font-editorial text-lg font-bold truncate">
                {releasesData?.summary.last_sync_status
                  ? releasesData.summary.last_sync_status === 'processed'
                    ? 'Success'
                    : 'Lint Rejected'
                  : 'Waiting'}
              </div>
              <div className="mt-1 text-[11px] text-[var(--dim)] truncate">
                {releasesData?.summary.last_sync_load_id || 'No Drive sync recorded yet'}
              </div>
            </div>
            <div className="card-surface p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                Pending User Edits
              </div>
              <div className="mt-1 font-editorial text-2xl font-bold">
                {releasesData?.summary.pending_submissions ?? '—'}
              </div>
              <div className="mt-1 text-[11px] text-[var(--dim)]">
                {releasesData?.summary.total_submissions ?? 0} total submissions
              </div>
            </div>
            <div className="card-surface p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                Approved User Edits
              </div>
              <div className="mt-1 font-editorial text-2xl font-bold">
                {releasesData?.summary.approved_submissions ?? '—'}
              </div>
              <div className="mt-1 text-[11px] text-[var(--dim)]">
                {releasesData?.summary.audit_events_30d ?? 0} archive events / 30d
              </div>
            </div>
          </div>

          {/* Expandable App Release Timeline */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
              Application Version History
            </h3>
            <div className="card-surface divide-y divide-[var(--border)]">
              {APP_RELEASES.map((rel, idx) => {
                const isOpen = Boolean(expandedVersions[rel.version]);
                return (
                  <div key={rel.version}>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedVersions((prev) => ({ ...prev, [rel.version]: !prev[rel.version] }))
                      }
                      className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-[var(--surface-alt)]/50 transition-colors cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 text-[var(--dim)] shrink-0" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[var(--dim)] shrink-0" />
                        )}
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-mono font-semibold ${
                            idx === 0
                              ? 'bg-[var(--accent)] text-white'
                              : 'bg-[var(--surface-alt)] text-[var(--text)] border border-[var(--border)]'
                          }`}
                        >
                          {rel.version}
                        </span>
                        <span className="font-medium text-sm text-[var(--text)]">{rel.title}</span>
                        <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] uppercase tracking-wider text-[var(--dim)]">
                          {rel.category}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-[var(--dim)]">{rel.date}</span>
                    </button>
                    {isOpen && (
                      <ul className="px-11 pb-3.5 space-y-1 text-xs text-[var(--dim)] list-disc">
                        {rel.highlights.map((h, i) => (
                          <li key={i} className="leading-relaxed">
                            {h}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Filterable Recent Changes & Suggested Edits Table */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                Recent Changes &amp; Suggested Edits
              </h3>
              <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
                {([
                  ['all', 'All'],
                  ['user_edit', 'User Edits'],
                  ['drive_sync', 'Drive Syncs'],
                  ['admin', 'Admin'],
                ] as const).map(([f, label]) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setChangeFilter(f)}
                    className={`rounded-full px-3 py-1 font-medium cursor-pointer ${
                      changeFilter === f
                        ? 'bg-[var(--accent)] text-white'
                        : 'text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="card-surface overflow-x-auto">
              {(() => {
                const rows = (releasesData?.recent_changes || []).filter((r) => {
                  if (changeFilter === 'all') return true;
                  if (changeFilter === 'admin') return r.category === 'admin' || r.category === 'ingest';
                  return r.category === changeFilter;
                });
                if (rows.length === 0) {
                  return (
                    <div className="p-6 text-center text-sm text-[var(--dim)]">
                      No matching changes recorded yet.
                    </div>
                  );
                }
                return (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--border)] bg-[var(--surface-alt)] text-[11px] uppercase tracking-wider text-[var(--dim)]">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">When</th>
                        <th className="px-3 py-2.5 font-semibold">Type</th>
                        <th className="px-3 py-2.5 font-semibold">Summary</th>
                        <th className="px-3 py-2.5 font-semibold">Actor</th>
                        <th className="px-4 py-2.5 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {rows.map((row) => {
                        const typeLabel =
                          row.category === 'user_edit'
                            ? 'User Edit'
                            : row.category === 'drive_sync'
                              ? 'Drive Sync'
                              : row.category === 'ingest'
                                ? 'Ingest'
                                : 'Admin';
                        return (
                          <tr key={row.id} className="hover:bg-[var(--surface-alt)]/50 transition-colors">
                            <td className="px-4 py-2.5 text-[var(--dim)] whitespace-nowrap" title={formatDateTime(row.at)}>
                              {formatRelativeTime(row.at)}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text)]">
                                {typeLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-medium text-[var(--text)]">{row.summary}</td>
                            <td className="px-3 py-2.5 text-[var(--dim)] whitespace-nowrap">{row.actor}</td>
                            <td className="px-4 py-2.5 text-[var(--dim)] capitalize whitespace-nowrap">{row.status}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </section>
        </div>
      )}

      {tab === 'visibility' && (
        <div className="space-y-5">
          <div className="panel-recessed p-4 text-xs text-[var(--dim)]">
            <strong>Per-claim visibility control (U4 / U7):</strong> Each union date, ending, or prior-name claim is reviewed independently. Internal claims are completely absent from family views, search, and family exports unless you explicitly preview and confirm a change here.
          </div>

          {previewState && (
            <div className="card-surface p-5 border-l-4 border-l-[var(--accent)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-editorial text-lg font-bold">Preview Family View Before Confirming</h2>
                <button
                  type="button"
                  onClick={() => setPreviewState(null)}
                  className="text-xs text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <pre className="rounded-lg bg-[var(--surface-alt)] p-3 text-xs overflow-x-auto">
                {JSON.stringify(previewState.preview, null, 2)}
              </pre>
              {previewState.requiresFamilyCitation && (
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[var(--accent)]">
                    Backing source is internal — enter an approved family-safe citation:
                  </span>
                  <input
                    type="text"
                    value={previewState.familyCitation}
                    onChange={(e) =>
                      setPreviewState({ ...previewState, familyCitation: e.target.value })
                    }
                    placeholder="e.g. Ohio county marriage index"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                  />
                </label>
              )}
              <label className="block space-y-1 text-xs">
                <span className="font-semibold">Audit reason (required):</span>
                <input
                  type="text"
                  value={previewState.reason}
                  onChange={(e) => setPreviewState({ ...previewState, reason: e.target.value })}
                  placeholder="Why are you making this claim visible to invited family?"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
              </label>
              <button
                type="button"
                disabled={
                  !previewState.reason.trim() ||
                  (previewState.requiresFamilyCitation && !previewState.familyCitation.trim())
                }
                onClick={() => void confirmLoosenToFamily()}
                className="rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                Confirm &amp; Show to Invited Family
              </button>
            </div>
          )}

          <div className="card-surface divide-y divide-[var(--border)] overflow-hidden">
            {visData.claims.length === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--dim)]">
                No union or internal claims require visibility review.
              </div>
            ) : (
              visData.claims.map((c) => (
                <div
                  key={c.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-[var(--text)]">
                        {c.claim_key || c.id.slice(0, 8)}
                      </span>
                      <span className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 font-medium">
                        {c.field}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold uppercase text-[10px] ${
                          c.visibility === 'internal'
                            ? 'bg-[#c08b3e]/15 text-[#c08b3e]'
                            : 'bg-[#5c8a5c]/15 text-[#5c8a5c]'
                        }`}
                      >
                        {c.visibility}
                      </span>
                    </div>
                    <div className="text-[var(--dim)]">
                      Subject: <strong>{c.subject_id}</strong> · Tier: {c.tier} · Source: {c.source_title} ({c.source_visibility}) · v{c.version}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {c.visibility === 'internal' ? (
                      <button
                        type="button"
                        onClick={() => void openFamilyPreview(c.id)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
                      >
                        Preview Family View
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void tightenToInternal(c.id, c.version)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1.5 text-xs font-medium text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                      >
                        Tighten to Internal
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {visData.reconciliation_flags.length > 0 && (
            <div className="card-surface p-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                Union Reconciliation Flags ({visData.reconciliation_flags.length})
              </h3>
              {visData.reconciliation_flags.map((f) => (
                <div key={f.id} className="text-xs flex items-center justify-between gap-2 py-1">
                  <span>
                    <strong>[{f.severity.toUpperCase()}]</strong> {f.code} · {f.entityType}/{f.entityId}
                  </span>
                  <span className="text-[var(--dim)]">{f.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'integrity' && integrity && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Object.entries(integrity.counts).map(([k, v]) => (
              <div key={k} className="card-surface p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                  {k.replace(/_/g, ' ')}
                </div>
                <div className="mt-1 font-editorial text-2xl font-bold">{v}</div>
              </div>
            ))}
          </div>

          <div className="card-surface p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">Ancestor Persona Chat (Prototype Rollout)</h3>
              <p className="mt-1 text-xs text-[var(--dim)]">
                Controls who sees the “Chat with [Ancestor]” AI historical simulation on deceased ancestor profiles.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'disabled', label: 'Disabled' },
                  { id: 'admin_only', label: 'Admin & Beta Testers' },
                  { id: 'family', label: 'All Invited Family' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={savingChatMode}
                  onClick={() => void updateChatMode(opt.id)}
                  className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    chatMode === opt.id
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="card-surface p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm">
              <strong>AI Backend Mode:</strong> <span className="font-mono text-[var(--accent)]">{integrity.ai_mode}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href="#design-system"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium hover:border-[var(--accent)]"
              >
                Design System Preview
              </a>
              <button
                type="button"
                onClick={() => void triggerReindex()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Reindex pgvector Embeddings
              </button>
              <button
                type="button"
                onClick={() => void triggerExport()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Download Full ZIP + GEDCOM 7
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
