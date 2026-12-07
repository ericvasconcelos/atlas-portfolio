"""Add durable, attempt-gated analytics jobs.

Revision ID: 0004_analytics_jobs
Revises: 0003_versioned_valuations
"""

import sqlalchemy as sa
from alembic import op


revision = "0004_analytics_jobs"
down_revision = "0003_versioned_valuations"
branch_labels = None
depends_on = None


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def _ensure_index(table: str, name: str, columns: list[str]) -> None:
    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes(table)}
    if name not in indexes:
        op.create_index(name, table, columns)


def upgrade() -> None:
    # Revision 0002 creates current metadata dynamically on clean databases.
    # Guard the table so both those databases and existing 0003 databases work.
    if not _has_table("analytics_jobs"):
        op.create_table(
            "analytics_jobs",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("organization_id", sa.String(length=36), nullable=False),
            sa.Column("portfolio_id", sa.String(length=36), nullable=False),
            sa.Column("actor_id", sa.String(length=36), nullable=False),
            sa.Column("kind", sa.String(length=20), nullable=False),
            sa.Column("idempotency_key", sa.String(length=180), nullable=False),
            sa.Column("request_hash", sa.String(length=64), nullable=False),
            sa.Column("status", sa.String(length=20), nullable=False),
            sa.Column("current_attempt_id", sa.String(length=36), nullable=False),
            sa.Column("attempt_number", sa.Integer(), nullable=False),
            sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
            sa.Column("input_manifest", sa.JSON(), nullable=False),
            sa.Column("result", sa.JSON(), nullable=True),
            sa.Column("replay_of", sa.String(length=36), nullable=True),
            sa.Column("result_matches_replay", sa.Boolean(), nullable=True),
            sa.Column("failure_code", sa.String(length=80), nullable=True),
            sa.Column("artifact_key", sa.String(length=300), nullable=True),
            sa.Column("artifact_sha256", sa.String(length=64), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["portfolio_id"], ["portfolios.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["actor_id"], ["users.id"]),
            sa.UniqueConstraint(
                "organization_id",
                "portfolio_id",
                "actor_id",
                "kind",
                "idempotency_key",
                name="uq_analytics_job_idempotency",
            ),
            sa.CheckConstraint("kind IN ('simulation', 'report')", name="ck_analytics_job_kind"),
            sa.CheckConstraint(
                "status IN ('queued', 'processing', 'completed', 'failed', 'expired')",
                name="ck_analytics_job_status",
            ),
            sa.CheckConstraint("attempt_number >= 0", name="ck_analytics_job_attempt_number"),
        )

    _ensure_index(
        "analytics_jobs",
        "ix_analytics_job_scope_created",
        ["organization_id", "portfolio_id", "created_at"],
    )
    _ensure_index("analytics_jobs", "ix_analytics_job_status_lease", ["status", "lease_until"])
    _ensure_index("analytics_jobs", "ix_analytics_job_replay_of", ["replay_of"])


def downgrade() -> None:
    if _has_table("analytics_jobs"):
        op.drop_table("analytics_jobs")
