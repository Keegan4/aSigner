"""user ids not reused

Revision ID: b7c03e5f8a29
Revises: 2e9a7d4c5b16
Create Date: 2026-12-27 19:40:00

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'b7c03e5f8a29'
down_revision: Union[str, Sequence[str], None] = '2e9a7d4c5b16'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    if op.get_bind().dialect.name != 'sqlite':
        return  # sequences do not go back
    # SQLite only takes AUTOINCREMENT in a new table. Foreign keys are not enforced
    # on this connection, so the rows that belong to users stay.
    with op.batch_alter_table(
        'users', recreate='always', table_kwargs={'sqlite_autoincrement': True}
    ):
        pass
    # Accounts deleted before now may have had higher ids than any that is left, and
    # their cookies still work. Nothing remembers those ids, so leave a wide gap.
    op.execute("DELETE FROM sqlite_sequence WHERE name = 'users'")
    op.execute("INSERT INTO sqlite_sequence (name, seq) SELECT 'users', coalesce(max(id), 0) + 1000 FROM users")


def downgrade() -> None:
    """Downgrade schema."""
    if op.get_bind().dialect.name != 'sqlite':
        return
    with op.batch_alter_table('users', recreate='always'):
        pass
