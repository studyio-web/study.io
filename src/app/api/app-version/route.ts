import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.10',
    buildCode: 16,
    minRequiredVersion: '2.9.10',
    minRequiredBuild: 16,
    releaseDate: '2026-12-07',
    title: 'Study.io v2.9.10 Required Update',
    message: 'Study.io v2.9.10 bundles all rank icons & avatars locally for full offline use, keeps the full UI cached offline, and syncs offline data safely when back online.',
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
