import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL, WEBSITE_APK_DOWNLOAD_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.19',
    buildCode: 25,
    minRequiredVersion: '2.9.19',
    minRequiredBuild: 25,
    releaseDate: '2026-12-22',
    title: 'This version is no longer available',
    message: 'This version is no longer available. Please download the latest version (v2.9.19) to continue using study.io.',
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
