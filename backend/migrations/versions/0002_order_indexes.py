"""Support inbox date sorting and incremental chat reads."""

from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.create_index("ix_orders_date", "orders", ["created_at", "id"])
    op.create_index("ix_orders_customer_date", "orders", ["customer_id", "created_at", "id"])
    op.create_index("ix_messages_order_cursor", "messages", ["order_id", "id"])


def downgrade():
    op.drop_index("ix_messages_order_cursor", table_name="messages")
    op.drop_index("ix_orders_customer_date", table_name="orders")
    op.drop_index("ix_orders_date", table_name="orders")
