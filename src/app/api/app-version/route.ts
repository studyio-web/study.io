import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.7',
    buildCode: 4,
    minRequiredVersion: '2.7',
    minRequiredBuild: 4,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.7 Required Update',
    message: 'Study.io v2.7 introduces full Offline Mode — keep studying with Stopwatch, Pomodoro, or Countdown even without internet, and your sessions will sync automatically when you reconnect. Includes streak & late-night grace fixes and a 75% smaller app.',
    downloadUrl: LATEST_APK_CDN_URL,
    directApkUrl: LATEST_APK_CDN_URL,
    apkSize: '25 MB',
    mandatory: true,
  };

  return NextResponse.json(versionData, {
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
    },
  });
}
