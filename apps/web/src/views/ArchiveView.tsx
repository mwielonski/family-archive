import { useEffect, useState } from 'react';
import {
  FileText,
  Search,
  ArrowLeft,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  PlusCircle,
  BookOpen,
  Languages,
  User,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';
import { RichText } from '../components/RichText.js';
import { ErrorRetryCard } from '../components/StateFeedback.js';

interface DocDate {
  date: string;
  precision: string;
  tier: string | null;
  is_inference: boolean;
  display: string;
  decade: number | null;
}

interface DocPerson {
  person_id: string;
  display_name: string;
  side: string;
  branch: string;
  role: string;
  tier: string;
  is_inference: boolean;
}

interface ArchiveSummary {
  id: string;
  title: string;
  kind: string;
  document_type: string | null;
  rehostable: boolean;
  citation_only: boolean;
  mime_type: string;
  credit: string;
  has_transcription: boolean;
  has_translation: boolean;
  original_language: string | null;
  document_date: DocDate | null;
  linked_people: DocPerson[];
  primary_person_id: string | null;
  caption_md: string;
  source_citation: string | null;
  tier: string | null;
  thumbnail_url: string | null;
}

interface TextProvenance {
  text: string;
  source_id: string | null;
  source_title: string | null;
  citation: string | null;
  supplied_by: string | null;
  supplied_at: string | null;
  tier: string;
}

interface ArchiveDetail extends ArchiveSummary {
  scan_url: string | null;
  transcription: TextProvenance | null;
  translation: TextProvenance | null;
  side_list: Array<{
    id: string;
    title: string;
    document_type: string | null;
    document_date: DocDate | null;
    citation_only: boolean;
  }>;
}

interface ArchiveFacets {
  types: string[];
  decades: number[];
  people: Array<{ id: string; name: string }>;
}

const DOC_TYPE_LABELS: Record<string, string> = {
  certificate: 'Certificate',
  obituary: 'Obituary',
  letter: 'Letter',
  manifest: 'Ship Manifest',
  census: 'Census',
  naturalization: 'Naturalization',
  'register-page': 'Register Page',
  newspaper: 'Newspaper',
  'photo-document': 'Photo of Document',
  other: 'Document',
};

export function ArchiveView({
  initialDocSlug,
  onOpenPerson,
  onSuggestCorrection,
  onSelectDocSlug,
}: {
  initialDocSlug?: string | null;
  onOpenPerson: (slug: string) => void;
  onSuggestCorrection?: (docId: string, title: string) => void;
  onSelectDocSlug?: (slug: string | null) => void;
}) {
  const [items, setItems] = useState<ArchiveSummary[]>([]);
  const [facets, setFacets] = useState<ArchiveFacets>({ types: [], decades: [], people: [] });
  const [loading, setLoading] = useState(true);

  const [filterPerson, setFilterPerson] = useState('');
  const [filterSide, setFilterSide] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterDecade, setFilterDecade] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'title'>('date');

  const [activeDocSlug, setActiveDocSlug] = useState<string | null>(initialDocSlug || null);
  const [detail, setDetail] = useState<ArchiveDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // D-ARCHIVE-TEXT default: Transcription tab opens first
  const [textTab, setTextTab] = useState<'transcription' | 'translation'>('transcription');
  const [scanZoom, setScanZoom] = useState(1);
  const [listError, setListError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    setActiveDocSlug(initialDocSlug || null);
  }, [initialDocSlug]);

  useEffect(() => {
    setLoading(true);
    setListError(null);
    const params = new URLSearchParams();
    if (filterPerson) params.set('person', filterPerson);
    if (filterSide) params.set('side', filterSide);
    if (filterType) params.set('type', filterType);
    if (filterDecade) params.set('decade', filterDecade);
    if (searchQ.trim()) params.set('q', searchQ.trim());
    params.set('sort', sortBy);

    apiFetch<{ items: ArchiveSummary[]; total: number; facets: ArchiveFacets }>(
      `/api/v1/archive?${params.toString()}`,
    )
      .then((res) => {
        setItems(res.items);
        setFacets(res.facets);
      })
      .catch((err) => {
        setItems([]);
        setListError(err instanceof Error ? err.message : 'Unable to load archive documents.');
      })
      .finally(() => setLoading(false));
  }, [filterPerson, filterSide, filterType, filterDecade, searchQ, sortBy, retryKey]);

  useEffect(() => {
    if (!activeDocSlug) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setScanZoom(1);
    setTextTab('transcription');
    apiFetch<ArchiveDetail>(`/api/v1/archive/${encodeURIComponent(activeDocSlug)}`)
      .then((d) => {
        setDetail(d);
        if (!d.transcription && d.translation) {
          setTextTab('translation');
        }
      })
      .catch(() => setDetail(null))
      .finally(() => setDetailLoading(false));
  }, [activeDocSlug]);

  function openDocument(slug: string | null) {
    setActiveDocSlug(slug);
    onSelectDocSlug?.(slug);
  }

  // Document Viewer Mode (scan + parsed text side-by-side)
  if (activeDocSlug) {
    const activeText = textTab === 'translation' ? detail?.translation : detail?.transcription;
    const primaryPerson = detail?.linked_people.find((p) => p.person_id === detail.primary_person_id);

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => openDocument(null)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Archive
          </button>

          {detail && onSuggestCorrection && (
            <button
              type="button"
              onClick={() => onSuggestCorrection(detail.id, detail.title)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
            >
              <PlusCircle className="h-3.5 w-3.5" /> Suggest a correction
            </button>
          )}
        </div>

        {detailLoading || !detail ? (
          <div className="card-surface p-10 text-center text-sm text-[var(--dim)]">
            {detailLoading ? 'Loading document…' : 'Document not found.'}
          </div>
        ) : (
          <div className="space-y-5">
            {/* Title & Metadata Header */}
            <header className="card-surface p-5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wider text-[var(--dim)]">
                {detail.document_type && (
                  <span className="rounded bg-[var(--surface-alt)] px-2 py-0.5 font-semibold">
                    {DOC_TYPE_LABELS[detail.document_type] || detail.document_type}
                  </span>
                )}
                {detail.document_date && (
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {detail.document_date.display}
                    {detail.document_date.tier && <ConfidenceTag tier={detail.document_date.tier} />}
                    {detail.document_date.is_inference && <span>· inference</span>}
                  </span>
                )}
                {detail.original_language && (
                  <span className="rounded bg-[var(--surface-alt)] px-2 py-0.5">
                    Lang: {detail.original_language.toUpperCase()}
                  </span>
                )}
              </div>
              <h1 className="font-editorial text-2xl font-bold leading-tight">{detail.title}</h1>
              {detail.caption_md && (
                <RichText text={detail.caption_md} className="text-sm text-[var(--dim)]" />
              )}
              {detail.linked_people.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {detail.linked_people.map((p) => (
                    <button
                      key={`${p.person_id}-${p.role}`}
                      type="button"
                      onClick={() => onOpenPerson(p.person_id)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-1 text-xs hover:border-[var(--accent)] cursor-pointer"
                    >
                      <User className="h-3 w-3 text-[var(--dim)]" />
                      <span className="font-medium">{p.display_name}</span>
                      <span className="text-[10px] text-[var(--dim)]">
                        ({p.role}
                        {p.is_inference ? ', inference' : ''})
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </header>

            {/* Side-by-side Scan + Parsed Text Panel (stacks cleanly on mobile) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Scan Pane */}
              <div className="lg:col-span-7 card-surface overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5 bg-[var(--surface-alt)]/50">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Original Document
                  </span>
                  {detail.scan_url && !detail.mime_type.includes('pdf') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Zoom out"
                        onClick={() => setScanZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                        className="rounded border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <ZoomOut className="h-3.5 w-3.5" />
                      </button>
                      <span className="px-1.5 text-[11px] font-mono text-[var(--dim)]">
                        {Math.round(scanZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        aria-label="Zoom in"
                        onClick={() => setScanZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                        className="rounded border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Reset zoom"
                        onClick={() => setScanZoom(1)}
                        className="rounded border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {detail.citation_only || !detail.scan_url ? (
                  <div className="p-8 text-center space-y-3">
                    <BookOpen className="mx-auto h-8 w-8 text-[var(--dim)]" />
                    <div className="text-sm font-medium">Citation-only archival item</div>
                    <p className="text-xs text-[var(--dim)] max-w-md mx-auto">
                      Held by the archive named in the citation below. No image file is rehosted here.
                    </p>
                    {detail.source_citation && (
                      <div className="panel-recessed p-3 text-xs text-left max-w-lg mx-auto">
                        {detail.source_citation}
                      </div>
                    )}
                  </div>
                ) : detail.mime_type.includes('pdf') ? (
                  <iframe
                    src={detail.scan_url}
                    title={detail.title}
                    className="w-full h-[640px] bg-white"
                  />
                ) : (
                  <div className="overflow-auto max-h-[70vh] bg-[var(--surface-alt)]/40 p-3">
                    <img
                      src={detail.scan_url}
                      alt={detail.title}
                      style={{ width: `${scanZoom * 100}%`, maxWidth: scanZoom > 1 ? 'none' : '100%' }}
                      className="mx-auto rounded shadow-sm transition-[transform,opacity,background-color,border-color,box-shadow,width]"
                    />
                  </div>
                )}

                <div className="border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--dim)] space-y-1">
                  {detail.source_citation && (
                    <div>
                      <strong className="text-[var(--text)]">Source:</strong> {detail.source_citation}
                    </div>
                  )}
                  {detail.credit && (
                    <div>
                      <strong className="text-[var(--text)]">Credit:</strong> {detail.credit}
                    </div>
                  )}
                </div>
              </div>

              {/* Parsed Text & Side List Pane */}
              <div className="lg:col-span-5 space-y-4">
                <section className="card-surface overflow-hidden">
                  <div className="flex items-center gap-1 border-b border-[var(--border)] px-3 py-2 bg-[var(--surface-alt)]/50">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)] mr-auto pl-1">
                      Parsed Text
                    </span>
                    {detail.transcription && (
                      <button
                        type="button"
                        onClick={() => setTextTab('transcription')}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          textTab === 'transcription'
                            ? 'bg-[var(--text)] text-[var(--bg)]'
                            : 'text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        Transcription
                      </button>
                    )}
                    {detail.translation && (
                      <button
                        type="button"
                        onClick={() => setTextTab('translation')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          textTab === 'translation'
                            ? 'bg-[var(--text)] text-[var(--bg)]'
                            : 'text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        <Languages className="h-3 w-3" /> Translation
                      </button>
                    )}
                  </div>

                  <div className="p-4 space-y-3">
                    {activeText ? (
                      <>
                        {textTab === 'translation' && (
                          <div className="rounded-lg bg-[var(--surface-alt)] px-3 py-1.5 text-[11px] text-[var(--dim)]">
                            English translation — not the document&apos;s original words.
                          </div>
                        )}
                        <div className="max-h-[48vh] overflow-y-auto pr-1 text-sm leading-relaxed whitespace-pre-wrap font-mono text-[12.5px]">
                          {activeText.text}
                        </div>
                        <div className="border-t border-[var(--border)] pt-2.5 text-[11px] text-[var(--dim)] space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <ConfidenceTag tier={activeText.tier} />
                            <span>
                              {activeText.source_title || 'Archive transcription'}
                              {activeText.supplied_by ? ` · ${activeText.supplied_by}` : ''}
                              {activeText.supplied_at ? ` · ${activeText.supplied_at}` : ''}
                            </span>
                          </div>
                          {activeText.citation && (
                            <p className="leading-snug">{activeText.citation}</p>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-[var(--dim)] py-4">
                        No transcription or translation has been recorded for this document yet.
                      </p>
                    )}
                  </div>
                </section>

                {/* Dated Side List for Primary Person */}
                {detail.side_list.length > 0 && (
                  <section className="card-surface p-4 space-y-2.5">
                    <h2 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                      More documents for {primaryPerson?.display_name || 'this person'}
                    </h2>
                    <ul className="divide-y divide-[var(--border)]">
                      {detail.side_list.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => openDocument(s.id)}
                            className="w-full py-2 text-left hover:text-[var(--accent)] transition-colors cursor-pointer flex items-baseline justify-between gap-2"
                          >
                            <span className="text-xs font-medium truncate">{s.title}</span>
                            {s.document_date && (
                              <span className="text-[11px] text-[var(--dim)] shrink-0">
                                {s.document_date.display}
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Archive Index Wall Mode
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-bold">Document Archive</h1>
          <p className="mt-1 text-xs text-[var(--dim)]">
            Every held family record, scan, and transcription in one place ({items.length}{' '}
            {items.length === 1 ? 'document' : 'documents'}).
          </p>
        </div>
        <select
          aria-label="Sort documents"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'date' | 'title')}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
        >
          <option value="date">Sort by Document Date</option>
          <option value="title">Sort by Title</option>
        </select>
      </div>

      {/* Filters */}
      <div className="card-surface p-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--dim)]" />
          <input
            type="search"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Filter by title, caption, or person…"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          aria-label="Filter by side"
          value={filterSide}
          onChange={(e) => setFilterSide(e.target.value)}
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
        >
          <option value="">All sides</option>
          <option value="line_a">Line A</option>
          <option value="line_b">Line B</option>
        </select>
        <select
          aria-label="Filter by person"
          value={filterPerson}
          onChange={(e) => setFilterPerson(e.target.value)}
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs max-w-[180px]"
        >
          <option value="">All people</option>
          {facets.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {facets.types.length > 0 && (
          <select
            aria-label="Filter by document type"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All types</option>
            {facets.types.map((t) => (
              <option key={t} value={t}>
                {DOC_TYPE_LABELS[t] || t}
              </option>
            ))}
          </select>
        )}
        {facets.decades.length > 0 && (
          <select
            aria-label="Filter by decade"
            value={filterDecade}
            onChange={(e) => setFilterDecade(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All decades</option>
            {facets.decades.map((d) => (
              <option key={d} value={String(d)}>
                {d}s
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Document Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4" aria-busy="true">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="skeleton h-64 w-full" />
          ))}
        </div>
      ) : listError ? (
        <ErrorRetryCard
          title="Could not load archive documents"
          message={listError}
          onRetry={() => setRetryKey((k) => k + 1)}
        />
      ) : items.length === 0 ? (
        <div className="card-surface p-10 text-center space-y-2">
          <FileText className="mx-auto h-7 w-7 text-[var(--dim)]" />
          <p className="text-sm font-medium">No matching documents found</p>
          <p className="text-xs text-[var(--dim)]">
            Try clearing a filter or upload documents through the Archive ingest pipeline.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {items.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => openDocument(doc.id)}
              className="card-surface text-left overflow-hidden flex flex-col hover:border-[var(--accent)] transition-colors cursor-pointer group"
            >
              <div className="aspect-[4/3] w-full bg-[var(--surface-alt)] flex items-center justify-center overflow-hidden border-b border-[var(--border)]">
                {doc.thumbnail_url ? (
                  <img
                    src={doc.thumbnail_url}
                    alt={doc.title}
                    loading="lazy"
                    className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform"
                  />
                ) : (
                  <div className="p-4 text-center space-y-1.5">
                    {doc.citation_only ? (
                      <BookOpen className="mx-auto h-6 w-6 text-[var(--dim)]" />
                    ) : (
                      <FileText className="mx-auto h-6 w-6 text-[var(--dim)]" />
                    )}
                    <div className="text-[11px] text-[var(--dim)]">
                      {doc.citation_only
                        ? 'Citation-only item'
                        : doc.mime_type.includes('pdf')
                          ? 'PDF document'
                          : 'Document scan'}
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3.5 flex-1 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-[var(--dim)]">
                  <span>{doc.document_type ? DOC_TYPE_LABELS[doc.document_type] || doc.document_type : 'Document'}</span>
                  {doc.document_date && <span className="font-medium">{doc.document_date.display}</span>}
                </div>
                <h2 className="font-editorial text-sm font-semibold leading-snug line-clamp-2 group-hover:text-[var(--accent)]">
                  {doc.title}
                </h2>
                {doc.linked_people.length > 0 && (
                  <p className="text-[11px] text-[var(--dim)] line-clamp-1 mt-auto pt-1">
                    {doc.linked_people.map((p) => p.display_name).join(', ')}
                  </p>
                )}
                {(doc.has_transcription || doc.has_translation) && (
                  <div className="flex items-center gap-1.5 pt-1 text-[10px] text-[var(--accent)] font-medium">
                    {doc.has_transcription && <span>Transcription</span>}
                    {doc.has_transcription && doc.has_translation && <span>·</span>}
                    {doc.has_translation && <span>Translation</span>}
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
