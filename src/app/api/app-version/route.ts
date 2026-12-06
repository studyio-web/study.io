import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.3',
    buildCode: 9,
    minRequiredVersion: '2.9.3',
    minRequiredBuild: 9,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.3 Required Update',
    message: 'Study.io v2.9.3 fixes background foreground-service notification drops and adds a built-in Offline Focus Mode so the timer and session sync work offline anytime.',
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
