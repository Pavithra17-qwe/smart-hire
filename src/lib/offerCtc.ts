// src/lib/offerCtc.ts
// CTC helpers shared by the Offer Stage UI and the offer-approval API routes (no server-only imports).

/** "12 LPA", "12", "12,00,000" or "₹12,00,000" → 12 (lakhs per annum). null when it is not a single clear amount. */
export function parseLpa(value: unknown): number | null {
    const s = String(value ?? '').toLowerCase().replace(/₹|rs\.?|inr|lpa|per annum|p\.a\.?|,|\s/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    const lakhs = n >= 1000 ? n / 100000 : n; // 1200000 → 12
    return lakhs > 0 && lakhs < 1000 ? lakhs : null;
}

/** Fixed + Variable may not be more than the CTC. Amounts that are not plain numbers (e.g. "10%") are not checked. */
export function splitError(ctc: unknown, fixed: unknown, variable: unknown): string {
    const total = parseLpa(ctc);
    const sum = (parseLpa(fixed) ?? 0) + (parseLpa(variable) ?? 0);
    return total !== null && sum > total + 0.001 ? `Fixed and Variable add up to ${formatLpa(sum)}, which is more than the proposed CTC.` : '';
}

/** 12.5 → "12.5 LPA" (same format as the Release Offer form) */
export const formatLpa = (lakhs: number) => `${Number(lakhs.toFixed(2))} LPA`;