import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.12',
    buildCode: 18,
    minRequiredVersion: '2.9.12',
    minRequiredBuild: 18,
    releaseDate: '2026-12-09',
    title: 'Study.io v2.9.12 Required Update',
    message: 'Study.io v2.9.12 introduces the redesigned onboarding with Focus/Subject mode selection, automatic Google sign-in return, sub-second profile saving, and stricter account verification.',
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
