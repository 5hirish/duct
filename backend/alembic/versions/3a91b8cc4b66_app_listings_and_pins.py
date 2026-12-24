"""app listings and pins

What is under Apps in a project and what each person pinned there (#915,
models/apps.py): one row per listed app, one row per pin, both keyed by the
app's artifact group. Two new tables and nothing else, so it is additive, and
it runs on the desktop's SQLite too.

Revision ID: 3a91b8cc4b66
Revises: 81b05a4d67d3
Create Date: 2026-12-23 18:57:19.520494
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import models.columns


# revision identifiers, used by Alembic.
revision = '3a91b8cc4b66'
down_revision = '81b05a4d67d3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('app_listings',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('project_id', sa.Uuid(), nullable=False),
    sa.Column('app_id', sa.UUID(), nullable=False),
    sa.Column('source', sa.String(length=16), nullable=False),
    sa.Column('icon', sa.String(length=40), server_default='', nullable=False),
    sa.Column('created_by', sa.Uuid(), nullable=True),
    sa.Column('created_at', models.columns._UTCDateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('project_id', 'app_id', name='uq_app_listings_project_app')
    )
    op.create_table('app_pins',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('project_id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('app_id', sa.UUID(), nullable=False),
    sa.Column('position', sa.Integer(), nullable=False),
    sa.Column('created_at', models.columns._UTCDateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('project_id', 'user_id', 'app_id', name='uq_app_pins_member_app')
    )


def downgrade() -> None:
    op.drop_table('app_pins')
    op.drop_table('app_listings')

