#!/usr/bin/env python3
"""Cursor sprites for `edit cursor`: a macOS-style arrow, an I-beam and the click spotlight, drawn with
PIL at 4x and downsampled (anti-aliased). Hotspots are written to sprites.json. Run once:

  .venv/bin/python engine/cursor/make_sprites.py
"""
import json
import os

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SS = 4  # supersampling


def save(img, name, size):
    img = img.resize(size, Image.LANCZOS)
    img.save(os.path.join(HERE, name))


def arrow(height=104):
    # Unit arrow (macOS shape) in a 12 x 19 box, tip at (1, 1).
    pts = [(1, 1), (1, 16.2), (4.4, 12.9), (6.5, 18.6), (9.7, 17.3), (7.6, 12.0), (11.9, 11.9)]
    s = height / 19.5 * SS
    pad = 10 * SS
    W, H = int(13 * s + 2 * pad), int(20 * s + 2 * pad)
    P = [(pad + x * s, pad + y * s) for x, y in pts]
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(x + 1.2 * s, y + 1.8 * s) for x, y in P], fill=(0, 0, 0, 110))
    shadow = shadow.filter(ImageFilter.GaussianBlur(1.6 * s))
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    img.alpha_composite(shadow)
    d = ImageDraw.Draw(img)
    d.polygon(P, fill=(10, 10, 12, 255), outline=(255, 255, 255, 255), width=int(1.15 * s))  # black body, white rim
    w, h = W // SS, H // SS
    save(img, "arrow.png", (w, h))
    return {"file": "arrow.png", "w": w, "h": h, "hotspot": [pad / SS + 1 * s / SS, pad / SS + 1 * s / SS]}


def ibeam(height=96):
    s = height / 24 * SS
    pad = 8 * SS
    W, H = int(10 * s + 2 * pad), int(24 * s + 2 * pad)
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx = W / 2
    for col, wdt in (((255, 255, 255, 255), 3.2), ((10, 10, 12, 255), 1.4)):
        d.line([(cx, pad + 1 * s), (cx, pad + 23 * s)], fill=col, width=int(wdt * s))
        d.line([(cx - 3.2 * s, pad + 1 * s), (cx + 3.2 * s, pad + 1 * s)], fill=col, width=int(wdt * s))
        d.line([(cx - 3.2 * s, pad + 23 * s), (cx + 3.2 * s, pad + 23 * s)], fill=col, width=int(wdt * s))
    w, h = W // SS, H // SS
    save(img, "ibeam.png", (w, h))
    return {"file": "ibeam.png", "w": w, "h": h, "hotspot": [w / 2, h / 2]}


def spotlight(size=240, color=(37, 99, 235)):
    # Soft blue disc with a brighter rim: Recordly's "spotlight" click.
    S = size * SS
    img = Image.new("RGBA", (S, S), color + (0,))  # transparent blue, so the blur adds no dark fringe
    d = ImageDraw.Draw(img)
    d.ellipse([S * 0.08, S * 0.08, S * 0.92, S * 0.92], fill=color + (90,), outline=color + (230,), width=int(S * 0.05))
    img = img.filter(ImageFilter.GaussianBlur(S * 0.012))
    save(img, "spotlight.png", (size, size))
    return {"file": "spotlight.png", "w": size, "h": size, "hotspot": [size / 2, size / 2]}


if __name__ == "__main__":
    meta = {"arrow": arrow(), "text": ibeam(), "click": spotlight()}
    meta["pointer"] = meta["arrow"]  # no hand sprite yet: links show the arrow
    json.dump(meta, open(os.path.join(HERE, "sprites.json"), "w"), indent=1)
    print(json.dumps(meta))
