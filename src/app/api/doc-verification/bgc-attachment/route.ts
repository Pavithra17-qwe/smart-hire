import { NextRequest, NextResponse } from 'next/server';
import { PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { b2Client, B2_BUCKET } from '@/lib/b2';
import { MAX_DOC_BYTES, ALLOWED_DOC_TYPES } from '@/lib/documentRequirements';

export const runtime = 'nodejs';

/**
 * HR uploads proof for a background-check item (e.g. a reference check form).
 *   action "start"    → returns a short-lived upload URL (browser PUTs the file to storage)
 *   action "complete" → confirms the file is in storage and records it on the candidate
 *   action "view"     → short-lived link to open or download a file that was recorded here
 *   action "remove"   → removes a recorded file from the candidate and deletes it from storage
 * Files are stored under the candidate's own folder and listed in `bgcAttachments.<category>`.
 */

const CATEGORY_RE = /^[a-zA-Z0-9_-]{1,40}$/;

export async function POST(req: NextRequest) {
    // ── Auth: HR / Admin only ──
    let uid = '';
    let email = '';
    try {
        const idToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const decoded = await adminAuth.verifyIdToken(idToken);
        uid = decoded.uid; email = decoded.email || '';
    } catch {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userSnap = await adminDb.collection('users').doc(uid).get();
    const role = userSnap.data()?.role;
    if (role !== 'hr' && role !== 'admin') return NextResponse.json({ error: 'Only HR or Admin can upload verification files.' }, { status: 403 });
    const byName = userSnap.data()?.displayName || userSnap.data()?.name || email || 'HR';

    const body = await req.json().catch(() => ({} as any));
    const { action, candidateId, category } = body || {};
    if (!candidateId || typeof candidateId !== 'string') return NextResponse.json({ error: 'Missing candidate.' }, { status: 400 });
    if (!CATEGORY_RE.test(String(category || ''))) return NextResponse.json({ error: 'Invalid verification type.' }, { status: 400 });

    const candRef = adminDb.collection('candidates').doc(candidateId);
    const cand = await candRef.get();
    if (!cand.exists) return NextResponse.json({ error: 'Candidate not found.' }, { status: 404 });

    const prefix = `candidate_documents/${candidateId}/bgc_${category}_`;

    try {
        if (action === 'start') {
            const { fileName, contentType, size } = body;
            if (!ALLOWED_DOC_TYPES.includes(contentType))
                return NextResponse.json({ error: 'Only PDF, JPG or PNG files are allowed.' }, { status: 400 });
            if (!Number.isFinite(Number(size)) || Number(size) <= 0 || Number(size) > MAX_DOC_BYTES)
                return NextResponse.json({ error: 'File must be 5 MB or smaller.' }, { status: 400 });

            const safe = String(fileName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
            const path = `${prefix}${Date.now()}_${safe}`;
            const uploadUrl = await getSignedUrl(b2Client, new PutObjectCommand({ Bucket: B2_BUCKET, Key: path, ContentType: contentType }), { expiresIn: 600 });
            return NextResponse.json({ uploadUrl, path, requiredHeaders: { 'Content-Type': contentType } });
        }

        if (action === 'complete') {
            const { path, fileName } = body;
            if (typeof path !== 'string' || !path.startsWith(prefix))
                return NextResponse.json({ error: 'Invalid file.' }, { status: 400 });

            let info;
            try {
                info = await b2Client.send(new HeadObjectCommand({ Bucket: B2_BUCKET, Key: path }));
            } catch (err: any) {
                if (err?.name === 'NotFound' || err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404)
                    return NextResponse.json({ error: 'The file did not finish uploading. Please try again.' }, { status: 400 });
                throw err;
            }
            const size = Number(info.ContentLength || 0);
            const contentType = info.ContentType || '';
            if (size <= 0 || size > MAX_DOC_BYTES || !ALLOWED_DOC_TYPES.includes(contentType))
                return NextResponse.json({ error: 'Invalid file. Please upload a PDF, JPG or PNG up to 5 MB.' }, { status: 400 });

            const entry = {
                path, name: String(fileName || 'file').slice(0, 120), size, contentType,
                uploadedAt: Timestamp.now(), uploadedByName: byName, uploadedByEmail: email,
            };
            await candRef.update({
                [`bgcAttachments.${category}`]: FieldValue.arrayUnion(entry),
                lastUpdated: FieldValue.serverTimestamp(),
            });
            await adminDb.collection('candidate_history').add({
                candidateId, stage: 'Background Check', action: 'bgc-attachment', status: 'File Uploaded',
                feedback: `${entry.name} uploaded for ${category} verification.`,
                updatedBy: uid, updatedByName: byName, updatedByRole: role, updatedAt: FieldValue.serverTimestamp(),
            });
            return NextResponse.json({ ok: true });
        }

        if (action === 'view') {
            const { path, mode } = body;
            const saved: any[] = cand.data()?.bgcAttachments?.[category] || [];
            const file = saved.find(a => a?.path === path);
            if (typeof path !== 'string' || !path.startsWith(prefix) || !file)
                return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
            const safeName = String(file.name || 'document').replace(/["\r\n]/g, '');
            const url = await getSignedUrl(b2Client, new GetObjectCommand({
                Bucket: B2_BUCKET,
                Key: path,
                ResponseContentType: file.contentType || undefined,
                ResponseContentDisposition: `${mode === 'attachment' ? 'attachment' : 'inline'}; filename="${safeName}"`,
            }), { expiresIn: 300 });
            return NextResponse.json({ url });
        }

        if (action === 'remove') {
            const { path } = body;
            const saved: any[] = cand.data()?.bgcAttachments?.[category] || [];
            const file = saved.find(a => a?.path === path);
            if (typeof path !== 'string' || !path.startsWith(prefix) || !file)
                return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
            await candRef.update({
                [`bgcAttachments.${category}`]: saved.filter(a => a?.path !== path),
                lastUpdated: FieldValue.serverTimestamp(),
            });
            // Best effort: the record is already gone, so a storage hiccup shouldn't fail the request
            await b2Client.send(new DeleteObjectCommand({ Bucket: B2_BUCKET, Key: path })).catch(() => null);
            await adminDb.collection('candidate_history').add({
                candidateId, stage: 'Background Check', action: 'bgc-attachment', status: 'File Removed',
                feedback: `${file.name || 'File'} removed from ${category} verification.`,
                updatedBy: uid, updatedByName: byName, updatedByRole: role, updatedAt: FieldValue.serverTimestamp(),
            });
            return NextResponse.json({ ok: true });
        }

        return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    } catch (e) {
        console.error('[doc-verification/bgc-attachment]', e);
        return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 500 });
    }
}