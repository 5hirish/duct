"""drop lead magnets and execution interest

The email-gated SEO audit on the marketing site is retired (#123): the page
hands off to the app's /start, which runs the audit for a guest with no email.
``lead_magnets`` held the address, the access token and the stored report of
each gated audit; ``execution_interest`` held the "do it for me" clicks from
that report, and the test it existed for was concluded in #121. Nothing reads
or writes either table once the routes are gone.

**This deletes rows.** Every email collected by the gated audit goes with
``lead_magnets``. Export the table first if any of it is wanted. The downgrade
brings back the two tables' shape, not what was in them.

Autogenerate dropped ``lead_magnets`` first, which Postgres refuses while
``execution_interest`` still references it, so the order here is by hand: the
child, then the parent, and the reverse on the way back.

Revision ID: 788483a2664c
Revises: 3da9b8af600f
Create Date: 2026-12-10 18:09:47.028706
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from models.columns import utc_datetime

# revision identifiers, used by Alembic.
revision = '788483a2664c'
down_revision = '3da9b8af600f'
branch_labels = None
depends_on = None


def _json() -> sa.types.TypeEngine:
    # JSONB on Postgres, JSON on the desktop sidecar's SQLite.
    return sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), 'postgresql')


def upgrade() -> None:
    op.drop_index(op.f('ix_execution_interest_lead_magnet_id'), table_name='execution_interest')
    op.drop_table('execution_interest')
    op.drop_index(op.f('ix_lead_magnets_report_generated_at'), table_name='lead_magnets')
    op.drop_index(op.f('ix_lead_magnets_email'), table_name='lead_magnets')
    op.drop_index(op.f('ix_lead_magnets_access_token'), table_name='lead_magnets')
    op.drop_table('lead_magnets')


def downgrade() -> None:
    op.create_table('lead_magnets',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('email', sa.String(), nullable=False),
    sa.Column('website_url', sa.String(), nullable=False),
    sa.Column('magnet_type', sa.String(), server_default='seo_audit', nullable=False),
    sa.Column('access_token', sa.String(), nullable=False),
    sa.Column('created_at', utc_datetime(), nullable=False),
    sa.Column('report_json', _json(), nullable=True),
    sa.Column('report_generated_at', utc_datetime(), nullable=True),
    sa.Column('email_sent_at', utc_datetime(), nullable=True),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('access_token', name='lead_magnets_access_token_key')
    )
    op.create_index(op.f('ix_lead_magnets_access_token'), 'lead_magnets', ['access_token'], unique=True)
    op.create_index(op.f('ix_lead_magnets_email'), 'lead_magnets', ['email'], unique=False)
    op.create_index(op.f('ix_lead_magnets_report_generated_at'), 'lead_magnets', ['report_generated_at'], unique=False)
    op.create_table('execution_interest',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('lead_magnet_id', sa.Uuid(), nullable=False),
    sa.Column('email', sa.String(), nullable=False),
    sa.Column('website_url', sa.String(), nullable=False),
    sa.Column('services', _json(), nullable=False),
    sa.Column('finding_ids', _json(), nullable=True),
    sa.Column('note', sa.String(), nullable=True),
    sa.Column('created_at', utc_datetime(), nullable=False),
    sa.ForeignKeyConstraint(['lead_magnet_id'], ['lead_magnets.id']),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_execution_interest_lead_magnet_id'), 'execution_interest', ['lead_magnet_id'], unique=False)
