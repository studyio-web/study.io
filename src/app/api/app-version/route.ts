import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.14',
    buildCode: 20,
    minRequiredVersion: '2.9.14',
    minRequiredBuild: 20,
    releaseDate: '2026-12-12',
    title: 'Study.io v2.9.14 Required Update',
    message: 'Study.io v2.9.14 adds 7-day free trial autopay for Pro, removes the 12-hour idle check popup, and polishes the Settings & Premium experience.',
    downloadUrl: LATEST_APK_CDN_URL,
    directApkUrl: LATEST_APK_CDN_URL,
    apkSize: '34 MB',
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
