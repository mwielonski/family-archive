import { useEffect, useState } from 'react';
import { Sparkles, ArrowRight, Compass, Users, BookOpen, HelpCircle } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { RichText } from '../components/RichText.js';

interface PageSection {
  heading: string;
  body_md: string;
  sort_order: number;
  kicker?: string;
  person_ids?: string[];
}

interface PageData {
  slug: string;
  title: string;
  subtitle: string | null;
  sections: PageSection[];
}

export function StoryView({
  onOpenPerson,
  onAskArchive,
  onNavigateTab,
}: {
  onOpenPerson: (slug: string) => void;
  onAskArchive: (question?: string) => void;
  onNavigateTab: (tab: string) => void;
}) {
  const [page, setPage] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [askInput, setAskInput] = useState('');

  useEffect(() => {
    apiFetch<{ page: PageData }>('/api/v1/pages/the-story')
      .then((res) => setPage(res.page))
      .catch(() => setPage(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-6 py-8">
        <div className="skeleton mx-auto h-10 w-2/3" />
        <div className="skeleton h-28 w-full" />
        <div className="space-y-3">
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-5/6" />
          <div className="skeleton h-4 w-4/5" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-10 pb-12">
      {/* Hero */}
      <header className="text-center space-y-4 pt-4">
        <div className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
          {page?.subtitle || 'For Lindsay, Megan — and everyone who comes after'}
        </div>
        <h1 className="font-editorial text-4xl sm:text-5xl font-bold tracking-tight leading-tight">
          {page?.title || 'The Family Archive'}
        </h1>
        <div className="flex items-center justify-center gap-3 text-[var(--accent)]">
          <span className="h-px w-12 bg-[var(--border)]" />
          <span className="text-xs">✦</span>
          <span className="h-px w-12 bg-[var(--border)]" />
        </div>
      </header>

      {/* Prominent "Ask the Archive" Bar */}
      <section className="card-surface p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
          <Sparkles className="h-3.5 w-3.5" />
          Ask the Family Archive
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onAskArchive(askInput.trim() || undefined);
            setAskInput('');
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={askInput}
            onChange={(e) => setAskInput(e.target.value)}
            placeholder="Ask a question… e.g. “Where did Henry Vance live in 1928?” or “Tell me about Paul Hale”"
            className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            Ask AI
          </button>
        </form>
        <p className="text-xs text-[var(--dim)]">
          Searches verified records, biographies, family lore, and document transcriptions—always citing its sources and confidence tiers.
        </p>
      </section>

      {/* Contents card */}
      {page && page.sections.length > 0 && (
        <section className="card-surface p-6 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">In this story</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {page.sections.map((sec, idx) => (
              <a
                key={idx}
                href={`#chapter-${idx + 1}`}
                className="flex items-baseline gap-3 rounded-lg p-2 hover:bg-[var(--surface-alt)] transition-colors"
              >
                <span className="font-editorial text-lg font-bold text-[var(--accent)]">{idx + 1}</span>
                <span className="font-editorial text-base font-medium">{sec.heading}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Chapters */}
      <div className="space-y-12">
        {page?.sections.map((sec, idx) => (
          <article key={idx} id={`chapter-${idx + 1}`} className="scroll-mt-24 space-y-4">
            <div className="text-center space-y-1.5">
              {sec.kicker && (
                <div className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
                  {sec.kicker}
                </div>
              )}
              <h2 className="font-editorial text-2xl sm:text-3xl font-bold">{sec.heading}</h2>
            </div>

            <RichText
              text={sec.body_md}
              className="font-editorial text-[17px] sm:text-[18px] leading-[1.85] text-[var(--text)]"
            />

            {sec.person_ids && sec.person_ids.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <span className="text-xs font-medium uppercase tracking-wider text-[var(--dim)]">Meet them:</span>
                {sec.person_ids.map((pid) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onOpenPerson(pid)}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                  >
                    {pid.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>

      {/* Keep exploring footer */}
      <section className="panel-recessed p-6 text-center space-y-4">
        <div className="font-editorial text-xl font-semibold">Keep exploring</div>
        <div className="flex flex-wrap justify-center gap-2.5">
          {[
            { id: 'trees', label: 'Pedigree Trees', icon: Users },
            { id: 'journeys', label: 'Migration Journeys', icon: Compass },
            { id: 'stories', label: 'Family Stories', icon: BookOpen },
            { id: 'questions', label: 'Open Questions', icon: HelpCircle },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigateTab(id)}
              className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 transition-opacity cursor-pointer"
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
