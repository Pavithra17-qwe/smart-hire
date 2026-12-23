'use client';

/**
 * FaceMatchCheck
 * Compares the candidate's uploaded photo (candidatePhoto, saved from Candidate Evaluation)
 * with frames taken from the AI interview recording, entirely in the browser.
 *
 * Needs:
 *   npm i @vladmandic/face-api
 *   Model files copied to /public/models (see MODEL_URL below):
 *     ssd_mobilenetv1_model-weights_manifest.json, ssd_mobilenetv1_model.bin
 *     face_landmark_68_model-weights_manifest.json, face_landmark_68_model.bin
 *     face_recognition_model-weights_manifest.json, face_recognition_model.bin
 *   The recording bucket must allow CORS GET from the app's origin (frames are read from the video).
 *
 * The result is saved on the candidate as `faceMatch` so it shows again on reload.
 */

import React, { useState } from 'react';
import { doc, updateDoc, Timestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { ScanFace, Loader2, AlertCircle } from 'lucide-react';

const MODEL_URL = '/models';

// face-api descriptor distance: lower = more alike. 0.6 is the library's usual cut-off.
const MATCH_MAX_DISTANCE = 0.5;   // at or below → Match
const NO_MATCH_MIN_DISTANCE = 0.6;   // above → No match; in between → Uncertain
const FRAMES_PER_RECORDING = 6;
const MAX_RECORDINGS = 3;

type FaceMatchStatus = 'match' | 'no_match' | 'uncertain' | 'no_face_in_photo' | 'no_face_in_video';

export type FaceMatchResult = {
    status: FaceMatchStatus;
    medianDistance: number | null;
    bestDistance: number | null;
    framesChecked: number;
    framesWithFace: number;
    checkedAt: any;
    checkedByName: string;
    checkedByEmail: string;
};

// Load the library and models once per page
let faceapiPromise: Promise<any> | null = null;
function loadFaceApi() {
    if (!faceapiPromise) {
        faceapiPromise = (async () => {
            const faceapi: any = await import('@vladmandic/face-api/dist/face-api.esm.js');
            await faceapi.tf.ready();
            await Promise.all([
                faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
                faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
                faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
            ]);
            return faceapi;
        })().catch(err => { faceapiPromise = null; throw err; });
    }
    return faceapiPromise;
}

const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not read the uploaded photo.'));
        img.src = src;
    });

const once = (el: HTMLMediaElement, event: string, timeoutMs = 15000) =>
    new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for the recording (${event}).`)); }, timeoutMs);
        const ok = () => { cleanup(); resolve(); };
        const bad = () => { cleanup(); reject(new Error('The recording could not be loaded.')); };
        const cleanup = () => { clearTimeout(t); el.removeEventListener(event, ok); el.removeEventListener('error', bad); };
        el.addEventListener(event, ok);
        el.addEventListener('error', bad);
    });

async function openVideo(url: string): Promise<HTMLVideoElement> {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous';   // required to read frames; the bucket must send CORS headers
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    await once(v, 'loadeddata');
    // Browser-recorded WebM often reports duration = Infinity until you seek to the end
    if (!Number.isFinite(v.duration)) {
        v.currentTime = 1e7;
        await once(v, 'seeked').catch(() => { });
        v.currentTime = 0;
        await once(v, 'seeked').catch(() => { });
    }
    return v;
}

const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const STATUS_UI: Record<FaceMatchStatus, { label: string; bg: string; border: string; color: string; note: string }> = {
    match: { label: '✓ Face Match', bg: '#ECFDF5', border: '#6EE7B7', color: '#065F46', note: 'The person in the interview recording matches the uploaded photo.' },
    no_match: { label: '✕ Face Does Not Match', bg: '#FEF2F2', border: '#FECACA', color: '#991B1B', note: 'The person in the interview recording does not appear to match the uploaded photo. Review the recording before deciding.' },
    uncertain: { label: '⚠ Uncertain', bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', note: 'The result is borderline. Compare the photo with the recording manually.' },
    no_face_in_photo: { label: '⚠ No Face in Photo', bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', note: 'No face was found in the uploaded photo. Upload a clear, front-facing photo and run the check again.' },
    no_face_in_video: { label: '⚠ No Face in Recording', bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', note: 'No face was found in the sampled frames of the recording. Review the recording manually.' },
};

const FaceMatchCheck: React.FC<{
    candidate: any;
    role: string | null;
    user: any;
    recordingRefs: string[];   // same references the "Watch Recording" button uses
}> = ({ candidate, role, user, recordingRefs }) => {
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState('');
    const [err, setErr] = useState('');

    const photo = candidate?.candidatePhoto as { type: string; data: string } | undefined;
    const saved = candidate?.faceMatch as FaceMatchResult | undefined;
    const refs = Array.from(new Set(recordingRefs.filter(Boolean))).slice(0, MAX_RECORDINGS);
    const isHR = role === 'hr';
    const photoSrc = photo?.data ? `data:${photo.type || 'image/jpeg'};base64,${photo.data}` : '';

    const signUrl = async (videoRef: string) => {
        const idToken = await user?.getIdToken?.();
        const res = await fetch('/api/interview/sign-view', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
            body: JSON.stringify({ videoRef }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) throw new Error(data.error || 'Could not open the recording.');
        return data.url as string;
    };

    const runCheck = async () => {
        setRunning(true); setErr('');
        try {
            setProgress('Loading face models…');
            const faceapi = await loadFaceApi();

            setProgress('Reading the uploaded photo…');
            const img = await loadImage(photoSrc);
            const ref = await faceapi.detectSingleFace(img).withFaceLandmarks().withFaceDescriptor();

            let result: Omit<FaceMatchResult, 'checkedAt' | 'checkedByName' | 'checkedByEmail'>;

            if (!ref) {
                result = { status: 'no_face_in_photo', medianDistance: null, bestDistance: null, framesChecked: 0, framesWithFace: 0 };
            } else {
                const distances: number[] = [];
                let framesChecked = 0;

                for (let r = 0; r < refs.length; r++) {
                    setProgress(`Opening recording ${r + 1} of ${refs.length}…`);
                    const video = await openVideo(await signUrl(refs[r]));
                    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;

                    for (let i = 0; i < FRAMES_PER_RECORDING; i++) {
                        const t = dur * (0.05 + (0.9 * i) / Math.max(1, FRAMES_PER_RECORDING - 1));
                        setProgress(`Checking recording ${r + 1} of ${refs.length} — frame ${i + 1} of ${FRAMES_PER_RECORDING}…`);
                        video.currentTime = Math.min(t, Math.max(0, dur - 0.1));
                        await once(video, 'seeked').catch(() => { });
                        framesChecked++;
                        let det: any;
                        try {
                            det = await faceapi.detectSingleFace(video).withFaceLandmarks().withFaceDescriptor();
                        } catch (e: any) {
                            if (e?.name === 'SecurityError' || /tainted|cross-origin/i.test(String(e?.message))) {
                                throw new Error('The browser blocked reading frames from the recording. Allow CORS GET from this site on the recording storage bucket, then try again.');
                            }
                            throw e;
                        }
                        if (det) distances.push(faceapi.euclideanDistance(ref.descriptor, det.descriptor));
                    }
                    video.removeAttribute('src'); video.load();
                }

                if (!distances.length) {
                    result = { status: 'no_face_in_video', medianDistance: null, bestDistance: null, framesChecked, framesWithFace: 0 };
                } else {
                    const med = median(distances);
                    result = {
                        status: med <= MATCH_MAX_DISTANCE ? 'match' : med > NO_MATCH_MIN_DISTANCE ? 'no_match' : 'uncertain',
                        medianDistance: Number(med.toFixed(3)),
                        bestDistance: Number(Math.min(...distances).toFixed(3)),
                        framesChecked,
                        framesWithFace: distances.length,
                    };
                }
            }

            setProgress('Saving result…');
            await updateDoc(doc(db, 'candidates', candidate.id), {
                faceMatch: {
                    ...result,
                    checkedAt: Timestamp.now(),
                    checkedByName: user?.displayName || user?.email || '',
                    checkedByEmail: user?.email || '',
                },
                lastUpdated: Timestamp.now(),
            });
        } catch (e: any) {
            console.error('[FaceMatchCheck]', e);
            setErr(e?.message || 'The face check could not be completed.');
        } finally {
            setRunning(false); setProgress('');
        }
    };

    const ui = saved?.status ? STATUS_UI[saved.status] : null;
    const score = saved?.medianDistance != null ? Math.max(0, Math.round((1 - saved.medianDistance) * 100)) : null;
    const checkedAt = saved?.checkedAt?.seconds
        ? new Date(saved.checkedAt.seconds * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '';

    return (
        <div style={{ margin: '0 16px 14px', border: '1px solid #E5E7EB', borderRadius: '10px', padding: '12px 14px', background: 'white', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', fontWeight: 700, color: '#111827' }}>
                    <ScanFace className="h-4 w-4" style={{ color: '#6D28D9' }} /> Identity Check — Photo vs Interview Recording
                </span>
                {isHR && photoSrc && refs.length > 0 && (
                    <button
                        onClick={runCheck}
                        disabled={running}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 600, padding: '6px 14px', background: running ? '#C4B5FD' : '#7C3AED', color: 'white', border: 'none', borderRadius: '8px', cursor: running ? 'not-allowed' : 'pointer' }}
                    >
                        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanFace className="h-4 w-4" />}
                        {running ? 'Checking…' : saved ? 'Run Again' : 'Verify Identity'}
                    </button>
                )}
            </div>

            {!photoSrc && (
                <p style={{ fontSize: '12px', color: '#9CA3AF', margin: 0 }}>
                    No candidate photo uploaded. Add one via Edit Professional Background to enable this check.
                </p>
            )}
            {photoSrc && refs.length === 0 && (
                <p style={{ fontSize: '12px', color: '#9CA3AF', margin: 0 }}>No interview recording is available to compare with.</p>
            )}

            {running && progress && <p style={{ fontSize: '12px', color: '#6B7280', margin: 0 }}>⏳ {progress}</p>}
            {err && <p style={{ fontSize: '12px', color: '#DC2626', margin: 0, display: 'flex', alignItems: 'center', gap: '4px' }}><AlertCircle className="h-3 w-3" />{err}</p>}

            {ui && !running && (
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', background: ui.bg, border: `1px solid ${ui.border}`, borderRadius: '8px', padding: '10px 12px' }}>
                    {photoSrc && <img src={photoSrc} alt="Candidate photo" style={{ width: '48px', height: '48px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0, border: '2px solid white' }} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontSize: '13px', fontWeight: 700, color: ui.color, margin: '0 0 2px' }}>
                            {ui.label}{score != null ? ` · ${score}% similarity` : ''}
                        </p>
                        <p style={{ fontSize: '12px', color: '#374151', margin: 0 }}>{ui.note}</p>
                        <p style={{ fontSize: '11px', color: '#6B7280', margin: '4px 0 0' }}>
                            Face found in {saved!.framesWithFace} of {saved!.framesChecked} frames checked
                            {checkedAt ? ` · Checked ${checkedAt}` : ''}{saved!.checkedByName ? ` by ${saved!.checkedByName}` : ''}
                        </p>
                    </div>
                </div>
            )}

            {photoSrc && refs.length > 0 && !saved && !running && !err && (
                <p style={{ fontSize: '12px', color: '#6B7280', margin: 0 }}>
                    {isHR ? 'Click Verify Identity to compare the uploaded photo with the interview recording.' : 'The identity check has not been run yet.'}
                </p>
            )}

            <p style={{ fontSize: '11px', color: '#9CA3AF', margin: 0 }}>
                Automated face comparison can be wrong (lighting, camera angle, glasses). Use it as a signal and confirm by watching the recording.
            </p>
        </div>
    );
};

export default FaceMatchCheck;