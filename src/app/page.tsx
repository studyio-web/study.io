import React from 'react';
import { headers } from 'next/headers';
import { HomeClient } from '../components/HomeClient';

export default async function Home() {
  const reqHeaders = await headers();
  const ua = reqHeaders.get('user-agent') || '';
  const initialIsNativeApp = /StudyIoNativeApp/i.test(ua);

  return <HomeClient initialIsNativeApp={initialIsNativeApp} />;
}
