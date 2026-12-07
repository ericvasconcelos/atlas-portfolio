"""Persist report-retention enrollment at job creation.

Revision ID: 0005_report_retention
Revises: 0004_analytics_jobs
"""

import sqlalchemy as sa
from alembic import op


revision = "0005_report_retention"
down_revision = "0004_analytics_jobs"
branch_labels = None
depends_on = None


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def _has_column(table: str, name: str) -> bool:
    return any(column["name"] == name for column in sa.inspect(op.get_bind()).get_columns(table))


def _has_check(table: str, name: str) -> bool:
    return any(
        constraint.get("name") == name
        for constraint in sa.inspect(op.get_bind()).get_check_constraints(table)
    )


def upgrade() -> None:
    if not _has_table("analytics_jobs"):
        return
    if not _has_column("analytics_jobs", "retention_days"):
        op.add_column("analytics_jobs", sa.Column("retention_days", sa.Integer(), nullable=True))
    if not _has_check("analytics_jobs", "ck_analytics_job_positive_retention_days"):
        op.create_check_constraint(
            "ck_analytics_job_positive_retention_days",
            "analytics_jobs",
            "retention_days IS NULL OR retention_days > 0",
        )
    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes("analytics_jobs")}
    if "ix_analytics_report_expiration" not in indexes:
        op.create_index(
            "ix_analytics_report_expiration",
            "analytics_jobs",
            ["kind", "status", "expires_at", "retention_days"],
        )


def downgrade() -> None:
    if not _has_table("analytics_jobs"):
        return
    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes("analytics_jobs")}
    if "ix_analytics_report_expiration" in indexes:
        op.drop_index("ix_analytics_report_expiration", table_name="analytics_jobs")
    if _has_check("analytics_jobs", "ck_analytics_job_positive_retention_days"):
        op.drop_constraint("ck_analytics_job_positive_retention_days", "analytics_jobs", type_="check")
    if _has_column("analytics_jobs", "retention_days"):
        op.drop_column("analytics_jobs", "retention_days")
