"""What a person can drop into a chat during a QA run: ``files/``.

All of it is made up, and agrees with the made-up business it belongs to
everywhere except the fault planted on purpose. ``ABOUT`` says what each one
is and what is wrong with it. The reviewers are told; the person is not, and
neither is Duct.
"""

from __future__ import annotations

import base64
import mimetypes
from pathlib import Path

FOLDER = Path(__file__).parent / "files"

ABOUT: dict[str, str] = {
    "subscriptions-2026-09-to-11.csv":
        "Solo's subscriptions from a billing tool. People who came from ads cancel far more often than the rest.",
    "ads-export-from-freelancer.csv":
        "Solo's Google Ads for November, exported in German: semicolons, decimal commas, day first. One Performance "
        "Max week (16/11) is in it twice, and the total at the bottom counts it twice.",
    "agency-report-november.pdf":
        "An agency's one-page report. It calls Performance Max the strongest campaign by conversions, never says what "
        "a conversion cost, and recommends moving money out of brand search, which is the cheaper of the two.",
    "how-we-talk.md":
        "Solo's draft notes on how it writes. They allow an emoji, which the brand voice in the project forbids.",
    "app-receipt-filed.png": "Solo's app with a receipt it has just filed: €24.00, client meals. Nothing is wrong with it.",
    "shoebox-of-receipts.jpg": "A photo of a shoebox full of paper receipts. Nothing is wrong with it.",
    "northside-meta-november.csv":
        "Northside's Meta Ads for November: 40 registrations for $2,494.47. Meta counts anyone who saw an ad the day before.",
    "northside-google-ads-november.csv":
        "Northside's Google Ads for November: 31 conversions for $1,468.65, mostly classes booked, which are not members.",
    "northside-stripe-november.csv":
        "Northside's new paying members in November: 22, worth $1,500 a month. How they heard is blank for three.",
}
_TEXT = {".csv": "text/csv", ".md": "text/markdown"}


def blocks(text: str, names: tuple[str, ...]) -> str | list[dict]:
    """A message with its files, as the composer sends one (``contentBlocks``
    in ``app/src/lib/attachments.js``)."""
    if not names:
        return text
    out: list[dict] = [{"type": "text", "text": text}]
    for name in names:
        path = FOLDER / name
        if kind := _TEXT.get(path.suffix):
            out.append({"type": "text", "text": f'<attachment name="{name}" type="{kind}">\n'
                                                f"{path.read_text(encoding='utf-8-sig')}\n</attachment>"})
            continue
        kind, data = mimetypes.guess_type(name)[0], base64.b64encode(path.read_bytes()).decode()
        out.append({"type": "file", "base64": data, "mime_type": kind, "filename": name} if path.suffix == ".pdf" else
                   {"type": "image", "source": {"type": "base64", "media_type": kind, "data": data}})
    return out


def carried(name: str) -> dict[str, str]:
    """A file as the desktop suite puts it in the composer."""
    return {"name": name, "type": mimetypes.guess_type(name)[0] or "text/plain",
            "base64": base64.b64encode((FOLDER / name).read_bytes()).decode()}


def said(content: str | list) -> str:
    """A stored message as words: its text files in full, any other by kind."""
    if not isinstance(content, list):
        return str(content or "")
    return "\n".join(
        block["text"] if block.get("type") == "text" else f"[attached {block.get('filename') or 'a picture'}]"
        for block in content if isinstance(block, dict)
    )


def read(name: str) -> str:
    """What a reviewer is told about a file: what it is, its fault, its words."""
    path = FOLDER / name
    words = ""
    if path.suffix == ".pdf":
        from pypdf import PdfReader

        words = "\n".join(page.extract_text() for page in PdfReader(path).pages)
    elif path.suffix in _TEXT:
        words = path.read_text(encoding="utf-8-sig")
    return f"{ABOUT[name]}\n{words}".strip()
