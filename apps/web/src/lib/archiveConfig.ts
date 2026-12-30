import { useEffect, useState } from 'react';

export interface PublicArchiveConfig {
  archiveTitle: string;
  archiveSubtitle: string;
  sideLabels: {
    line_a: string;
    line_b: string;
  };
  perspectiveDisclosure: string;
  adminDisplayName: string;
  documentary: {
    title: string;
    subtitle: string;
  };
}

export const DEFAULT_ARCHIVE_CONFIG: PublicArchiveConfig = {
  archiveTitle: 'Family Archive',
  archiveSubtitle: 'A private, evidence-graded family history website',
  sideLabels: {
    line_a: 'Line A',
    line_b: 'Line B',
  },
  perspectiveDisclosure: 'Perspective: This family archive',
  adminDisplayName: 'Archive Admin',
  documentary: {
    title: 'How Our Lines Came Together',
    subtitle: 'Archival documentary · Every photo real, every claim graded',
  },
};

let cachedConfig: PublicArchiveConfig | null = null;
let inflight: Promise<PublicArchiveConfig> | null = null;

export function getArchiveConfig(): PublicArchiveConfig {
  return cachedConfig || DEFAULT_ARCHIVE_CONFIG;
}

export async function loadArchiveConfig(): Promise<PublicArchiveConfig> {
  if (cachedConfig) return cachedConfig;
  if (!inflight) {
    inflight = fetch('/api/v1/public-config')
      .then((res) => (res.ok ? (res.json() as Promise<PublicArchiveConfig>) : DEFAULT_ARCHIVE_CONFIG))
      .then((cfg) => {
        cachedConfig = {
          ...DEFAULT_ARCHIVE_CONFIG,
          ...cfg,
          sideLabels: { ...DEFAULT_ARCHIVE_CONFIG.sideLabels, ...cfg.sideLabels },
          documentary: { ...DEFAULT_ARCHIVE_CONFIG.documentary, ...cfg.documentary },
        };
        if (typeof document !== 'undefined') {
          document.title = cachedConfig.archiveTitle;
        }
        return cachedConfig;
      })
      .catch(() => DEFAULT_ARCHIVE_CONFIG);
  }
  return inflight;
}

export function useArchiveConfig(): PublicArchiveConfig {
  const [cfg, setCfg] = useState<PublicArchiveConfig>(getArchiveConfig);
  useEffect(() => {
    let active = true;
    loadArchiveConfig().then((loaded) => {
      if (active) setCfg(loaded);
    });
    return () => {
      active = false;
    };
  }, []);
  return cfg;
}
