import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.7',
    buildCode: 13,
    minRequiredVersion: '2.9.7',
    minRequiredBuild: 13,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.7 Required Update',
    message: 'Study.io v2.9.7 refines the Android timer notification into a seamless adaptive layout with clean tabular sans-serif digits, zero duplicate headers, and direct OS permission prompts.',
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
