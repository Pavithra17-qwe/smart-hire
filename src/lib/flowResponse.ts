import { NextResponse } from 'next/server';
import { FlowError } from '@/lib/ctcNegotiation';

/** Turns an error thrown in an offer-approval route into a JSON response. */
export function flowErrorResponse(tag: string, err: unknown) {
  if (err instanceof FlowError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error(`[${tag}] failed:`, err);
  return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
}
