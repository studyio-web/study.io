import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.16',
    buildCode: 22,
    minRequiredVersion: '2.9.16',
    minRequiredBuild: 22,
    releaseDate: '2026-12-21',
    title: 'This version is no longer available',
    message: 'This version is no longer available. Please download the latest version (v2.9.16) to continue using study.io.',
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
