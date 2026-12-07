"""Add versioned FX observations and immutable valuation snapshots.

Revision ID: 0003_versioned_valuations
Revises: 0002_delivery_schema
"""

import sqlalchemy as sa
from alembic import op


revision = "0003_versioned_valuations"
down_revision = "0002_delivery_schema"
branch_labels = None
depends_on = None


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def _ensure_index(table: str, name: str, columns: list[str]) -> None:
    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes(table)}
    if name not in indexes:
        op.create_index(name, table, columns)


def _has_check(table: str, name: str) -> bool:
    return any(
        constraint.get("name") == name
        for constraint in sa.inspect(op.get_bind()).get_check_constraints(table)
    )


def upgrade() -> None:
    # 0002 uses current Base.metadata.create_all. Guarding table creation keeps
    # both databases upgraded before this revision and fresh databases safe.
    if not _has_table("fx_observations"):
        op.create_table(
            "fx_observations",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("base_currency", sa.String(length=3), nullable=False),
            sa.Column("quote_currency", sa.String(length=3), nullable=False),
            sa.Column("rate", sa.Numeric(precision=24, scale=10), nullable=False),
            sa.Column("source", sa.String(length=80), nullable=False),
            sa.Column("reference_date", sa.DateTime(timezone=True), nullable=False),
            sa.Column("version", sa.Integer(), nullable=False),
            sa.Column("quality", sa.String(length=20), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.UniqueConstraint(
                "base_currency",
                "quote_currency",
                "reference_date",
                "version",
                name="uq_fx_revision",
            ),
            sa.CheckConstraint("rate > 0", name="ck_fx_observation_positive_rate"),
            sa.CheckConstraint("version > 0", name="ck_fx_observation_positive_version"),
            sa.CheckConstraint(
                "base_currency <> quote_currency",
                name="ck_fx_observation_distinct_currencies",
            ),
        )

    if not _has_table("valuation_runs"):
        op.create_table(
            "valuation_runs",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("organization_id", sa.String(length=36), nullable=False),
            sa.Column("portfolio_id", sa.String(length=36), nullable=False),
            sa.Column("actor_id", sa.String(length=36), nullable=False),
            sa.Column("portfolio_version", sa.Integer(), nullable=False),
            sa.Column("valuation_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("knowledge_cutoff", sa.DateTime(timezone=True), nullable=False),
            sa.Column("base_currency", sa.String(length=3), nullable=False),
            sa.Column("calculation_version", sa.String(length=40), nullable=False),
            sa.Column("completeness", sa.String(length=20), nullable=False),
            sa.Column("cash", sa.Numeric(precision=24, scale=8), nullable=False),
            sa.Column("position_value", sa.Numeric(precision=24, scale=8), nullable=True),
            sa.Column("portfolio_value", sa.Numeric(precision=24, scale=8), nullable=True),
            sa.Column("manifest_hash", sa.String(length=64), nullable=False),
            sa.Column("manifest", sa.JSON(), nullable=False),
            sa.Column("coverage", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["portfolio_id"], ["portfolios.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["actor_id"], ["users.id"]),
            sa.UniqueConstraint("portfolio_id", "manifest_hash", name="uq_valuation_manifest"),
        )

    if not _has_table("valuation_positions"):
        op.create_table(
            "valuation_positions",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("valuation_run_id", sa.String(length=36), nullable=False),
            sa.Column("instrument", sa.String(length=32), nullable=False),
            sa.Column("quantity", sa.Numeric(precision=24, scale=8), nullable=False),
            sa.Column("currency", sa.String(length=3), nullable=False),
            sa.Column("cost_basis_native", sa.Numeric(precision=24, scale=8), nullable=False),
            sa.Column("price", sa.Numeric(precision=24, scale=10), nullable=True),
            sa.Column("market_value_native", sa.Numeric(precision=24, scale=8), nullable=True),
            sa.Column("price_observation_id", sa.String(length=36), nullable=True),
            sa.Column("fx_rate", sa.Numeric(precision=24, scale=10), nullable=True),
            sa.Column("market_value_base", sa.Numeric(precision=24, scale=8), nullable=True),
            sa.Column("fx_observation_id", sa.String(length=36), nullable=True),
            sa.Column("issues", sa.JSON(), nullable=False),
            sa.ForeignKeyConstraint(
                ["valuation_run_id"], ["valuation_runs.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["price_observation_id"], ["price_observations.id"]),
            sa.ForeignKeyConstraint(["fx_observation_id"], ["fx_observations.id"]),
            sa.UniqueConstraint("valuation_run_id", "instrument", name="uq_valuation_run_instrument"),
        )

    _ensure_index("fx_observations", "ix_fx_pair_reference", ["base_currency", "quote_currency", "reference_date"])
    _ensure_index("valuation_runs", "ix_valuation_runs_organization_id", ["organization_id"])
    _ensure_index("valuation_runs", "ix_valuation_runs_portfolio_id", ["portfolio_id"])
    _ensure_index("valuation_runs", "ix_valuation_runs_actor_id", ["actor_id"])
    _ensure_index("valuation_runs", "ix_valuation_runs_valuation_at", ["valuation_at"])
    _ensure_index("valuation_runs", "ix_valuation_run_scope_created", ["organization_id", "portfolio_id", "created_at"])
    _ensure_index("valuation_positions", "ix_valuation_position_run", ["valuation_run_id"])

    # These constraints are also part of current metadata for fresh databases.
    # Add them explicitly for databases whose 0002 revision ran before Stage 6.
    if not _has_check("price_observations", "ck_price_observation_positive_price"):
        op.create_check_constraint(
            "ck_price_observation_positive_price", "price_observations", "price > 0"
        )
    if not _has_check("price_observations", "ck_price_observation_positive_version"):
        op.create_check_constraint(
            "ck_price_observation_positive_version", "price_observations", "version > 0"
        )
    if _has_table("fx_observations"):
        if not _has_check("fx_observations", "ck_fx_observation_positive_rate"):
            op.create_check_constraint(
                "ck_fx_observation_positive_rate", "fx_observations", "rate > 0"
            )
        if not _has_check("fx_observations", "ck_fx_observation_positive_version"):
            op.create_check_constraint(
                "ck_fx_observation_positive_version", "fx_observations", "version > 0"
            )
        if not _has_check("fx_observations", "ck_fx_observation_distinct_currencies"):
            op.create_check_constraint(
                "ck_fx_observation_distinct_currencies",
                "fx_observations",
                "base_currency <> quote_currency",
            )


def downgrade() -> None:
    if _has_table("valuation_positions"):
        op.drop_table("valuation_positions")
    if _has_table("valuation_runs"):
        op.drop_table("valuation_runs")
    if _has_table("fx_observations"):
        op.drop_table("fx_observations")
    if _has_table("price_observations"):
        for name in (
            "ck_price_observation_positive_version",
            "ck_price_observation_positive_price",
        ):
            if _has_check("price_observations", name):
                op.drop_constraint(name, "price_observations", type_="check")
