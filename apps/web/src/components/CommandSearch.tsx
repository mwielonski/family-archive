import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Search, Sparkles, ArrowRight } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from './Badges.js';

interface SearchItem {
  entity_type: string;
  entity_id: string;
  title: string;
  snippet: string;
  tier: string | null;
}

export function CommandSearch({
  open,
  onOpenChange,
  onSelectResult,
  onAskArchive,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSelectResult: (entityType: string, entityId: string) => void;
  onAskArchive: (question: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const hasAskOption = query.trim().length > 2;
  const totalSelectable = (hasAskOption ? 1 : 0) + results.length;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    setActiveIndex(0);
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      setLoading(true);
      apiFetch<{ items: SearchItem[] }>(
        `/api/v1/search?q=${encodeURIComponent(query)}`,
      )
        .then((res) => setResults(res.items))
        .catch(() => setResults([]))
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  function activateItem(idx: number) {
    if (hasAskOption && idx === 0) {
      const q = query.trim();
      onOpenChange(false);
      setQuery('');
      onAskArchive(q);
      return;
    }
    const resIdx = hasAskOption ? idx - 1 : idx;
    const item = results[resIdx];
    if (item) {
      onOpenChange(false);
      onSelectResult(item.entity_type, item.entity_id);
    }
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (totalSelectable === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % totalSelectable);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + totalSelectable) % totalSelectable);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activateItem(activeIndex);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-16 sm:top-20 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden">
          <Dialog.Title className="sr-only">Search the archive</Dialog.Title>
          <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
            <Search className="h-4 w-4 text-[var(--dim)] shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder="Search people, stories, places, lore — or ask a question…"
              aria-label="Search the family archive"
              className="flex-1 bg-transparent text-sm outline-none"
            />
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close search"
              className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] hover:text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
            >
              ESC
            </button>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-[var(--border)]" role="listbox">
            {hasAskOption && (
              <button
                type="button"
                role="option"
                aria-selected={activeIndex === 0}
                onMouseEnter={() => setActiveIndex(0)}
                onClick={() => activateItem(0)}
                className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                  activeIndex === 0 ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-alt)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Sparkles className="h-4 w-4 text-[var(--accent)] shrink-0" />
                  <span className="text-sm font-medium truncate">
                    Ask the Archive: <span className="text-[var(--accent)]">“{query.trim()}”</span>
                  </span>
                </div>
                <ArrowRight className="h-4 w-4 text-[var(--accent)] shrink-0" />
              </button>
            )}

            {loading && (
              <div className="p-4 space-y-2.5">
                <div className="skeleton h-4 w-1/3" />
                <div className="skeleton h-3 w-4/5" />
              </div>
            )}

            {!loading &&
              results.map((r, rIdx) => {
                const idx = hasAskOption ? rIdx + 1 : rIdx;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={`${r.entity_type}-${r.entity_id}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => activateItem(idx)}
                    className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                      isActive ? 'bg-[var(--surface-alt)]' : 'hover:bg-[var(--surface-alt)]'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[10px] font-semibold uppercase tracking-widest text-[var(--dim)]">
                        {r.entity_type}
                      </div>
                      <div className="font-editorial text-sm font-medium truncate">{r.title}</div>
                      <div className="text-xs text-[var(--dim)] line-clamp-1">{r.snippet}</div>
                    </div>
                    {r.tier && (
                      <div className="shrink-0 pt-1">
                        <ConfidenceTag tier={r.tier} />
                      </div>
                    )}
                  </button>
                );
              })}

            {!loading && query.trim().length > 1 && results.length === 0 && (
              <div className="p-6 text-center text-xs text-[var(--dim)]">
                No direct record matches for “{query.trim()}”. Press <kbd className="rounded border border-[var(--border)] px-1">Enter</kbd> to ask the Archive AI instead.
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--surface-alt)]/60 px-4 py-2 text-[11px] text-[var(--dim)]">
            <span>↑↓ Navigate · ↵ Open</span>
            <span>⌘K to toggle</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
