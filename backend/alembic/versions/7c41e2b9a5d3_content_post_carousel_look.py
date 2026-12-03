"""content post carousel look

The project's version of the carousel template (its colours and headline
typeface) as it stood when a post was made, kept on the post so a later
change to the brand never redraws it. Every post that exists today reads
NULL: the template's own look.

Revision ID: 7c41e2b9a5d3
Revises: 3d9035ded97d
Create Date: 2026-12-02 12:00:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = '7c41e2b9a5d3'
down_revision = '3d9035ded97d'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('content_posts', sa.Column('carousel_look', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True))


def downgrade() -> None:
    op.drop_column('content_posts', 'carousel_look')
