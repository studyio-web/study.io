import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9',
    buildCode: 6,
    minRequiredVersion: '2.9',
    minRequiredBuild: 6,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9 Required Update',
    message: 'Study.io v2.9 keeps Ultra Strict Mode app blocking and your timer notification running reliably in the background even after closing the app, alongside full Offline Mode.',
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
