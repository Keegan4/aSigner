"""what a translation was corrected to

Revision ID: d9b35f6e1c48
Revises: e7a25c90b1f4
Create Date: 2026-12-29 17:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd9b35f6e1c48'
down_revision: Union[str, Sequence[str], None] = 'e7a25c90b1f4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # Null for a sentence that nobody has corrected.
    op.add_column('translations', sa.Column('corrected', sa.Text(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('translations', 'corrected')
