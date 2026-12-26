import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET() {
  const buildId =
    process.env.VERCEL_DEPLOYMENT_ID?.slice(0, 12) ||
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ||
    process.env.NEXT_PUBLIC_BUILD_ID ||
    'dev';
  return NextResponse.json({ buildId, debug: { dep: !!process.env.VERCEL_DEPLOYMENT_ID, sha: !!process.env.VERCEL_GIT_COMMIT_SHA, pub: process.env.NEXT_PUBLIC_BUILD_ID?.slice(0,6) } });
}
