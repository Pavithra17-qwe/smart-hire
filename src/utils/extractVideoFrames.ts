// utils/extractVideoFrames.ts
// Handles: Infinity duration, concatenated WebM segments, stuck seeks.
// Returns base64 JPEG strings (no data: prefix), downscaled to keep the request small.

export async function extractFramesFromBlob(
  videoBlob: Blob,
  frameCount: number = 8,
  fallbackDurationSec: number = 0, // pass sum of per-question timings
): Promise<string[]> {
  const url = URL.createObjectURL(videoBlob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  // Resolves when `setup` calls done(); rejects on timeout.
  const waitFor = (setup: (done: () => void) => void, ms: number) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), ms);
      setup(() => { clearTimeout(t); resolve(); });
    });

  const cleanup = () => {
    try { URL.revokeObjectURL(url); } catch (_) {}
    video.onloadedmetadata = null;
    video.onseeked = null;
    video.ontimeupdate = null;
    video.removeAttribute('src');
    video.load();
  };

  try {
    // 1. Wait for metadata (fail fast if the file can't be decoded at all)
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('metadata timeout')), 10_000);
      video.onloadedmetadata = () => { clearTimeout(t); resolve(); };
      video.onerror = () => { clearTimeout(t); reject(new Error('video decode error')); };
    });

    // 2. Resolve a usable duration
    if (!isFinite(video.duration)) {
      try {
        // Seeking far forces the browser to scan the file and compute the real duration
        await waitFor(done => {
          video.ontimeupdate = () => { video.ontimeupdate = null; done(); };
          video.currentTime = 1e101;
        }, 8_000);
      } catch (_) { /* use fallback below */ }
    }

    const duration =
      isFinite(video.duration) && video.duration > 0.3
        ? video.duration
        : fallbackDurationSec;

    if (!duration || !video.videoWidth || !video.videoHeight) {
      console.warn('[extractFrames] No usable duration/size', {
        duration: video.duration, fallbackDurationSec,
        w: video.videoWidth, h: video.videoHeight,
      });
      return [];
    }

    // 3. Canvas sized to the real aspect ratio, max 480px wide
    const w = Math.min(480, video.videoWidth);
    const h = Math.round((video.videoHeight * w) / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    // 4. Evenly spaced timestamps, skipping the first/last moments
    const start = Math.min(1.0, duration * 0.05);
    const end = Math.max(start + 0.3, duration - 1.0);
    const step = frameCount > 1 ? (end - start) / (frameCount - 1) : 0;

    const frames: string[] = [];
    for (let i = 0; i < frameCount; i++) {
      const t = Math.min(start + i * step, end);
      try {
        await waitFor(done => {
          video.onseeked = () => { video.onseeked = null; done(); };
          video.currentTime = t;
        }, 5_000); // one stuck seek no longer kills the whole run
        ctx.drawImage(video, 0, 0, w, h);
        const b64 = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
        if (b64 && b64.length > 500) frames.push(b64);
      } catch (_) {
        console.warn(`[extractFrames] Seek to ${t.toFixed(1)}s failed, skipping`);
      }
    }

    console.log(`[extractFrames] ${frames.length}/${frameCount} frames (duration ${duration.toFixed(1)}s)`);
    return frames;
  } catch (err) {
    console.warn('[extractFrames] Failed:', err);
    return [];
  } finally {
    cleanup();
  }
}