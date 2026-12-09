"""editor video publish

Where a finished Editor Studio video went (issue #599): which linked account
and scheduler, the scheduler's name for the file the person's computer sent
it, and what became of the post. One nullable JSON column, like the row's
other steps; a video that was never published has none.

Revision ID: c05eb5c5dc8a
Revises: 3da9b8af600f
Create Date: 2026-12-08 23:53:02.997345
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = 'c05eb5c5dc8a'
down_revision = '3da9b8af600f'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('editor_videos', sa.Column('publish', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True))


def downgrade() -> None:
    op.drop_column('editor_videos', 'publish')

