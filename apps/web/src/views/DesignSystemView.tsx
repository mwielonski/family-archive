import { Palette, Sun, Moon, CheckCircle2 } from 'lucide-react';
import { DESIGN_TOKENS, RULE_BREAKER_LIST } from '../design/tokens.js';

export function DesignSystemView({
  theme,
  onToggleTheme,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}) {
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border)] pb-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
            <Palette className="h-3.5 w-3.5" />
            Spec 1.5 · Phase 1 (DS-1 / DS-2 / DS-4)
          </div>
          <h1 className="font-editorial text-3xl font-bold">Design System Preview</h1>
          <p className="text-sm text-[var(--dim)] max-w-2xl">
            Every swatch, type step, spacing bar, radius, and exception below is rendered live from{' '}
            <code className="rounded bg-[var(--surface-alt)] px-1.5 py-0.5 text-xs">
              apps/web/src/design/tokens.ts
            </code>
            . Approve or tune this warm paper-archive palette here before Phase 2a navigation lands.
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold hover:border-[var(--accent)] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4 text-[var(--accent)]" /> : <Moon className="h-4 w-4 text-[var(--accent)]" />}
          Previewing {theme === 'dark' ? 'Dark' : 'Light'} Mode — Switch
        </button>
      </header>

      {/* Core Palette (Light + Dark side-by-side) */}
      <section className="space-y-3">
        <h2 className="font-editorial text-xl font-bold">Core Palette (1 Background · 2 Surfaces · 1 Accent)</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {DESIGN_TOKENS.colors.core.map((c) => (
            <div key={c.cssVar} className="card-surface p-3.5 space-y-2.5">
              <div className="grid grid-cols-2 gap-1.5 h-12">
                <div
                  className="rounded-lg border border-black/10"
                  style={{ background: c.light }}
                  title={`Light: ${c.light}`}
                />
                <div
                  className="rounded-lg border border-white/10"
                  style={{ background: c.dark }}
                  title={`Dark: ${c.dark}`}
                />
              </div>
              <div>
                <div className="text-sm font-semibold">{c.name}</div>
                <div className="text-[11px] text-[var(--dim)]">{c.role}</div>
                <div className="mt-1 flex justify-between tabular-nums text-[10px] text-[var(--dim)]">
                  <span>L: {c.light}</span>
                  <span>D: {c.dark}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Evidence Tiers & Branch Inks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="space-y-3">
          <h2 className="font-editorial text-xl font-bold">Evidence Tiers (§17.4 Fixed)</h2>
          <div className="card-surface divide-y divide-[var(--border)]">
            {DESIGN_TOKENS.colors.evidenceTiers.map((t) => (
              <div key={t.cssVar} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="flex items-center gap-3">
                  <span className="h-3.5 w-3.5 rounded-full shrink-0" style={{ background: t.light }} />
                  <div>
                    <div className="font-semibold text-[var(--text)]">{t.name}</div>
                    <div className="text-[var(--dim)]">{t.role}</div>
                  </div>
                </div>
                <code className="tabular-nums text-[11px] text-[var(--dim)]">{t.light}</code>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="font-editorial text-xl font-bold">Branch Inks</h2>
          <div className="card-surface divide-y divide-[var(--border)]">
            {DESIGN_TOKENS.colors.branchInks.map((b) => (
              <div key={b.cssVar} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="h-3.5 w-3.5 rounded-full" style={{ background: b.light }} />
                    <span className="h-3.5 w-3.5 rounded-full" style={{ background: b.dark }} />
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--text)]">{b.name}</div>
                    <div className="text-[var(--dim)]">{b.role}</div>
                  </div>
                </div>
                <code className="tabular-nums text-[10px] text-[var(--dim)]">{b.cssVar}</code>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Typography (2 fonts + 6-step scale) */}
      <section className="space-y-3">
        <h2 className="font-editorial text-xl font-bold">Typography (2 Fonts · 6-Step Scale)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Object.values(DESIGN_TOKENS.fonts).map((f) => (
            <div key={f.cssVar} className="panel-recessed p-4 space-y-1">
              <div className="text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
                {f.name} · <code>{f.cssVar}</code>
              </div>
              <p className="text-xs text-[var(--dim)]">{f.usage}</p>
            </div>
          ))}
        </div>
        <div className="card-surface divide-y divide-[var(--border)]">
          {DESIGN_TOKENS.typeScale.map((step) => (
            <div key={step.name} className="px-4 py-3.5 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--dim)]">
                <span>
                  {step.name} · {step.sizePx}px · {step.font} · w{step.weight}
                </span>
                <span className="font-sans">{step.usage}</span>
              </div>
              <div
                style={{
                  fontSize: `${step.sizePx}px`,
                  lineHeight: step.lineHeight,
                  fontWeight: step.weight,
                  fontFamily: step.font === 'serif' ? 'var(--font-serif)' : 'var(--font-sans)',
                }}
              >
                {step.sample}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Spacing Grid, Radii & Shadow */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 space-y-3">
          <h2 className="font-editorial text-xl font-bold">8pt Spacing Grid</h2>
          <div className="card-surface p-4 space-y-3">
            {DESIGN_TOKENS.spacingGrid.map((sp) => (
              <div key={sp.name} className="flex items-center gap-4 text-xs">
                <span className="w-20 tabular-nums text-[var(--dim)] shrink-0">
                  {sp.px}px
                </span>
                <div
                  className="h-4 rounded bg-[var(--accent)] shrink-0"
                  style={{ width: `${sp.px * 2}px` }}
                />
                <span className="text-[var(--dim)] truncate">{sp.usage}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="font-editorial text-xl font-bold">Radii &amp; Shadow</h2>
          <div className="card-surface p-4 space-y-4">
            {DESIGN_TOKENS.radii.map((r) => (
              <div key={r.name} className="flex items-center gap-3 text-xs">
                <div
                  className="h-10 w-10 border-2 border-[var(--accent)] bg-[var(--accent-soft)] shrink-0"
                  style={{ borderRadius: `${r.px}px` }}
                />
                <div>
                  <div className="tabular-nums font-semibold">{r.px}px ({r.name})</div>
                  <div className="text-[var(--dim)]">{r.usage}</div>
                </div>
              </div>
            ))}
            <div className="border-t border-[var(--border)] pt-3">
              <div
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs text-[var(--dim)]"
                style={{ boxShadow: theme === 'dark' ? DESIGN_TOKENS.shadow.dark : DESIGN_TOKENS.shadow.light }}
              >
                <strong className="text-[var(--text)]">Single Elevation Shadow:</strong> {DESIGN_TOKENS.shadow.usage}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Phase 2b Motion Tokens */}
      <section className="space-y-3">
        <h2 className="font-editorial text-xl font-bold">Motion &amp; Continuity (Phase 2b)</h2>
        <div className="card-surface p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--text)]">{DESIGN_TOKENS.motion.ease.name}</div>
              <div className="text-[var(--dim)]">{DESIGN_TOKENS.motion.ease.usage}</div>
            </div>
            <code className="tabular-nums text-[11px] text-[var(--dim)]">
              {DESIGN_TOKENS.motion.ease.cssVar}: {DESIGN_TOKENS.motion.ease.value}
            </code>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-[var(--border)] pt-3">
            {DESIGN_TOKENS.motion.durations.map((d) => (
              <div key={d.cssVar} className="panel-recessed p-3">
                <div className="tabular-nums font-semibold text-[var(--text)]">
                  {d.name} · {d.ms}ms <span className="text-[var(--dim)]">({d.cssVar})</span>
                </div>
                <div className="mt-0.5 text-[var(--dim)]">{d.usage}</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[var(--dim)]">{DESIGN_TOKENS.motion.reducedMotion}</p>
        </div>
      </section>

      {/* DS-4 Rule-Breaker List */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
          <h2 className="font-editorial text-xl font-bold">Rule-Breaker List (DS-4)</h2>
        </div>
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-alt)] text-[11px] uppercase tracking-wider text-[var(--dim)]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Surface</th>
                <th className="px-3 py-2.5 font-semibold">Rule</th>
                <th className="px-3 py-2.5 font-semibold">Disposition</th>
                <th className="px-4 py-2.5 font-semibold">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {RULE_BREAKER_LIST.map((item) => (
                <tr key={item.surface}>
                  <td className="px-4 py-3 font-medium text-[var(--text)]">{item.surface}</td>
                  <td className="px-3 py-3 text-[var(--dim)] whitespace-nowrap">{item.rule}</td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <span className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text)]">
                      {item.disposition}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[var(--dim)]">{item.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
