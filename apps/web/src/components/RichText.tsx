import React from 'react';

/**
 * Lightweight, XSS-safe Markdown renderer using pure React elements (zero dangerouslySetInnerHTML).
 * Supports paragraphs, **bold**, *italic*, inline `code`, [1] citation pills, and bullet/numbered lists.
 */
function renderInline(text: string): React.ReactNode[] {
  // Match **bold**, *italic*, `code`, or [1] citation markers
  const pattern = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|\[\d+\])/g;
  const parts = text.split(pattern);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--text)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[var(--surface-alt)] px-1 py-0.5 font-mono text-[0.9em]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[\d+\]$/.test(part)) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded bg-[var(--accent-soft)] px-1 py-0.2 text-[11px] font-semibold text-[var(--accent)] align-baseline"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function RichText({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  if (!text) return null;

  const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/);

  return (
    <div className={`space-y-3 ${className}`}>
      {blocks.map((block, bIdx) => {
        const lines = block
          .split('\n')
          .map((l) => l.trimEnd())
          .filter((l) => l.trim().length > 0);
        if (lines.length === 0) return null;

        // Unordered list block
        if (lines.every((l) => /^[-*•]\s+/.test(l.trim()))) {
          return (
            <ul key={bIdx} className="list-disc pl-5 space-y-1.5">
              {lines.map((l, lIdx) => (
                <li key={lIdx}>{renderInline(l.trim().replace(/^[-*•]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }

        // Ordered list block
        if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
          return (
            <ol key={bIdx} className="list-decimal pl-5 space-y-1.5">
              {lines.map((l, lIdx) => (
                <li key={lIdx}>{renderInline(l.trim().replace(/^\d+\.\s+/, ''))}</li>
              ))}
            </ol>
          );
        }

        // Heading line (### or ##)
        if (lines.length === 1 && /^#{2,3}\s+/.test(lines[0].trim())) {
          return (
            <h4 key={bIdx} className="font-editorial text-base font-bold text-[var(--text)] pt-1">
              {renderInline(lines[0].trim().replace(/^#{2,3}\s+/, ''))}
            </h4>
          );
        }

        // Normal paragraph (preserving intentional single line breaks)
        return (
          <p key={bIdx}>
            {lines.map((line, lIdx) => (
              <React.Fragment key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInline(line)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
