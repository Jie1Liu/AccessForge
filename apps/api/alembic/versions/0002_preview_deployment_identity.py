"""Persist the provider identity and patch binding for previews.

Revision ID: 0002_preview_deployment_identity
Revises: 0001_initial
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_preview_deployment_identity"
down_revision: str | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("missions", sa.Column("preview_deployment_id", sa.String(300), nullable=True))
    op.add_column("missions", sa.Column("preview_attempt", sa.Integer(), nullable=True))
    op.add_column("missions", sa.Column("preview_patch_digest", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("missions", "preview_patch_digest")
    op.drop_column("missions", "preview_attempt")
    op.drop_column("missions", "preview_deployment_id")
