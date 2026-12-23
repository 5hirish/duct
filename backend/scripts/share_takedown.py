"""Take a public share link down (#838).

A link is a page a model wrote, on Duct's address, that anyone can open. A
reader can report one from the page (``POST /api/public/shares/{token}/report``),
and this is how the operator acts on a report: the address answers 404 from
the next request, the same as a link its owner turned off, and it never comes
back. The owner's report is untouched; they can share it again.

Reads DATABASE_URL the same way the server does, so run it from the backend
directory. Give the link's address or the token at the end of it:

    poetry run python scripts/share_takedown.py --list
    poetry run python scripts/share_takedown.py https://app.getduct.ai/r/<token>
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402
from sqlmodel import Session  # noqa: E402

from db.session import get_engine  # noqa: E402
from models.share import STATUS_LIVE, ArtifactShare  # noqa: E402
from service import shares  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("link", nargs="?", help="the link's address, or its token")
    parser.add_argument("--list", action="store_true", help="show the live links readers have reported")
    args = parser.parse_args()
    with Session(get_engine()) as db:
        if args.list or not args.link:
            reported = db.execute(
                select(ArtifactShare)
                .where(ArtifactShare.status == STATUS_LIVE, ArtifactShare.reports > 0)
                .order_by(ArtifactShare.reports.desc())
            ).scalars()
            for share in reported:
                print(f"{share.token}  reports={share.reports}  {share.snapshot.get('title', '')!r}  {share.last_report!r}")
            return 0
        token = args.link.rstrip("/").rsplit("/", 1)[-1]
        share = shares.by_token(db, token)
        if share is None:
            print("No live link has that address.")
            return 1
        shares.take_down(db, share)
        print(f"Taken down: {share.snapshot.get('title', '')!r} (link {share.id}).")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
