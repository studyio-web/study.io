import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.6',
    buildCode: 3,
    minRequiredVersion: '2.6',
    minRequiredBuild: 3,
    releaseDate: '2026-12-04',
    title: 'Study.io v2.6 Required Update',
    message: 'A required update is available with mobile login persistence, Pomodoro save reliability, faster Rooms loading, and rank accuracy fixes. Please update to continue using Study.io.',
    downloadUrl: LATEST_APK_CDN_URL,
    directApkUrl: LATEST_APK_CDN_URL,
    apkSize: '106 MB',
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
