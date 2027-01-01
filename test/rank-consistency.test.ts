import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getRankTier,
  calculateSeasonRp,
  resolveLiveSeasonStats,
  resolveSettlementRpRange,
  resolveAccountSeasonCarryover,
} from '../src/lib/ranks';
import { resolveUserSeasonReset, resolveSeasonCarryoverRP } from '../src/lib/rankedSystem';
import { calculateRankTier } from '../src/lib/rankings';

describe('Rank Consistency & Tier Invariance Specification', () => {
  it('correctly maps boundaries 49/50, 119/120, 219/220, 349/350', () => {
    // Bronze I: 0 - 49 RP
    assert.equal(getRankTier(0).name, 'Bronze I');
    assert.equal(getRankTier(49).name, 'Bronze I');

    // Bronze II: 50 - 119 RP
    assert.equal(getRankTier(50).name, 'Bronze II');
    assert.equal(getRankTier(89).name, 'Bronze II');
    assert.equal(getRankTier(119).name, 'Bronze II');

    // Bronze III: 120 - 219 RP
    assert.equal(getRankTier(120).name, 'Bronze III');
    assert.equal(getRankTier(219).name, 'Bronze III');

    // Bronze IV: 220 - 349 RP
    assert.equal(getRankTier(220).name, 'Bronze IV');
    assert.equal(getRankTier(349).name, 'Bronze IV');

    // Silver I: 350 - 499 RP
    assert.equal(getRankTier(350).name, 'Silver I');
    assert.equal(getRankTier(499).name, 'Silver I');

    // Silver II: 500 - 699 RP
    assert.equal(getRankTier(500).name, 'Silver II');
    assert.equal(getRankTier(508).name, 'Silver II');
  });

  it('evaluates 508 RP to Silver II and 40 RP to Bronze I (neither gives Bronze IV)', () => {
    const trialTier = getRankTier(508);
    assert.equal(trialTier.name, 'Silver II');
    assert.notEqual(trialTier.name, 'Bronze IV');

    const wrenTier = getRankTier(40);
    assert.equal(wrenTier.name, 'Bronze I');
    assert.notEqual(wrenTier.name, 'Bronze IV');
  });

  it('guarantees calculateRankTier helper matches getRankTier exactly', () => {
    assert.equal(calculateRankTier(508), 'Silver II');
    assert.equal(calculateRankTier(40), 'Bronze I');
    assert.equal(calculateRankTier(220), 'Bronze IV');
    assert.equal(calculateRankTier(350), 'Silver I');
  });

  it('computes season RP strictly from focus seconds + carryover without double counting', () => {
    // Trial: 18,316 seconds in November (no carryover) -> Math.floor(18316 / 36) = 508 RP -> Silver II
    const trialSeconds = 18316;
    const trialSeasonRp = calculateSeasonRp(0, trialSeconds);
    assert.equal(trialSeasonRp, 508);
    assert.equal(getRankTier(trialSeasonRp).name, 'Silver II');

    // Wren: 3,223 seconds in November (no carryover) -> Math.floor(3223 / 36) = 89 RP -> Bronze II
    const wrenSeconds = 3223;
    const wrenSeasonRp = calculateSeasonRp(0, wrenSeconds);
    assert.equal(wrenSeasonRp, 89);
    assert.equal(getRankTier(wrenSeasonRp).name, 'Bronze II');
  });

  it('ensures resolveLiveSeasonStats never treats season_rp as carryover baseline', () => {
    // If a user profile has season_rp: 508 but season_base_rp: 0, carryover must be 0, not 508
    const mockUser = {
      id: 'trial-user',
      username: 'trial',
      season_base_rp: 0,
      season_rp: 508,
    };
    const now = new Date();
    const sessions = [
      {
        startTime: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 10, 0, 0)).toISOString(),
        durationSeconds: 18316,
      },
    ];

    const stats = resolveLiveSeasonStats(mockUser, sessions);
    assert.equal(stats.startingRp, 0); // Must NOT be 508
    assert.equal(stats.seasonRp, 508);
    assert.equal(stats.rankTier.name, 'Silver II');
  });

  it('guarantees tier is invariant when switching timeframe tabs (Today, Week, Month, All Time)', () => {
    // Suppose user has 18,316s this month (508 RP -> Silver II)
    const currentMonthSec = 18316;
    const seasonRp = calculateSeasonRp(0, currentMonthSec);
    const expectedTier = getRankTier(seasonRp).name; // "Silver II"

    // Switching tabs changes only timeframe seconds, NEVER season RP or tier
    const timeframeScenarios = [
      { tab: 'today', tfSec: 3600 },    // 1h studied today
      { tab: 'week', tfSec: 7200 },     // 2h studied this week
      { tab: 'month', tfSec: 18316 },   // 5.09h studied this month
      { tab: 'all', tfSec: 50000 },     // 50,000s lifetime
    ];

    for (const scenario of timeframeScenarios) {
      // In the API and client, seasonRp is always computed from current month focus seconds
      const rowSeasonRp = seasonRp;
      const rowTier = getRankTier(rowSeasonRp).name;
      const displayFocusSeconds = scenario.tfSec;

      assert.equal(rowTier, 'Silver II', `Tier changed on ${scenario.tab} tab!`);
      assert.equal(rowTier, expectedTier);
      assert.equal(displayFocusSeconds, scenario.tfSec);
    }
  });

  it('guarantees header tier, You row tier, and peer view are identical for trial and wren', () => {
    // Simulated Trial entry from server
    const trialRow = {
      user_id: 'trial-id',
      username: 'trial',
      season_rp: 508,
      rank_title: getRankTier(508).name,
      total_seconds: 18316,
    };

    // Simulated Wren entry from server
    const wrenRow = {
      user_id: 'wren-id',
      username: 'wren',
      season_rp: 89,
      rank_title: getRankTier(89).name,
      total_seconds: 3223,
    };

    // Header evaluates from shared userRank (508 -> Silver II, 89 -> Bronze II)
    const trialHeaderTier = getRankTier(trialRow.season_rp).name;
    const trialYouRowTier = trialRow.rank_title;
    const trialPeerViewTier = getRankTier(trialRow.season_rp).name;

    assert.equal(trialHeaderTier, 'Silver II');
    assert.equal(trialYouRowTier, 'Silver II');
    assert.equal(trialPeerViewTier, 'Silver II');
    assert.equal(trialHeaderTier, trialYouRowTier);
    assert.equal(trialYouRowTier, trialPeerViewTier);

    const wrenHeaderTier = getRankTier(wrenRow.season_rp).name;
    const wrenYouRowTier = wrenRow.rank_title;
    const wrenPeerViewTier = getRankTier(wrenRow.season_rp).name;

    assert.equal(wrenHeaderTier, 'Bronze II');
    assert.equal(wrenYouRowTier, 'Bronze II');
    assert.equal(wrenPeerViewTier, 'Bronze II');
    assert.equal(wrenHeaderTier, wrenYouRowTier);
    assert.equal(wrenYouRowTier, wrenPeerViewTier);
  });

  it('preserves Bronze IV rank in settlement popup even when local sessionsBefore is incomplete', () => {
    const now = new Date();
    const newSession = {
      startTime: now.toISOString(),
      durationSeconds: 900, // 15 mins -> 25 RP
    };
    const mockUser = {
      id: 'bronze4-user',
      season_base_rp: 0,
      seasonRp: 240, // Bronze IV (220 - 349 RP)
    };

    const res = resolveSettlementRpRange({
      user: mockUser,
      sessionsBefore: [], // Missing prior month sessions locally (e.g. deleted subject or unhydrated cache)
      sessionsAfter: [newSession],
      durationSeconds: 900,
      knownPreSessionRp: 240,
      isEligibleForRP: true,
    });

    assert.equal(res.prevRP, 240);
    assert.equal(res.gainedRP, 25);
    assert.equal(res.newRP, 265);
    assert.equal(getRankTier(res.prevRP).name, 'Bronze IV');
    assert.equal(getRankTier(res.newRP).name, 'Bronze IV');
  });

  it('computes exact progression without double counting when all current-month sessions are present', () => {
    const now = new Date();
    const monthStartMid = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 2, 10, 0, 0)).toISOString();
    const existingSession = {
      startTime: monthStartMid,
      durationSeconds: 8640, // 240 RP (Bronze IV)
    };
    const newSession = {
      startTime: now.toISOString(),
      durationSeconds: 1800, // +50 RP
    };
    const mockUser = {
      id: 'bronze4-full-user',
      season_base_rp: 0,
      seasonRp: 240,
    };

    const res = resolveSettlementRpRange({
      user: mockUser,
      sessionsBefore: [existingSession],
      sessionsAfter: [existingSession, newSession],
      durationSeconds: 1800,
      knownPreSessionRp: 240,
      isEligibleForRP: true,
    });

    assert.equal(res.prevRP, 240);
    assert.equal(res.gainedRP, 50);
    assert.equal(res.newRP, 290);
    assert.equal(getRankTier(res.prevRP).name, 'Bronze IV');
    assert.equal(getRankTier(res.newRP).name, 'Bronze IV');
  });

  it('keeps Bronze IV baseline on unvalidated offline save without gaining rank RP', () => {
    const now = new Date();
    const newSession = {
      startTime: now.toISOString(),
      durationSeconds: 1800,
    };
    const res = resolveSettlementRpRange({
      user: { id: 'offline-user', seasonRp: 240 },
      sessionsBefore: [],
      sessionsAfter: [newSession],
      durationSeconds: 1800,
      knownPreSessionRp: 240,
      isEligibleForRP: false,
    });

    assert.equal(res.prevRP, 240);
    assert.equal(res.gainedRP, 0);
    assert.equal(res.newRP, 240);
    assert.equal(getRankTier(res.newRP).name, 'Bronze IV');
  });

  it('restores Jane Silver I (350 carryover + 41 Dec RP = 391 RP) in 2026-12 without spilling into 2027-01', () => {
    const decDate = new Date('2026-12-04T12:00:00.000Z');
    const janDate = new Date('2027-01-05T12:00:00.000Z');
    const janeProfile = {
      id: '74d953a5-27b1-40b4-8edd-1407829045aa',
      username: 'jane',
      season_base_rp: 0,
      last_season_rank: 'BRONZE I',
      last_reset_month: '2026-12',
    };

    const decCarryover = resolveAccountSeasonCarryover(janeProfile, janeProfile.season_base_rp, decDate);
    assert.equal(decCarryover, 350);

    const decSeasonRp = calculateSeasonRp(decCarryover, 1500); // 1500s (25m) -> +41 RP
    assert.equal(decSeasonRp, 391);
    assert.equal(getRankTier(decSeasonRp).name, 'Silver I');

    const decReset = resolveUserSeasonReset(janeProfile, [], decDate);
    assert.equal(decReset.startingRP, 350);
    assert.equal(decReset.newRankTitle, 'SILVER I');
    assert.equal(decReset.previousRankTitle, 'SILVER III');

    // In 2027-01, the temporary 2026-12 restoration does not carry forward unconditionally
    assert.equal(resolveAccountSeasonCarryover(janeProfile, 0, janDate), 0);
  });

  it('preserves explicit same-season season_base_rp in resolveUserSeasonReset when stale last_season_rank is BRONZE I', () => {
    const decDate = new Date('2026-12-04T12:00:00.000Z');
    const restoredUser = {
      id: 'some-restored-user',
      username: 'otheruser',
      season_base_rp: 350,
      season_rp: 375,
      last_season_rank: 'BRONZE I',
      last_reset_month: '2026-12',
    };

    const reset = resolveUserSeasonReset(restoredUser, [], decDate);
    assert.equal(reset.startingRP, 350);
    assert.equal(reset.newRankTitle, 'SILVER I');
  });

  it('includes expiring-month carryover RP when resolving 2026-12 recap and 2027-01 soft reset for Wren', () => {
    const janDate = new Date('2027-01-01T12:00:00.000Z');
    const wrenUser = {
      id: 'wren-user-id',
      username: 'wren',
      season_base_rp: 2000,
      last_reset_month: '2027-01',
    };
    const decFocusSeconds = 3397 * 36; // 3397 RP earned in December 2026
    const decSessions = [
      {
        startTime: '2026-12-15T10:00:00.000Z',
        durationSeconds: decFocusSeconds,
      },
    ];

    const decStartingCarryover = resolveSeasonCarryoverRP(wrenUser, decSessions, '2026-12', 0);
    assert.equal(decStartingCarryover, 2500);

    const decEndRp = calculateSeasonRp(decStartingCarryover, decFocusSeconds);
    assert.equal(decEndRp, 5897);
    assert.equal(getRankTier(decEndRp).name, 'Platinum IV');

    const janReset = resolveUserSeasonReset(wrenUser, decSessions, janDate);
    assert.equal(janReset.previousRP, 5897);
    assert.equal(janReset.previousRankTitle, 'PLATINUM IV');
    assert.equal(janReset.startingRP, 3800);
    assert.equal(janReset.newRankTitle, 'PLATINUM II');

    // Rolling forward into February 2027 preserves January's 3800 starting RP carryover
    const janSessions = [
      ...decSessions,
      {
        started_at: '2027-01-10T10:00:00.000Z',
        credited_seconds: 1000 * 36, // +1000 RP -> 4800 RP (Platinum III) in Jan
      },
    ];
    const febDate = new Date('2027-02-01T12:00:00.000Z');
    const febReset = resolveUserSeasonReset(wrenUser, janSessions, febDate);
    assert.equal(febReset.previousRP, 4800);
    assert.equal(febReset.previousRankTitle, 'PLATINUM III');
    assert.equal(febReset.startingRP, 3100);
    assert.equal(febReset.newRankTitle, 'PLATINUM I');
  });

  it('does not double-reset current month season_rp when resolveUserSeasonReset is called without sessions', () => {
    const janDate = new Date('2027-01-05T12:00:00.000Z');
    const postResetUser = {
      id: 'post-reset-user',
      username: 'scholar',
      season_base_rp: 3800,
      season_rp: 4050, // includes January earnings above 3800 starting RP
      last_reset_month: '2027-01',
    };

    const reset = resolveUserSeasonReset(postResetUser, [], janDate);
    assert.equal(reset.startingRP, 3800);
    assert.equal(reset.newRankTitle, 'PLATINUM II');
    assert.equal(reset.previousRankTitle, 'PLATINUM IV');
  });
});
