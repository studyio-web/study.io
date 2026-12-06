import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.4',
    buildCode: 10,
    minRequiredVersion: '2.9.4',
    minRequiredBuild: 10,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.4 Required Update',
    message: 'Study.io v2.9.4 eliminates 60-second background wakeup alarms that caused Vivo/Funtouch OS & OEM power managers to kill the live timer notification after 3-5 minutes, and fixes the Alarm Setup modal scroll.',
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
