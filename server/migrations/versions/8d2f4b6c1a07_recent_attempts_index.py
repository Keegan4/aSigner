"""recent attempts index

Revision ID: 8d2f4b6c1a07
Revises: 5c1e7f0a9b34
Create Date: 2026-12-27 14:10:00

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = '8d2f4b6c1a07'
down_revision: Union[str, Sequence[str], None] = '5c1e7f0a9b34'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_index('ix_attempts_user_id_created_at', 'attempts', ['user_id', 'created_at'], unique=False)
    # Covered by the new index.
    op.drop_index('ix_attempts_user_id', table_name='attempts')


def downgrade() -> None:
    """Downgrade schema."""
    op.create_index('ix_attempts_user_id', 'attempts', ['user_id'], unique=False)
    op.drop_index('ix_attempts_user_id_created_at', table_name='attempts')
