import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.2',
    buildCode: 8,
    minRequiredVersion: '2.9.2',
    minRequiredBuild: 8,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.2 Required Update',
    message: 'Study.io v2.9.2 eliminates background wake-lock & alarm throttling so Android OEM battery managers stop killing your live timer notification and Ultra Strict Mode after a few minutes.',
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
