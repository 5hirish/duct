"""content post carousel template

Which carousel template draws a post's slides (app/src/artifacts/carousel).
Every post that exists today reads "" and stays on the old slide engine;
the model gives new posts the current template.

Revision ID: 3d9035ded97d
Revises: dd24c544ec6b
Create Date: 2026-12-02 00:10:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = '3d9035ded97d'
down_revision = 'dd24c544ec6b'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('content_posts', sa.Column('carousel_template', sa.String(), server_default='', nullable=False))


def downgrade() -> None:
    op.drop_column('content_posts', 'carousel_template')
