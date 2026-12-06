import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.8',
    buildCode: 14,
    minRequiredVersion: '2.9.8',
    minRequiredBuild: 14,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.8 Required Update',
    message: 'Study.io v2.9.8 restores the classic clean timer notification layout while keeping background foreground-service stability and direct OS permission prompts.',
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
