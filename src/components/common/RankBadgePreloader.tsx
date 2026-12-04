'use client';

import { useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useRankTheme } from '../../hooks/useRankTheme';
import {
  preloadTierBadge,
  getRankBadgeSources,
} from '../../lib/preloadRankBadges';

/**
 * RankBadgePreloader
 * Headless client component mounted on app startup in Providers.
 * Lightweight: preloads only the user's active WebP rank crest cleanly without
 * saturating mobile startup bandwidth with 46 offscreen badge requests.
 */
export function RankBadgePreloader() {
  const { isAuthenticated } = useAuth();
  const { userRank } = useRankTheme();

  useEffect(() => {
    if (!isAuthenticated || !userRank) return;

    const timer = setTimeout(() => {
      void preloadTierBadge(userRank.tier, userRank.division, false);
    }, 800);

    return () => clearTimeout(timer);
  }, [isAuthenticated, userRank]);

  if (!isAuthenticated || !userRank) return null;

  const currentSources = getRankBadgeSources(userRank.tier, userRank.division);

  return (
    <link
      rel="preload"
      as="image"
      type="image/webp"
      href={currentSources.webp}
    />
  );
}
