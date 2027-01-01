"""signer ids

Revision ID: f4c19b7d2e60
Revises: d9b35f6e1c48
Create Date: 2027-01-01 13:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f4c19b7d2e60'
down_revision: Union[str, Sequence[str], None] = 'd9b35f6e1c48'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('users', sa.Column('signer', sa.String(length=32), nullable=True))
    # What the clips of those who are there already are named by. Accounts from now on get a random one.
    op.execute("UPDATE users SET signer = 'u' || id")
    op.create_index(op.f('ix_users_signer'), 'users', ['signer'], unique=True)


def downgrade() -> None:
    """Downgrade schema. Clips of accounts made since then are kept, but belong to nobody."""
    op.drop_index(op.f('ix_users_signer'), table_name='users')
    op.drop_column('users', 'signer')
