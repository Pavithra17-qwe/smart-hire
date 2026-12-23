// Display status for the Offer Stage. `offerStatus` stays "Locked" until every approval is in,
// so while the approval is running the status comes from `offerApproval` (same steps as the Offer Stage card).
export function getOfferDisplayStatus(candidate: any): string {
    const raw = candidate?.offerStatus || 'Pending';
    const oa = candidate?.offerApproval;
    if (!oa?.status || (candidate?.offerStatus || 'Locked') !== 'Locked') return raw;
    if (oa.status === 'Rejected') return oa.candidate?.decision === 'Rejected' ? 'Offer Declined' : 'Rejected';
    if (oa.status !== 'Pending') return raw;
    if (oa.avp?.decision !== 'Approved') return 'Awaiting AVP';
    if (oa.stage === 'negotiation') return 'In Negotiation';
    if (oa.bh?.email || oa.candidate?.decision === 'Approved') return 'Awaiting Business Head';
    return oa.candidate ? 'Awaiting Candidate' : 'CTC Not Sent';
}

/** Filter options, in workflow order */
export const OFFER_DISPLAY_STATUSES = [
    'Locked', 'Awaiting AVP', 'CTC Not Sent', 'Awaiting Candidate', 'In Negotiation', 'Awaiting Business Head',
    'Pending', 'Released', 'Accepted', 'Offer Declined', 'Rejected', 'On Hold',
];