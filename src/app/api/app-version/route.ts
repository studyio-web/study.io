import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.1',
    buildCode: 7,
    minRequiredVersion: '2.9.1',
    minRequiredBuild: 7,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.1 Required Update',
    message: 'Study.io v2.9.1 isolates the background timer and Ultra Strict app blocker into a dedicated system process so your timer notification stays visible even after closing the app from Recents.',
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
