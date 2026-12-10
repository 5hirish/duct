"""Put one X draft in the run's own database and print its id.

``seed_post.py <project id> [its words]``, from backend/ (backend.mjs does), with
DATABASE_URL on the throwaway file. Not through the API: content routes ask
for the app's key, which is the app's to hold.
"""

import sys
from uuid import UUID

from db.session import get_session
from models.content import ContentPost

words = sys.argv[2] if len(sys.argv) > 2 else ""

with next(get_session()) as db:
    post = ContentPost(
        project_id=UUID(sys.argv[1]),
        post_dir_slug="e2e",
        platforms=["twitter"],
        post_type="text",
        hook_text=words or "Print the roast date on every bag",
        caption=words or "A best-by date hides it. The roast date does not.",
    )
    db.add(post)
    db.commit()
    print(post.id)
