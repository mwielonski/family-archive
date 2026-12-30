import { MapPin, Compass } from 'lucide-react';
import { PlacesView } from './PlacesView.js';
import { JourneysView } from './JourneysView.js';

export type MapMode = 'places' | 'journeys';

export function MapView({
  mode,
  onChangeMode,
  onOpenPerson,
  onOpenDocument,
  onAskArchive,
  onContribute,
}: {
  mode: MapMode;
  onChangeMode: (next: MapMode) => void;
  onOpenPerson: (slug: string) => void;
  onOpenDocument: (docSlug: string) => void;
  onAskArchive: (question?: string) => void;
  onContribute?: (topic?: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
          <button
            type="button"
            onClick={() => onChangeMode('places')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              mode === 'places' ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            Places Map
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('journeys')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              mode === 'journeys' ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            <Compass className="h-3.5 w-3.5" />
            Origins &amp; Journeys
          </button>
        </div>
      </div>

      {mode === 'places' ? (
        <PlacesView onOpenPerson={onOpenPerson} onOpenDocument={onOpenDocument} />
      ) : (
        <JourneysView
          onOpenPerson={onOpenPerson}
          onAskArchive={onAskArchive}
          onContribute={onContribute}
        />
      )}
    </div>
  );
}
