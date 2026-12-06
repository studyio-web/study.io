import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.5',
    buildCode: 11,
    minRequiredVersion: '2.9.5',
    minRequiredBuild: 11,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.5 Required Update',
    message: 'Study.io v2.9.5 fixes background foreground-service re-anchoring, checks muted notification channels & background restrictions, and explicitly guides Vivo/OEM users through Autostart & High Background Power permissions.',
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
