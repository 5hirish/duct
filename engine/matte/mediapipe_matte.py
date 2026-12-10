#!/usr/bin/env python3
"""Background-removal matte for a stretch of the camera picture, with MediaPipe selfie segmentation.

Reads [start, start+duration) of the input, crops the camera, runs the segmenter frame by frame in VIDEO
mode, smooths the confidence over time (less edge flicker), tightens it into a clean alpha, and writes a
greyscale FFV1 video at the source frame rate. Called by engine/lib/matte.mjs; runs on the CPU.

MediaPipe and the selfie segmenter model are Apache-2.0.
"""
import argparse
import json
import subprocess
import sys

import numpy as np


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--start", type=float, required=True)
    ap.add_argument("--duration", type=float, required=True)
    ap.add_argument("--crop", required=True, help="w:h:x:y of the camera inside the source")
    ap.add_argument("--size", required=True, help="w:h of the matte")
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--ffmpeg", default="ffmpeg")
    ap.add_argument("--smooth", type=float, default=0.55, help="weight of the current frame in the temporal EMA")
    args = ap.parse_args()

    import mediapipe as mp  # imported late so --help works without it

    w, h = (int(v) for v in args.size.split(":"))
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "json", args.input],
        capture_output=True, text=True, check=True,
    )
    rate = json.loads(probe.stdout)["streams"][0]["r_frame_rate"]
    num, den = (int(v) for v in rate.split("/"))
    fps = num / den

    reader = subprocess.Popen(
        [args.ffmpeg, "-v", "error", "-ss", str(args.start), "-t", str(args.duration), "-i", args.input,
         "-vf", f"crop={args.crop},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE,
    )
    writer = subprocess.Popen(
        [args.ffmpeg, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{w}x{h}", "-r", rate,
         "-i", "-", "-c:v", "ffv1", args.out],
        stdin=subprocess.PIPE,
    )

    options = mp.tasks.vision.ImageSegmenterOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=args.model),
        running_mode=mp.tasks.vision.RunningMode.VIDEO,
        output_confidence_masks=True,
        output_category_mask=False,
    )
    frame_bytes = w * h * 3
    ema = None
    n = 0
    with mp.tasks.vision.ImageSegmenter.create_from_options(options) as segmenter:
        while True:
            buf = reader.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            rgb = np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 3)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
            result = segmenter.segment_for_video(image, int(round(n * 1000 / fps)))
            conf = result.confidence_masks[-1].numpy_view().astype(np.float32).reshape(h, w)
            ema = conf if ema is None else args.smooth * conf + (1 - args.smooth) * ema
            # Tighten the soft confidence into an alpha with a short, clean edge ramp.
            alpha = np.clip((ema - 0.35) / 0.3, 0.0, 1.0)
            writer.stdin.write((alpha * 255).astype(np.uint8).tobytes())
            n += 1
    writer.stdin.close()
    reader.wait()
    if writer.wait() != 0 or n == 0:
        print(f"matte failed: {n} frames written", file=sys.stderr)
        return 1
    print(f"matte: {n} frames", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
