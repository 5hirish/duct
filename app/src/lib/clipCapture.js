"use client";

/**
 * Sample a clip's opening as JPEG stills, for the agent's see_opening tool.
 *
 * The clip arrives as a Blob read through the API (GET /api/content/clip/…),
 * so the <video> plays an object URL this page owns and the canvas is never
 * CORS-tainted, wherever the file itself is stored. Each still is drawn at
 * 360×640 (9:16, cover-fit): enough to judge what fills the frame and whether
 * it changes, small enough that six ride in one tool result.
 *
 * Returns one base64 JPEG (no `data:` prefix) per second asked for, or [] on
 * any failure: the caller POSTs [] so the agent's tool fails fast instead of
 * waiting out its timeout.
 */

const WIDTH = 360;
const HEIGHT = 640;
const SEEK_TIMEOUT_MS = 8000;

function once(target, event, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`${event} timed out`)); }, timeoutMs);
    const ok = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("the clip could not be read")); };
    function cleanup() {
      clearTimeout(timer);
      target.removeEventListener(event, ok);
      target.removeEventListener("error", fail);
    }
    target.addEventListener(event, ok, { once: true });
    target.addEventListener("error", fail, { once: true });
  });
}

/** Where to draw a source of `sw`×`sh` so it covers the frame, centred. */
export function coverRect(sw, sh, dw = WIDTH, dh = HEIGHT) {
  const scale = Math.max(dw / sw, dh / sh);
  const w = sw * scale;
  const h = sh * scale;
  return { x: (dw - w) / 2, y: (dh - h) / 2, w, h };
}

export async function captureClipStills(blob, seconds) {
  if (typeof document === "undefined" || !blob) return [];
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    video.src = url;
    await once(video, "loadeddata", SEEK_TIMEOUT_MS);
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d");
    const last = Math.max(0, (video.duration || 0) - 0.05);
    const out = [];
    for (const t of seconds) {
      const target = Math.min(t, last);
      if (Math.abs(video.currentTime - target) > 0.001) {
        const seeked = once(video, "seeked", SEEK_TIMEOUT_MS);
        video.currentTime = target;
        await seeked;
      }
      const { x, y, w, h } = coverRect(video.videoWidth, video.videoHeight);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.drawImage(video, x, y, w, h);
      out.push(canvas.toDataURL("image/jpeg", 0.8).split(",")[1] || "");
    }
    return out.every(Boolean) ? out : [];
  } catch {
    return [];
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
