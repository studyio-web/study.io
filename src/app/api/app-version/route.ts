import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.6',
    buildCode: 12,
    minRequiredVersion: '2.9.6',
    minRequiredBuild: 12,
    releaseDate: '2026-12-06',
    title: 'Study.io v2.9.6 Required Update',
    message: 'Study.io v2.9.6 introduces the redesigned Study.io Chrono HUD timer notification with dark obsidian card styling, status pills, monospace tabular readout, and live countdown progress bar.',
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
