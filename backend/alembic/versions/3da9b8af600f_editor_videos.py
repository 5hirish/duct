"""editor videos

Editor Studio's table (issue #599): one row per recording being edited. The
recording stays on the person's computer, so the row holds text only: which
attached folder and file, the transcript's words, the cut list on screen, the
list Apply was pressed on, the publishing kit and where the render went.

Revision ID: 3da9b8af600f
Revises: 7c41e2b9a5d3
Create Date: 2026-12-08 18:09:14.496411
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from models.columns import utc_datetime

# revision identifiers, used by Alembic.
revision = '3da9b8af600f'
down_revision = '7c41e2b9a5d3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('editor_videos',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('project_id', sa.Uuid(), nullable=False),
    sa.Column('created_by', sa.Uuid(), nullable=True),
    sa.Column('title', sa.String(), server_default='', nullable=False),
    sa.Column('status', sa.String(), server_default='new', nullable=False),
    sa.Column('folder', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), server_default='{}', nullable=False),
    sa.Column('path', sa.String(), server_default='', nullable=False),
    sa.Column('probe', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), server_default='{}', nullable=False),
    sa.Column('transcript', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True),
    sa.Column('cut', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True),
    sa.Column('applied', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True),
    sa.Column('kit', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True),
    sa.Column('render', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), nullable=True),
    sa.Column('created_at', utc_datetime(), nullable=False),
    sa.Column('updated_at', utc_datetime(), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_editor_videos_project_id'), 'editor_videos', ['project_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_editor_videos_project_id'), table_name='editor_videos')
    op.drop_table('editor_videos')

