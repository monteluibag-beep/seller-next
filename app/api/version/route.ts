import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET() {
  // NEXT_PUBLIC_BUILD_ID next.config.ts'de build zamanında sabitlenir
  const buildId = process.env.NEXT_PUBLIC_BUILD_ID || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || 'dev';
  return NextResponse.json({ buildId });
}
