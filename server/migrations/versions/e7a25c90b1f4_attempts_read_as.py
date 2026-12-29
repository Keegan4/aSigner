"""what an attempt was read as

Revision ID: e7a25c90b1f4
Revises: c4e81a6d2f73
Create Date: 2026-12-29 14:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e7a25c90b1f4'
down_revision: Union[str, Sequence[str], None] = 'c4e81a6d2f73'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # Null for the attempts there are: it was not kept, and cannot be found out any more.
    op.add_column('attempts', sa.Column('read_as', sa.String(length=80), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('attempts', 'read_as')
