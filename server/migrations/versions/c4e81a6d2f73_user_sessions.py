"""user sessions

Revision ID: c4e81a6d2f73
Revises: b7c03e5f8a29
Create Date: 2026-12-29 01:10:00

"""
from datetime import datetime, timezone
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c4e81a6d2f73'
down_revision: Union[str, Sequence[str], None] = 'b7c03e5f8a29'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    sessions = op.create_table(
        'user_sessions',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_user_sessions_user_id', 'user_sessions', ['user_id'], unique=False)
    # Cookies from before this name only the user (app/services/sessions.py), and go on working until
    # they expire. Only for the users there are now: a number given out later is not in any of them,
    # or, after a backup was restored, in those of somebody else.
    users = sa.table('users', sa.column('id', sa.Integer))
    op.execute(
        sessions.insert().from_select(
            ['id', 'user_id', 'created_at'],
            sa.select(
                sa.literal('user:', sa.String) + sa.cast(users.c.id, sa.String),
                users.c.id,
                sa.literal(datetime.now(timezone.utc), sa.DateTime(timezone=True)),
            ),
        )
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_user_sessions_user_id', table_name='user_sessions')
    op.drop_table('user_sessions')
