# Rendering and exporting

The upload master, clips for social, and rendering on a small machine. Back to the [engine README](../README.md).

## Exporting for YouTube

`--encoder youtube` makes the upload master:

| Setting | Why |
|---|---|
| x264 High, CRF 14 | looks the same as the source |
| The canvas size (1440p for Recordly captures) | YouTube gives 1440p uploads its better VP9/AV1 encode, so screen text stays sharp |
| A keyframe every 0.5 s, BT.709 tags | what YouTube recommends |
| AAC 384k, mastered to -14 LUFS | YouTube's loudness target |

The batches join by stream copy, which drops their colour tags, so the final mux writes them back.

A 10-minute 1440p60 master takes about 30 minutes on the Pro. Run it under `caffeinate -i`: an idle Mac throttles a long render, and one batch took 22 minutes instead of one.

## Clips for X and LinkedIn

Cut them from the master at 1080p rather than re-rendering. Write the captions (SRT) from the timeline's words, then read them: a word whose aligned time falls outside a kept range goes missing and needs putting back by hand.

## On the MacBook Air (M1, 8 GB)

- The default encoder on macOS is `hw` (VideoToolbox HEVC): fast, cool and light on memory. Use
  `--encoder x264` for a software encode, `draft` for quick review renders.
- One batch is alive at a time, so memory stays flat regardless of episode length. Lower `--batch-sec`
  (e.g. 30) if a heavy zoom section swaps.
- The work folder (`<out>.parts/`) holds batch files plus a FLAC of each source's audio (~300 MB per hour
  of stereo). Budget disk accordingly; it is safe to delete after the final render.
