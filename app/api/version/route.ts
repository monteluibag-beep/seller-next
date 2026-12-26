import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET() {
  // Her deployment'ta farklı olan SHA — client bundle'daki NEXT_PUBLIC_BUILD_ID ile karşılaştırılır
  const buildId = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || process.env.NEXT_PUBLIC_BUILD_ID || 'dev';
  return NextResponse.json({ buildId });
}
