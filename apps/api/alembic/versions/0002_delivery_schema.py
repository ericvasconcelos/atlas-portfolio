"""Create the initial Atlas domain schema."""

from alembic import op

from app.models import Base


revision = "0002_delivery_schema"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade():
    Base.metadata.create_all(bind=op.get_bind())


def downgrade():
    Base.metadata.drop_all(bind=op.get_bind())
