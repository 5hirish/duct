"""artifact shares: a report shared by a public link

Revision ID: 81b05a4d67d3
Revises: fe9be5051f81
Create Date: 2026-12-23 13:31:10.507528

One row per public link to a report or app (#838, models/share.py): a copy of
what the link shows, its token, its state and two counts. A new table and
nothing else, so it is additive, and it runs on the desktop's SQLite too.
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

import models.columns

# revision identifiers, used by Alembic.
revision = '81b05a4d67d3'
down_revision = 'fe9be5051f81'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('artifact_shares',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('project_id', sa.Uuid(), nullable=False),
    sa.Column('group_id', sa.UUID(), nullable=False),
    sa.Column('artifact_id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=True),
    sa.Column('status', sa.String(length=8), server_default='draft', nullable=False),
    sa.Column('mode', sa.String(length=8), server_default='sample', nullable=False),
    sa.Column('token', sa.String(length=64), server_default='', nullable=False),
    sa.Column('snapshot', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), server_default='{}', nullable=False),
    sa.Column('leaks', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), server_default='[]', nullable=False),
    sa.Column('guarded', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), server_default='{}', nullable=False),
    sa.Column('kept', sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql'), server_default='[]', nullable=False),
    sa.Column('views', sa.Integer(), server_default='0', nullable=False),
    sa.Column('runs', sa.Integer(), server_default='0', nullable=False),
    sa.Column('reports', sa.Integer(), server_default='0', nullable=False),
    sa.Column('last_report', sa.Text(), server_default='', nullable=False),
    sa.Column('created_at', models.columns._UTCDateTime(timezone=True), nullable=False),
    sa.Column('published_at', models.columns._UTCDateTime(timezone=True), nullable=True),
    sa.Column('turned_off_at', models.columns._UTCDateTime(timezone=True), nullable=True),
    sa.Column('taken_down_at', models.columns._UTCDateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_artifact_shares_group', 'artifact_shares', ['project_id', 'group_id'], unique=False)
    op.create_index('uq_artifact_shares_token', 'artifact_shares', ['token'], unique=True, postgresql_where=sa.text("token <> ''"), sqlite_where=sa.text("token <> ''"))


def downgrade() -> None:
    op.drop_index('uq_artifact_shares_token', table_name='artifact_shares', postgresql_where=sa.text("token <> ''"), sqlite_where=sa.text("token <> ''"))
    op.drop_index('ix_artifact_shares_group', table_name='artifact_shares')
    op.drop_table('artifact_shares')

