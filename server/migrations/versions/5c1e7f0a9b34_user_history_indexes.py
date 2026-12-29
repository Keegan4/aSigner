"""user history indexes

Revision ID: 5c1e7f0a9b34
Revises: a3bd5d901aad
Create Date: 2026-12-27 09:55:00

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = '5c1e7f0a9b34'
down_revision: Union[str, Sequence[str], None] = 'a3bd5d901aad'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_index('ix_translations_user_id_id', 'translations', ['user_id', 'id'], unique=False)
    # Covered by the new index and by the unique (user_id, sign_id) one.
    op.drop_index('ix_translations_user_id', table_name='translations')
    op.drop_index('ix_progress_user_id', table_name='progress')


def downgrade() -> None:
    """Downgrade schema."""
    op.create_index('ix_progress_user_id', 'progress', ['user_id'], unique=False)
    op.create_index('ix_translations_user_id', 'translations', ['user_id'], unique=False)
    op.drop_index('ix_translations_user_id_id', table_name='translations')
