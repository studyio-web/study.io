import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.13',
    buildCode: 19,
    minRequiredVersion: '2.9.13',
    minRequiredBuild: 19,
    releaseDate: '2026-12-10',
    title: 'Study.io v2.9.13 Required Update',
    message: 'Study.io v2.9.13 removes the Strict Mode heads-up notification, fixes single-tap phone login, eliminates startup website flash, and polishes the fullscreen focus timer.',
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
