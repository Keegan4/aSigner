"""take ids

Revision ID: 2e9a7d4c5b16
Revises: 8d2f4b6c1a07
Create Date: 2026-12-27 18:20:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '2e9a7d4c5b16'
down_revision: Union[str, Sequence[str], None] = '8d2f4b6c1a07'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('training_samples', sa.Column('take', sa.String(length=32), nullable=True))
    op.create_index(
        'ix_training_samples_contributor_take', 'training_samples', ['contributor', 'take'], unique=True
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_training_samples_contributor_take', table_name='training_samples')
    op.drop_column('training_samples', 'take')
