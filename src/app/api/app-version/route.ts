import { NextResponse } from 'next/server';
import { LATEST_APK_CDN_URL } from '@/lib/apkDownload';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: '2.9.11',
    buildCode: 17,
    minRequiredVersion: '2.9.11',
    minRequiredBuild: 17,
    releaseDate: '2026-12-07',
    title: 'Study.io v2.9.11 Required Update',
    message: 'Study.io v2.9.11 fixes UPI app selection & payment intent launching, improves Razorpay modal spacing, removes cross-device timer sync conflicts, and preserves all offline data cleanly.',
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
