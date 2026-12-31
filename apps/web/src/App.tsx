import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Search,
  Sparkles,
  PlusCircle,
  Shield,
  UserCircle2,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  GitBranch,
  Users,
  BookOpen,
  MapPin,
  ChevronDown,
  Palette,
} from 'lucide-react';
import { applyTheme, getStoredTheme, toggleTheme, type ThemeMode } from './lib/theme.js';
import { useArchiveConfig } from './lib/archiveConfig.js';
import { withViewTransition } from './lib/viewTransition.js';
import {
  apiFetch,
  DEV_PERSONAS,
  getDevPersona,
  setDevPersona,
  setFirebaseToken,
  type AuthPersona,
  type CurrentUser,
} from './lib/api.js';
import {
  completeEmailLinkIfPresent,
  isProductionAuthEnabled,
  signOutFirebase,
  subscribeFirebaseIdToken,
} from './lib/firebase.js';
import { AskDrawer } from './components/AskDrawer.js';
import { CommandSearch } from './components/CommandSearch.js';
import { PersonSheet } from './components/PersonSheet.js';
import { PersonaChatDrawer } from './components/PersonaChatDrawer.js';
import { StoryView } from './views/StoryView.js';
import { HomeView } from './views/HomeView.js';
import { ExploreViz } from './components/ExploreViz.js';
import { PeopleView } from './views/PeopleView.js';
import {
  StoriesView,
  LoreView,
  QuestionsView,
  HowBuiltView,
} from './views/StoriesLoreQuestionsView.js';
import { ContributeView } from './views/ContributeView.js';
import { AdminView } from './views/AdminView.js';
import { SignInView } from './views/SignInView.js';
import { ArchiveView } from './views/ArchiveView.js';
import { MapView, type MapMode } from './views/MapView.js';
import { TimelineView } from './views/TimelineView.js';
import { DesignSystemView } from './views/DesignSystemView.js';
import releasesData from './data/releases.json';

const CURRENT_RELEASE = releasesData[0] as { version: string; date: string; title: string };

const PRIMARY_TABS = [
  { id: 'trees', label: 'Trees' },
  { id: 'people', label: 'People' },
  { id: 'stories', label: 'Stories' },
  { id: 'map', label: 'Map' },
] as const;

const MORE_EXPLORE_TABS = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'archive', label: 'Archive' },
  { id: 'lore', label: 'Family Lore' },
  { id: 'questions', label: 'Questions' },
] as const;

const MORE_ABOUT_TABS = [
  { id: 'story', label: 'The Story' },
  { id: 'how-built', label: 'How Built' },
] as const;

const ALL_NAV_TABS = [
  ...PRIMARY_TABS,
  ...MORE_EXPLORE_TABS,
  ...MORE_ABOUT_TABS,
  { id: 'places', label: 'Map' },
  { id: 'journeys', label: 'Map' },
] as const;

type TabId =
  | 'home'
  | 'trees'
  | 'people'
  | 'stories'
  | 'map'
  | 'places'
  | 'journeys'
  | 'timeline'
  | 'archive'
  | 'lore'
  | 'questions'
  | 'story'
  | 'how-built'
  | 'contribute'
  | 'admin'
  | 'design-system';

const VALID_TABS = new Set<string>([
  'home',
  'trees',
  'people',
  'stories',
  'map',
  'places',
  'journeys',
  'timeline',
  'archive',
  'lore',
  'questions',
  'story',
  'how-built',
  'contribute',
  'admin',
  'design-system',
]);

function isMapTab(tab: TabId): boolean {
  return tab === 'map' || tab === 'places' || tab === 'journeys';
}

function parseHashState(): {
  tab: TabId;
  person: string | null;
  doc: string | null;
  mapMode: MapMode;
  treeSide?: 'both' | 'line_a' | 'line_b';
  treeMode?: 'canvas' | 'outline';
  treeFocus?: string | null;
} {
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (!raw) return { tab: 'home', person: null, doc: null, mapMode: 'places' };
  const [tabPart, queryPart] = raw.split('?');
  const params = new URLSearchParams(queryPart || '');
  const normalizedTab = tabPart === 'origins' ? 'journeys' : tabPart;
  const tab: TabId = VALID_TABS.has(normalizedTab) ? (normalizedTab as TabId) : 'home';
  const mapModeParam = params.get('view') || params.get('mode');
  const mapMode: MapMode =
    normalizedTab === 'journeys'
      ? 'journeys'
      : normalizedTab === 'places'
        ? 'places'
        : mapModeParam === 'journeys' || mapModeParam === 'origins'
          ? 'journeys'
          : 'places';
  const person = params.get('person') || null;
  const doc = params.get('doc') || null;
  const s = params.get('side');
  const treeSide = s === 'line_a' || s === 'line_b' || s === 'both' ? s : undefined;
  const m = params.get('mode');
  const treeMode = m === 'canvas' || m === 'outline' ? m : undefined;
  const treeFocus = params.get('focus') || null;
  return { tab, person, doc, mapMode, treeSide, treeMode, treeFocus };
}

function buildHash(tab: TabId, person: string | null): string {
  const base = `#${tab}`;
  if (!person) return base;
  return `${base}?person=${encodeURIComponent(person)}`;
}

export function App() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [ancestorChatEnabled, setAncestorChatEnabled] = useState(false);
  const [personaChatSlug, setPersonaChatSlug] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const initialHash = parseHashState();
  const [activeTab, setActiveTabState] = useState<TabId>(initialHash.tab);
  const [mapMode, setMapMode] = useState<MapMode>(initialHash.mapMode);
  const [selectedPersonSlug, setSelectedPersonSlugState] = useState<string | null>(
    initialHash.person,
  );
  const [selectedDocSlug, setSelectedDocSlug] = useState<string | null>(initialHash.doc);
  const [treeJump, setTreeJump] = useState<{
    side?: 'both' | 'line_a' | 'line_b';
    mode?: 'canvas' | 'outline';
    focus?: string | null;
  }>({ side: initialHash.treeSide, mode: initialHash.treeMode, focus: initialHash.treeFocus });
  const [openQuestionsCount, setOpenQuestionsCount] = useState(0);

  const [contributeTarget, setContributeTarget] = useState<{ slug: string; name: string } | null>(
    null,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [askInitialQuestion, setAskInitialQuestion] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const archiveConfig = useArchiveConfig();

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);

  // Sync URL hash for shareable links & working browser Back/Forward
  const setActiveTab = useCallback(
    (nextTab: TabId) => {
      withViewTransition(() => {
        setActiveTabState(nextTab);
        if (nextTab === 'places') setMapMode('places');
        if (nextTab === 'journeys') setMapMode('journeys');
        setMoreMenuOpen(false);
        setSelectedPersonSlugState(null);
      });
      const nextHash =
        nextTab === 'map'
          ? `#map?view=${encodeURIComponent(mapMode)}`
          : buildHash(nextTab, null);
      if (window.location.hash !== nextHash) {
        window.history.pushState(null, '', nextHash);
      }
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [mapMode],
  );

  const handleChangeMapMode = useCallback((nextMode: MapMode) => {
    setMapMode(nextMode);
    setActiveTabState('map');
    const nextHash = `#map?view=${encodeURIComponent(nextMode)}`;
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, '', nextHash);
    }
  }, []);

  const setSelectedPersonSlug = useCallback(
    (slug: string | null) => {
      setSelectedPersonSlugState(slug);
      const nextHash = buildHash(activeTab, slug);
      if (window.location.hash !== nextHash) {
        window.history.pushState(null, '', nextHash);
      }
    },
    [activeTab],
  );

  useEffect(() => {
    const onHashOrPop = () => {
      const parsed = parseHashState();
      setActiveTabState(parsed.tab);
      setMapMode(parsed.mapMode);
      setSelectedPersonSlugState(parsed.person);
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  // Lightweight privacy-respecting page_view beacon (records section only, zero query/prompt text)
  useEffect(() => {
    if (!user) return;
    void apiFetch('/api/v1/usage/event', {
      method: 'POST',
      body: JSON.stringify({ section: activeTab }),
    }).catch(() => {});
  }, [user?.id, activeTab]);

  const loadSession = () => {
    setAuthLoading(true);
    setAuthError(null);
    apiFetch<{ user: CurrentUser; features?: { ancestor_chat?: boolean } }>('/api/v1/me')
      .then((res) => {
        setUser(res.user);
        setAncestorChatEnabled(Boolean(res.features?.ancestor_chat));
        return apiFetch<{ open_count: number }>('/api/v1/questions');
      })
      .then((qRes) => setOpenQuestionsCount(qRes.open_count))
      .catch((err) => {
        setUser(null);
        setAuthError(err instanceof Error ? err.message : 'Sign-in required.');
      })
      .finally(() => setAuthLoading(false));
  };

  useEffect(() => {
    if (!isProductionAuthEnabled()) {
      loadSession();
      return;
    }

    let cancelled = false;
    completeEmailLinkIfPresent().catch(() => {});

    const unsub = subscribeFirebaseIdToken((token) => {
      if (cancelled) return;
      setFirebaseToken(token);
      if (!token) {
        setUser(null);
        setAuthError(null);
        setAuthLoading(false);
        return;
      }
      loadSession();
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  function handleSelectPersona(persona: AuthPersona) {
    setDevPersona(persona);
    loadSession();
  }

  function handleNavigateEntity(entityType: string, entityId: string) {
    if (entityType === 'person') {
      setSelectedPersonSlug(entityId);
    } else if (entityType === 'story') {
      setActiveTab('stories');
    } else if (entityType === 'lore') {
      setActiveTab('lore');
    } else if (entityType === 'journey') {
      setActiveTab('journeys');
    } else if (entityType === 'question') {
      setActiveTab('questions');
    } else if (entityType === 'document' || entityType === 'media') {
      setSelectedDocSlug(entityId);
      setActiveTab('archive');
    } else if (entityType === 'page') {
      setActiveTab(entityId === 'how-this-tree-was-built' ? 'how-built' : 'story');
    }
  }

  function handleOpenAsk(question?: string) {
    setAskInitialQuestion(question);
    setAskOpen(true);
  }

  const isMoreActive =
    MORE_EXPLORE_TABS.some((t) => t.id === activeTab) ||
    MORE_ABOUT_TABS.some((t) => t.id === activeTab) ||
    activeTab === 'design-system';

  const activeNavLabel =
    activeTab === 'home'
      ? 'Family Archive'
      : ALL_NAV_TABS.find((t) => t.id === activeTab)?.label ||
        (activeTab === 'contribute'
          ? 'Contribute'
          : activeTab === 'admin'
            ? 'Admin'
            : activeTab === 'design-system'
              ? 'Design System'
              : 'Family Archive');

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)]">
        <div className="space-y-3 text-center">
          <div className="mx-auto h-8 w-8 rounded-full border-2 border-[var(--border)] border-t-[var(--accent)] animate-spin" />
          <div className="font-editorial text-sm text-[var(--dim)]">Opening the family archive…</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <SignInView
        deniedReason={authError}
        onSelectDevPersona={handleSelectPersona}
        onProductionSignedIn={(token) => {
          setFirebaseToken(token);
          loadSession();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* Single-Row Sticky Header on Desktop + Clean Mobile Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur-md">
        <div className="mx-auto max-w-[1560px] px-4 h-14 flex items-center justify-between gap-3">
          {/* Mobile Menu Trigger + Active Section Label (< lg) */}
          <div className="flex items-center gap-2 lg:hidden min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] cursor-pointer shrink-0"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="font-editorial text-base font-bold truncate">{activeNavLabel}</span>
          </div>

          {/* Desktop Single-Row Section Navigation (lg+): Wordmark (Home) + 4 Primary Tabs + More Menu */}
          <nav
            className="hidden lg:flex items-center gap-1"
            aria-label="Archive sections"
          >
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className={`mr-2 font-editorial text-base font-bold tracking-tight whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'home' ? 'text-[var(--accent)]' : 'text-[var(--text)] hover:text-[var(--accent)]'
              }`}
              title="Return to Home"
            >
              {archiveConfig.archiveTitle}
            </button>
            {PRIMARY_TABS.map((t) => {
              const isActive = t.id === 'map' ? isMapTab(activeTab) : activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[var(--text)] text-[var(--bg)]'
                      : 'text-[var(--dim)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)]'
                  }`}
                >
                  <span>{t.label}</span>
                </button>
              );
            })}

            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isMoreActive
                    ? 'bg-[var(--text)] text-[var(--bg)]'
                    : 'text-[var(--dim)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)]'
                }`}
              >
                <span>More</span>
                {openQuestionsCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-xs font-bold ${
                      isMoreActive ? 'bg-[var(--accent)] text-white' : 'bg-[var(--accent)] text-white'
                    }`}
                  >
                    {openQuestionsCount}
                  </span>
                )}
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${moreMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-2 w-56 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-lg z-50"
                >
                  <div className="px-2.5 pt-1 pb-1 text-xs font-semibold tracking-[0.01em] text-[var(--dim)]">
                    Explore
                  </div>
                  {MORE_EXPLORE_TABS.map((t) => {
                    const isActive = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        role="menuitem"
                        type="button"
                        onClick={() => setActiveTab(t.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium cursor-pointer ${
                          isActive
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text)] hover:bg-[var(--surface-alt)]'
                        }`}
                      >
                        <span>{t.label}</span>
                        {t.id === 'questions' && openQuestionsCount > 0 && (
                          <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-xs font-bold text-white">
                            {openQuestionsCount}
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <div className="my-1.5 border-t border-[var(--border)]" />
                  <div className="px-2.5 pt-1 pb-1 text-xs font-semibold tracking-[0.01em] text-[var(--dim)]">
                    About
                  </div>
                  {MORE_ABOUT_TABS.map((t) => {
                    const isActive = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        role="menuitem"
                        type="button"
                        onClick={() => setActiveTab(t.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium cursor-pointer ${
                          isActive
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text)] hover:bg-[var(--surface-alt)]'
                        }`}
                      >
                        <span>{t.label}</span>
                      </button>
                    );
                  })}

                  {user.role === 'admin' && (
                    <>
                      <div className="my-1.5 border-t border-[var(--border)]" />
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => setActiveTab('design-system')}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium cursor-pointer ${
                          activeTab === 'design-system'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--dim)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)]'
                        }`}
                      >
                        <Palette className="h-3.5 w-3.5" />
                        <span>Design System</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </nav>

          {/* Compact Utility Actions (always single-row) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((prev) => toggleTheme(prev))}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--dim)] hover:text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search archive"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Search</span>
              <kbd className="hidden xl:inline rounded bg-[var(--surface-alt)] px-1 text-xs">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => handleOpenAsk()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-2.5 md:px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Ask AI</span>
            </button>

            {user.role !== 'viewer' && (
              <button
                type="button"
                onClick={() => {
                  setContributeTarget(null);
                  setActiveTab('contribute');
                }}
                className={`hidden sm:inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  activeTab === 'contribute'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]'
                }`}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Contribute</span>
              </button>
            )}

            {user.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`hidden sm:inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  activeTab === 'admin'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Admin</span>
              </button>
            )}

            {isProductionAuthEnabled() ? (
              <button
                type="button"
                onClick={async () => {
                  await signOutFirebase();
                  setFirebaseToken(null);
                  setUser(null);
                }}
                title={`Signed in as ${user.email}`}
                aria-label="Sign out"
                className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)] cursor-pointer whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Sign out</span>
              </button>
            ) : (
              <label className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--dim)]">
                <UserCircle2 className="h-3.5 w-3.5 shrink-0" />
                <select
                  aria-label="Switch active user"
                  value={getDevPersona().id}
                  onChange={(e) => {
                    const found = DEV_PERSONAS.find((p) => p.id === e.target.value);
                    if (found) handleSelectPersona(found);
                  }}
                  className="bg-transparent text-xs outline-none cursor-pointer max-w-[115px]"
                >
                  {DEV_PERSONAS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      <Dialog.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-[var(--surface)] border-r border-[var(--border)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 h-14">
              <Dialog.Title className="font-editorial text-base font-bold">
                Family Archive
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('home');
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium cursor-pointer ${
                  activeTab === 'home'
                    ? 'bg-[var(--text)] text-[var(--bg)]'
                    : 'text-[var(--text)] hover:bg-[var(--surface-alt)]'
                }`}
              >
                <span>Home</span>
              </button>
              <div className="px-3 pt-2 pb-1 text-xs font-semibold tracking-[0.01em] text-[var(--dim)]">
                Explore
              </div>
              {[...PRIMARY_TABS, ...MORE_EXPLORE_TABS].map((t) => {
                const isActive = t.id === 'map' ? isMapTab(activeTab) : activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(t.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium cursor-pointer ${
                      isActive
                        ? 'bg-[var(--text)] text-[var(--bg)]'
                        : 'text-[var(--text)] hover:bg-[var(--surface-alt)]'
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.id === 'questions' && openQuestionsCount > 0 && (
                      <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-white">
                        {openQuestionsCount}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="my-2 border-t border-[var(--border)]" />
              <div className="px-3 pt-1 pb-1 text-xs font-semibold tracking-[0.01em] text-[var(--dim)]">
                About
              </div>
              {MORE_ABOUT_TABS.map((t) => {
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(t.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium cursor-pointer ${
                      isActive
                        ? 'bg-[var(--text)] text-[var(--bg)]'
                        : 'text-[var(--text)] hover:bg-[var(--surface-alt)]'
                    }`}
                  >
                    <span>{t.label}</span>
                  </button>
                );
              })}

              <div className="my-2 border-t border-[var(--border)]" />

              {user.role !== 'viewer' && (
                <button
                  type="button"
                  onClick={() => {
                    setContributeTarget(null);
                    setActiveTab('contribute');
                    setMobileMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] cursor-pointer"
                >
                  <PlusCircle className="h-4 w-4 text-[var(--accent)]" />
                  Contribute a Fact or Photo
                </button>
              )}

              {user.role === 'admin' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('admin');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] cursor-pointer"
                  >
                    <Shield className="h-4 w-4 text-[var(--accent)]" />
                    Admin &amp; Invites
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('design-system');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] cursor-pointer"
                  >
                    <Palette className="h-4 w-4 text-[var(--accent)]" />
                    Design System
                  </button>
                </>
              )}
            </div>

            <div className="border-t border-[var(--border)] p-4 space-y-2 text-xs text-[var(--dim)]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">Signed in as {user.email}</span>
                <span className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 tabular-nums text-xs font-semibold text-[var(--text)]">
                  {CURRENT_RELEASE.version}
                </span>
              </div>
              {isProductionAuthEnabled() && (
                <button
                  type="button"
                  onClick={async () => {
                    setMobileMenuOpen(false);
                    await signOutFirebase();
                    setFirebaseToken(null);
                    setUser(null);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Main Content (wide canvas for Trees & Map) */}
      <main
        key={isMapTab(activeTab) ? 'map-shell' : activeTab}
        className={`view-enter mx-auto w-full flex-1 px-3 sm:px-4 pt-4 sm:pt-5 pb-24 md:pb-14 overflow-x-clip ${
          isMapTab(activeTab) || activeTab === 'trees'
            ? 'max-w-[1560px]'
            : 'max-w-6xl'
        }`}
      >
        {activeTab === 'home' && (
          <HomeView
            user={user}
            onOpenPerson={setSelectedPersonSlug}
            onOpenTrees={() => setActiveTab('trees')}
            onOpenArriveMap={() => handleChangeMapMode('journeys')}
            onOpenQuestions={() => setActiveTab('questions')}
          />
        )}
        {activeTab === 'story' && (
          <StoryView
            onOpenPerson={setSelectedPersonSlug}
            onAskArchive={handleOpenAsk}
            onNavigateTab={(t) => setActiveTab(t as TabId)}
          />
        )}
        {activeTab === 'trees' && (
          <ExploreViz
            onOpenPerson={setSelectedPersonSlug}
            onOpenDocument={(docSlug) => {
              setSelectedDocSlug(docSlug);
              setActiveTab('archive');
            }}
            onAskArchive={handleOpenAsk}
            onContribute={
              user.role !== 'viewer'
                ? (topic) => {
                    setContributeTarget(topic ? { slug: '', name: topic } : null);
                    setActiveTab('contribute');
                  }
                : undefined
            }
            treeSide={treeJump.side}
            treeMode={treeJump.mode}
            treeFocus={treeJump.focus}
          />
        )}
        {activeTab === 'archive' && (
          <ArchiveView
            initialDocSlug={selectedDocSlug}
            onOpenPerson={setSelectedPersonSlug}
            onSelectDocSlug={(docSlug) => {
              setSelectedDocSlug(docSlug);
              window.history.replaceState(
                null,
                '',
                docSlug ? `#archive?doc=${encodeURIComponent(docSlug)}` : '#archive',
              );
            }}
            onSuggestCorrection={
              user.role !== 'viewer'
                ? (docId, title) => {
                    setContributeTarget({ slug: docId, name: title });
                    setActiveTab('contribute');
                  }
                : undefined
            }
          />
        )}
        {isMapTab(activeTab) && (
          <MapView
            mode={mapMode}
            onChangeMode={handleChangeMapMode}
            onOpenPerson={setSelectedPersonSlug}
            onOpenDocument={(docSlug) => {
              setSelectedDocSlug(docSlug);
              setActiveTab('archive');
            }}
            onAskArchive={handleOpenAsk}
            onContribute={
              user.role !== 'viewer'
                ? (topic) => {
                    setContributeTarget(topic ? { slug: '', name: topic } : null);
                    setActiveTab('contribute');
                  }
                : undefined
            }
          />
        )}
        {activeTab === 'timeline' && (
          <TimelineView
            onOpenPerson={setSelectedPersonSlug}
            onOpenDocument={(docSlug) => {
              setSelectedDocSlug(docSlug);
              setActiveTab('archive');
            }}
          />
        )}
        {activeTab === 'people' && <PeopleView onOpenPerson={setSelectedPersonSlug} />}
        {activeTab === 'stories' && <StoriesView onOpenPerson={setSelectedPersonSlug} />}
        {activeTab === 'lore' && <LoreView onOpenPerson={setSelectedPersonSlug} />}
        {activeTab === 'questions' && <QuestionsView canSubmit={user.role !== 'viewer'} />}
        {activeTab === 'how-built' && <HowBuiltView />}
        {activeTab === 'contribute' && (
          <ContributeView
            initialTargetSlug={contributeTarget?.slug}
            initialTargetName={contributeTarget?.name}
          />
        )}
        {activeTab === 'admin' && user.role === 'admin' && <AdminView onSettingsChanged={loadSession} />}
        {activeTab === 'design-system' && (
          <DesignSystemView
            theme={theme}
            onToggleTheme={() => setTheme((prev) => toggleTheme(prev))}
          />
        )}
      </main>

      {/* Subtle persistent version footer so users & reviewers always know the exact live build */}
      <footer
        aria-label="App version"
        className="border-t border-[var(--border)]/70 bg-[var(--bg)] pb-16 md:pb-4 pt-3 px-4 text-center text-[11px] text-[var(--dim)]"
      >
        <span className="inline-flex items-center gap-2">
          <span>{archiveConfig.archiveTitle}</span>
          <span className="text-[var(--border)]">·</span>
          <span
            data-testid="ui-version-badge"
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 tabular-nums text-xs font-semibold text-[var(--text)]"
            title={`${CURRENT_RELEASE.title} (${CURRENT_RELEASE.date})`}
          >
            UI {CURRENT_RELEASE.version} ({CURRENT_RELEASE.date})
          </span>
        </span>
      </footer>

      {/* Slide-over Person Profile Sheet */}
      <PersonSheet
        slug={selectedPersonSlug}
        onClose={() => setSelectedPersonSlug(null)}
        onSelectPerson={(nextSlug) => setSelectedPersonSlug(nextSlug)}
        onChatWithAncestor={
          ancestorChatEnabled
            ? (slug) => {
                setSelectedPersonSlug(null);
                setPersonaChatSlug(slug);
              }
            : undefined
        }
        onShowInTree={(side, personSlug) => {
          setSelectedPersonSlug(null);
          const s = side === 'line_a' || side === 'line_b' ? side : 'both';
          setTreeJump({ side: s, focus: personSlug });
          setActiveTabState('trees');
          window.history.pushState(null, '', `#trees?side=${s}&focus=${encodeURIComponent(personSlug)}`);
        }}
        onAnswerQuestion={
          user.role !== 'viewer'
            ? (_qId, _qMd, personSlug, displayName) => {
                setSelectedPersonSlug(null);
                setContributeTarget({ slug: personSlug, name: displayName });
                setActiveTab('contribute');
              }
            : undefined
        }
        onSuggestEdit={
          user.role !== 'viewer'
            ? (slug, name) => {
                setSelectedPersonSlug(null);
                setContributeTarget({ slug, name });
                setActiveTab('contribute');
              }
            : undefined
        }
      />

      {/* Slide-over Ancestor Persona Chat Drawer */}
      <PersonaChatDrawer
        slug={personaChatSlug}
        onClose={() => setPersonaChatSlug(null)}
      />

      {/* Slide-over GenAI "Ask the Archive" Drawer */}
      <AskDrawer
        open={askOpen}
        onOpenChange={setAskOpen}
        initialQuestion={askInitialQuestion}
        activeContext={isMapTab(activeTab) ? 'map' : activeTab}
        userFirstName={user.displayName?.split(' ')[0] || undefined}
        onNavigateCitation={handleNavigateEntity}
        onOpenContribute={() => setActiveTab('contribute')}
      />

      {/* ⌘K Command Search */}
      <CommandSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onSelectResult={handleNavigateEntity}
        onAskArchive={handleOpenAsk}
      />

      {/* Mobile Bottom Tab Bar (phones < md) with iPhone safe-area padding */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md pb-[max(0.35rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-5 h-14 items-stretch">
          <button
            type="button"
            onClick={() => setActiveTab('trees')}
            className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
              activeTab === 'trees' ? 'text-[var(--accent)]' : 'text-[var(--dim)]'
            }`}
          >
            <GitBranch className="h-5 w-5" />
            <span>Trees</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('people')}
            className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
              activeTab === 'people' ? 'text-[var(--accent)]' : 'text-[var(--dim)]'
            }`}
          >
            <Users className="h-5 w-5" />
            <span>People</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stories')}
            className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
              activeTab === 'stories' ? 'text-[var(--accent)]' : 'text-[var(--dim)]'
            }`}
          >
            <BookOpen className="h-5 w-5" />
            <span>Stories</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
              isMapTab(activeTab) ? 'text-[var(--accent)]' : 'text-[var(--dim)]'
            }`}
          >
            <MapPin className="h-5 w-5" />
            <span>Map</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
              !['trees', 'people', 'stories', 'map', 'places', 'journeys'].includes(activeTab)
                ? 'text-[var(--accent)]'
                : 'text-[var(--dim)]'
            }`}
          >
            <Menu className="h-5 w-5" />
            <span>More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
