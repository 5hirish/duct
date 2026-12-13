"""app store entries

What an app the agent built keeps between visits (models/app_store.py): its
key-value pairs and its SQLite database, one row a value, per app (the
artifact group) and project. A new table only; SQLite-safe for the desktop
sidecar.

Revision ID: 6446ef1094e1
Revises: c05eb5c5dc8a
Create Date: 2026-12-12 12:18:00.650178
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import models.columns


# revision identifiers, used by Alembic.
revision = '6446ef1094e1'
down_revision = 'c05eb5c5dc8a'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('app_store_entries',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('project_id', sa.Uuid(), nullable=False),
    sa.Column('app_id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=8), nullable=False),
    sa.Column('key', sa.String(length=200), server_default='', nullable=False),
    sa.Column('value', sa.LargeBinary(), nullable=False),
    sa.Column('size_bytes', sa.Integer(), server_default='0', nullable=False),
    sa.Column('version', sa.Integer(), server_default='1', nullable=False),
    sa.Column('updated_by', sa.Uuid(), nullable=True),
    sa.Column('created_at', models.columns._UTCDateTime(timezone=True), nullable=False),
    sa.Column('updated_at', models.columns._UTCDateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['updated_by'], ['users.id'], ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('project_id', 'app_id', 'kind', 'key', name='uq_app_store_entries_key')
    )
    op.create_index('ix_app_store_entries_app', 'app_store_entries', ['project_id', 'app_id'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_app_store_entries_app', table_name='app_store_entries')
    op.drop_table('app_store_entries')

