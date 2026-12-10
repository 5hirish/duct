#!/usr/bin/env python3
"""Forced alignment: real word edges for an existing ASR transcript, same word indices.

ASR word timings (Parakeet via OpenRouter) drift 0.2-0.8 s, so cuts placed on them leave fragments of
removed words ("'tually", "li") at the joins. This aligns the transcript's own words to the audio with a
CTC acoustic model (wav2vec 2.0 base, fine-tuned on 960 h of LibriSpeech) and rewrites only
startMs/endMs. Word order, text and count never change, so cuts.json indices stay valid.

  python align.py --media in.mp4 --transcript in.transcript.json --out in.aligned.json \
      [--precision compressed|full] [--model-dir DIR] [--ffmpeg ffmpeg]

No PyTorch: the model runs in ONNX Runtime and the alignment is a numpy port of torchaudio's
forced_align (torchaudio 2.9 removes it). Two precisions, same model:

  compressed (default)  about 120 MB on disk. int8 weights in the transformer's matrix multiplications
                        only; on an 18.5-minute take 2,287 of 2,300 words land within one 20 ms frame of
                        full precision and none more than 100 ms off (the cut step snaps joins anyway).
                        Quantizing every layer breaks the alignment, so it is never offered.
  full                  about 380 MB, word for word what torch gave.

The first run downloads the full-precision model (a pinned ONNX export of facebook/wav2vec2-base-960h,
Apache-2.0, checked against its SHA-256) into --model-dir (default .cache/aligner/, gitignored), and for
`compressed` quantizes it locally and drops the download. ALIGN_MODEL_URL points the download at a
mirror of the same file.

Each caption keeps its ASR times as asrStartMs/asrEndMs and gets alignScore (mean token probability).
Words with no alignable letters (numbers, symbols) are placed between their aligned neighbours.

Memory: each word is searched for within BAND_SEC of its ASR time, so the alignment's memory and time grow
with the length of the take, not its square. If the best path puts a word near the edge of that window
the window doubles and the alignment runs again, up to the whole file (the original, unbanded alignment).
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import onnxruntime as ort

RATE = 16000
WIN_SEC = 30.0  # emissions are computed in windows (wav2vec2 attention is quadratic in length)
CTX_SEC = 2.0  # context either side of a window, discarded after
BAND_SEC = 10.0  # how far from its ASR time a word is searched for at first (ASR drift is under 2 s)

# The model's 32 outputs are <pad> <s> </s> <unk> | E T A ...; torchaudio's bundle keeps 29 of them
# (blank '-' = <pad>, then '|' and the letters), in this order. The emissions use the same 29.
LABELS = ["-", "|", "E", "T", "A", "O", "N", "I", "H", "S", "R", "D", "L", "U", "M", "W", "C", "F", "G", "Y",
          "P", "B", "V", "K", "'", "X", "J", "Q", "Z"]
KEEP = [0] + list(range(4, 32))

MODEL_URL = ("https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/"
             "a19f851b3d42865797e410752b4c570c871e4825/onnx/model.onnx")
MODEL_SHA256 = "e46614273f03ff4b87923a965e417fa72004825522cb007c9c25633b8475490d"
FULL = "wav2vec2-base-960h.fp32.onnx"
COMPRESSED = "wav2vec2-base-960h.int8-matmul.onnx"
DEFAULT_DIR = Path(__file__).resolve().parents[3] / ".cache" / "aligner"

ORDINALS = {"1st": "FIRST", "2nd": "SECOND", "3rd": "THIRD", "4th": "FOURTH", "5th": "FIFTH", "6th": "SIXTH",
            "7th": "SEVENTH", "8th": "EIGHTH", "9th": "NINTH", "10th": "TENTH"}
DIGITS = ["ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE"]


def spoken(text):
    """The letters the model can align for one transcript word ('' when there are none)."""
    t = text.strip().lower().strip(".,?!;:\"()[]…")
    if t in ORDINALS:
        return ORDINALS[t]
    if t.isdigit() and len(t) <= 2:
        return " ".join(DIGITS[int(c)] for c in t) if len(t) == 2 else DIGITS[int(t)]
    t = t.replace("-", " ").upper()
    return re.sub(r"[^A-Z' ]", "", t).strip()


# ---------------------------------------------------------------------------
# The model: fetched once, quantized locally for `compressed`
# ---------------------------------------------------------------------------


def download(url, dest):
    """url -> dest, checked against MODEL_SHA256. Uses curl when there is one (it trusts the system's
    certificates, which some standalone Pythons on macOS do not), else urllib. Writes a temporary name first."""
    tmp = dest.with_suffix(dest.suffix + ".part")
    print(f"aligner: downloading the model (378 MB, once) from {url.split('/resolve/')[0]}", flush=True)
    if shutil.which("curl") and url.startswith("http"):
        subprocess.run(["curl", "-fL", "--retry", "3", "--silent", "--show-error", "-o", str(tmp), url], check=True)
    else:
        with urllib.request.urlopen(url, timeout=60) as res, open(tmp, "wb") as f:
            shutil.copyfileobj(res, f, 1 << 20)
    digest = hashlib.sha256()
    with open(tmp, "rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    if digest.hexdigest() != MODEL_SHA256:
        tmp.unlink(missing_ok=True)
        sys.exit(f"aligner: the downloaded model's SHA-256 is {digest.hexdigest()}, expected {MODEL_SHA256}")
    tmp.replace(dest)


def quantize(src, dest):
    """int8 weights for the MatMuls only, per channel: the variant that keeps every word in place."""
    import logging

    from onnxruntime.quantization import QuantType, quantize_dynamic

    logging.getLogger().setLevel(logging.ERROR)  # quantize_dynamic warns about optional pre-processing
    print("aligner: compressing the model (int8, matrix multiplications only)", flush=True)
    tmp = dest.with_suffix(".part.onnx")
    quantize_dynamic(str(src), str(tmp), weight_type=QuantType.QInt8, op_types_to_quantize=["MatMul"], per_channel=True)
    tmp.replace(dest)


def ensure_model(precision, model_dir):
    model_dir.mkdir(parents=True, exist_ok=True)
    full = model_dir / FULL
    url = os.environ.get("ALIGN_MODEL_URL", MODEL_URL)
    if precision == "full":
        if not full.exists():
            download(url, full)
        return full
    compressed = model_dir / COMPRESSED
    if compressed.exists():
        return compressed
    if full.exists():  # already here for `full`: compress it and keep both
        quantize(full, compressed)
        return compressed
    with tempfile.TemporaryDirectory(dir=model_dir) as tmp:  # download, compress, drop the download
        src = Path(tmp) / FULL
        download(url, src)
        quantize(src, compressed)
    return compressed


# ---------------------------------------------------------------------------
# Audio and emissions
# ---------------------------------------------------------------------------


def load_audio(path, ffmpeg):
    raw = subprocess.run([ffmpeg, "-v", "error", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def log_softmax(x):
    x = x - x.max(axis=-1, keepdims=True)
    return x - np.log(np.exp(x).sum(axis=-1, keepdims=True))


def emissions(sess, wave):
    """Log-probabilities over LABELS for the whole file, computed per window with context and stitched.
    The waveform goes in raw: torchaudio's bundle does not normalise it for this model, and normalising
    moves the emissions."""
    name = sess.get_inputs()[0].name
    hop = None
    out = []
    n = len(wave)
    start = 0
    win, ctx = int(WIN_SEC * RATE), int(CTX_SEC * RATE)
    while start < n:
        a, b = max(0, start - ctx), min(n, start + win + ctx)
        logits = sess.run(None, {name: wave[a:b][None, :]})[0][0]
        em = log_softmax(logits[:, KEEP])
        hop = hop or (b - a) / em.shape[0]  # samples per frame (320 for wav2vec2)
        f0 = round((start - a) / hop)
        f1 = f0 + round((min(n, start + win) - start) / hop)
        out.append(em[f0:f1])
        start += win
    return np.concatenate(out), hop / RATE


# ---------------------------------------------------------------------------
# CTC forced alignment (torchaudio.functional.forced_align and merge_tokens, in numpy)
# ---------------------------------------------------------------------------


def band_limits(owner, caps, n_frames, sec_per_frame, band_sec):
    """For each CTC state (blank, token, blank, ...), the first and last frame it may occupy: its word's
    ASR time, widened by band_sec either side. Blanks and separators take the span of their neighbours."""
    S = 2 * len(owner) + 1
    lo = np.full(S, np.nan)
    hi = np.full(S, np.nan)
    own = np.asarray(owner)
    tok = np.nonzero(own >= 0)[0]
    lo[2 * tok + 1] = [caps[i]["startMs"] for i in own[tok]]
    hi[2 * tok + 1] = [caps[i]["endMs"] for i in own[tok]]
    known = np.nonzero(~np.isnan(lo))[0]
    if len(known) == 0:
        return np.zeros(S, dtype=np.int64), np.full(S, n_frames - 1, dtype=np.int64)
    idx = np.arange(S)
    prev = known[np.clip(np.searchsorted(known, idx, side="right") - 1, 0, None)]  # nearest token at or before
    nxt = known[np.clip(np.searchsorted(known, idx, side="left"), None, len(known) - 1)]  # at or after
    lo = np.where(idx < known[0], 0.0, lo[prev])
    hi = np.where(idx > known[-1], np.inf, hi[nxt])
    # ASR times are not always in order. Make both monotone in the direction that only widens the band.
    lo = np.minimum.accumulate(lo[::-1])[::-1]
    hi = np.maximum(np.maximum.accumulate(hi), lo)
    ms_per_frame = sec_per_frame * 1000
    first = np.clip(np.floor((lo - band_sec * 1000) / ms_per_frame), 0, n_frames - 1).astype(np.int64)
    last = np.clip(np.ceil(np.minimum(hi + band_sec * 1000, 1e15) / ms_per_frame), 0, n_frames - 1).astype(np.int64)
    return first, last


def forced_align(logp, targets, blank=0, limits=None, margin=0):
    """CTC Viterbi, the same recursion as torchaudio's: the label of every frame and its log-prob.
    logp [T, C], targets [L] without blanks. Matches torchaudio's path on every frame tested.

    limits = (first, last) frames per state keeps the search inside a band, so the backpointers take
    T x band-width bytes instead of T x states (1.4 GB at 18.5 minutes, 15 GB at an hour, unbanded).
    Returns (labels, scores, edge): edge is True when the best path used a state within `margin` frames
    of the first or last frame the band allowed it. Words whose sound lies outside the band are crammed
    in just inside its edge, so that means the band cut the true path and should be widened.
    Returns None when no path fits inside the band at all."""
    T, L = logp.shape[0], len(targets)
    S = 2 * L + 1
    ext = np.full(S, blank, dtype=np.int64)
    ext[1::2] = targets
    skip = np.zeros(S, dtype=bool)  # a label may skip the blank before it unless it repeats the label two back
    skip[3::2] = ext[3::2] != ext[1:-2:2]
    frames = np.arange(T)
    if limits is None:
        first, last = np.zeros(S, dtype=np.int64), np.full(S, T - 1, dtype=np.int64)
    else:
        first, last = limits
    # The window of states open at each frame: inside the band, reachable from the start, able to finish.
    los = np.maximum(np.searchsorted(last, frames, side="left"), S - 2 * (T - frames))
    his = np.minimum(np.searchsorted(first, frames, side="right"), 2 * frames + 2)
    los, his = np.clip(los, 0, S), np.clip(his, 0, S)
    if (his <= los).any():
        return None
    width = int((his - los).max())
    neg = -np.inf
    alpha = np.full(S + 2, neg)  # two leading pads, so state s lives at alpha[s + 2]
    if los[0] == 0:
        alpha[2] = logp[0, blank]
        if his[0] > 1:
            alpha[3] = logp[0, ext[1]]
    back = np.zeros((T, width), dtype=np.int8)  # 0 stay, 1 from s-1, 2 from s-2; column = state - los[t]
    for t in range(1, T):
        lo, hi = int(los[t]), int(his[t])
        stay, one = alpha[lo + 2 : hi + 2], alpha[lo + 1 : hi + 1]
        two = np.where(skip[lo:hi], alpha[lo:hi], neg)
        best = np.maximum(stay, one)
        move = (one > stay).astype(np.int8)
        take2 = two > best
        best = np.where(take2, two, best)
        move[take2] = 2
        new = best + logp[t, ext[lo:hi]]
        alpha[int(los[t - 1]) + 2 : lo + 2] = neg  # states the window has left behind
        alpha[lo + 2 : hi + 2] = new
        back[t, : hi - lo] = move
    end = alpha[2:]
    s = S - 1 if S == 1 or end[S - 1] >= end[S - 2] else S - 2
    if end[s] == neg:
        return None
    path = np.empty(T, dtype=np.int64)
    for t in range(T - 1, -1, -1):
        path[t] = s
        s -= int(back[t, s - int(los[t])])
    labels = ext[path]
    near_first = (frames - first[path] <= margin) & (first[path] > 0)
    near_last = (last[path] - frames <= margin) & (last[path] < T - 1)
    edge = bool((near_first | near_last).any())
    return labels, logp[frames, labels], edge


def align_banded(logp, targets, owner, caps, sec_per_frame):
    """forced_align inside a band around the ASR times, widened until the best path sits strictly inside it
    (a quarter of the band clear of both edges), or the band covers the whole file: the unbanded alignment."""
    band = BAND_SEC
    total = logp.shape[0] * sec_per_frame
    while True:
        whole = band >= total
        limits = None if whole else band_limits(owner, caps, logp.shape[0], sec_per_frame, band)
        res = forced_align(logp, targets, limits=limits, margin=round(band / 4 / sec_per_frame))
        if res and (whole or not res[2]):
            return res[0], res[1]
        if whole:
            sys.exit("aligner: no alignment exists for this transcript and audio")
        band *= 2
        print(f"aligner: a word sits near the edge of its search window, widening to ±{min(band, total):.0f} s", flush=True)


@dataclass
class TokenSpan:
    token: int
    start: int
    end: int
    score: float


def merge_tokens(tokens, scores, blank=0):
    """One span per non-blank run of frames: [start, end) and the mean probability."""
    diff = np.diff(tokens, prepend=-1, append=-1)
    ch = np.nonzero(diff != 0)[0].tolist()
    return [TokenSpan(int(tokens[a]), a, b, float(scores[a:b].mean())) for a, b in zip(ch[:-1], ch[1:]) if tokens[a] != blank]


# ---------------------------------------------------------------------------
# Loudness, for words the model barely knows
# ---------------------------------------------------------------------------


def loudness_db(wave):
    """dBFS per 10 ms window (the same grid the cut step uses). A minute at a time: float64 copies of a
    whole hour of audio are half a gigabyte each."""
    win = RATE // 100
    out = []
    for a in range(0, len(wave) // win * win, win * 6000):
        frames = wave[a : min(a + win * 6000, len(wave) // win * win)].reshape(-1, win).astype(np.float64)
        out.extend((20 * np.log10(np.maximum(np.sqrt((frames ** 2).mean(axis=1)), 1e-9))).tolist())
    return out


def voiced_blobs(db, th, bridge=6):
    """[start, end) window runs above th, merging runs less than `bridge` windows apart."""
    blobs = []
    i = 0
    while i < len(db):
        if db[i] < th:
            i += 1
            continue
        j = i
        while j < len(db) and db[j] >= th:
            j += 1
        if blobs and i - blobs[-1][1] < bridge:
            blobs[-1][1] = j
        else:
            blobs.append([i, j])
        i = j
    return blobs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--media", required=True)
    ap.add_argument("--transcript", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--ffmpeg", default="ffmpeg")
    ap.add_argument("--precision", choices=["compressed", "full"], default="compressed")
    ap.add_argument("--model-dir", default=os.environ.get("ALIGN_MODEL_DIR") or str(DEFAULT_DIR))
    args = ap.parse_args()

    doc = json.load(open(args.transcript))
    caps = doc["captions"]
    model_path = ensure_model(args.precision, Path(args.model_dir))
    opts = ort.SessionOptions()
    opts.enable_mem_pattern = False  # the last window is shorter; planning for both shapes holds 400 MB more
    sess = ort.InferenceSession(str(model_path), opts, providers=["CPUExecutionProvider"])
    index = {c: i for i, c in enumerate(LABELS)}  # '-' is the CTC blank, '|' the word separator

    wave = load_audio(args.media, args.ffmpeg)
    em, sec_per_frame = emissions(sess, wave)

    # One target sequence for the whole file: letters of each word, '|' between words and between the
    # parts of a hyphenated word. owner[k] says which caption token k belongs to (-1 for separators).
    targets, owner = [], []
    for i, c in enumerate(caps):
        letters = spoken(c["text"])
        if not letters:
            continue
        if targets:
            targets.append(index["|"])
            owner.append(-1)
        for ch in letters:
            if ch == " ":
                targets.append(index["|"])
                owner.append(-1)
            else:
                targets.append(index[ch])
                owner.append(i)
    if len(targets) > em.shape[0]:
        sys.exit(f"transcript has more tokens ({len(targets)}) than audio frames ({em.shape[0]})")

    ali, scores = align_banded(em, np.array(targets, dtype=np.int64), owner, caps, sec_per_frame)
    spans = merge_tokens(ali, np.exp(scores))  # one span per target token, in order

    first, last, probs = {}, {}, {}
    for k, sp in enumerate(spans):
        i = owner[k]
        if i < 0:
            continue
        first.setdefault(i, sp.start)
        last[i] = sp.end
        probs.setdefault(i, []).append(sp.score)

    ms = lambda f: round(f * sec_per_frame * 1000)
    aligned = []
    for i, c in enumerate(caps):
        w = dict(c, asrStartMs=c["startMs"], asrEndMs=c["endMs"])
        if i in first:
            w["startMs"], w["endMs"] = ms(first[i]), ms(last[i])
            w["alignScore"] = round(sum(probs[i]) / len(probs[i]), 3)
        else:
            w["alignScore"] = None
        aligned.append(w)

    # A word the model barely recognises that also lands far from where the ASR heard it was most likely
    # dragged into noise (clicks during a long wait): keep the ASR times for it.
    for w in aligned:
        if w["alignScore"] is not None and w["alignScore"] < 0.2 and abs(w["startMs"] - w["asrStartMs"]) > 400:
            w["startMs"], w["endMs"], w["alignFallback"] = w["asrStartMs"], w["asrEndMs"], True

    # The model was trained on read speech and barely knows "um"/"uh", so it parks them on a frame or two
    # wherever. Find a low-confidence word's real sound instead: the voiced stretch between its confident
    # neighbours that touches neither of them (a blob at either edge is the neighbour's tail or onset).
    # Room noise drifts over a long take, so the voiced threshold is set from the 6 s around each word.
    db = loudness_db(wave)

    def threshold(lo, hi):
        near = sorted(db[max(0, lo - 300) : hi + 300])
        floor, peak = near[len(near) // 10], near[-1]
        return min(floor + 12, floor + (peak - floor) * 0.35)

    for i, w in enumerate(aligned):
        if w["alignScore"] is None or w["alignScore"] >= 0.2 or w.get("alignFallback"):
            continue
        prev = next((aligned[j] for j in range(i - 1, -1, -1) if (aligned[j]["alignScore"] or 0) >= 0.2), None)
        nxt = next((aligned[j] for j in range(i + 1, len(aligned)) if (aligned[j]["alignScore"] or 0) >= 0.2), None)
        if not prev or not nxt or not 120 <= nxt["startMs"] - prev["endMs"] <= 3000:
            continue
        lo, hi = prev["endMs"] // 10, nxt["startMs"] // 10
        blobs = voiced_blobs(db[lo:hi], threshold(lo, hi))
        n = (nxt["startMs"] - prev["endMs"]) // 10
        inner = [b for b in blobs if b[0] > 0 and b[1] < n]
        if inner:
            w["startMs"] = prev["endMs"] + inner[0][0] * 10 - 20
            w["endMs"] = prev["endMs"] + inner[-1][1] * 10 + 20
            w["alignVoiced"] = True

    # CTC emits each letter as a short spike, so a word's last letter ends before its sound does. Stretch
    # every word end towards the next word's start (at most 0.25 s); the cut step snaps joins to silence.
    for i, w in enumerate(aligned):
        if w["alignScore"] is None:
            prev_end = next((aligned[j]["endMs"] for j in range(i - 1, -1, -1) if aligned[j]["alignScore"] is not None), 0)
            nxt = next((aligned[j]["startMs"] for j in range(i + 1, len(aligned)) if aligned[j]["alignScore"] is not None), prev_end)
            w["startMs"], w["endMs"] = prev_end, max(prev_end, nxt)
    for i, w in enumerate(aligned[:-1]):
        nxt = aligned[i + 1]["startMs"]
        w["soundEndMs"] = w["endMs"]  # before the stretch: where the last letter was heard
        w["endMs"] = max(w["endMs"], min(nxt, w["endMs"] + 250))

    low = [i for i, w in enumerate(aligned) if w["alignScore"] is not None and w["alignScore"] < 0.2]
    drift = sorted(abs(w["startMs"] - w["asrStartMs"]) for w in aligned)
    doc = dict(doc, captions=aligned, alignedFrom=args.transcript, aligner=f"wav2vec2-base-960h onnx {args.precision}")
    json.dump(doc, open(args.out, "w"), indent=1)
    print(f"{args.out}: {len(aligned)} words aligned ({args.precision}); ASR start drift median {drift[len(drift) // 2]} ms, "
          f"p90 {drift[int(len(drift) * 0.9)]} ms, max {drift[-1]} ms; {len(low)} low-confidence word(s), "
          f"{sum(1 for w in aligned if w.get("alignFallback"))} kept on ASR times, {sum(1 for w in aligned if w.get("alignVoiced"))} placed on their sound")
    if low:
        print("low confidence: " + ", ".join(f"{i}:{aligned[i]['text']}" for i in low[:30]))


if __name__ == "__main__":
    main()
