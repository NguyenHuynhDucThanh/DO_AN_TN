"""Add private conversation history without altering existing business tables."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0006_chat_history"
down_revision = "0005_document_contribution"
branch_labels = None
depends_on = None


def timestamps():
    return [sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)]


def upgrade():
    op.create_table(
        "chat_conversations",
        sa.Column("id", sa.UUID(), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("title", sa.String(120), nullable=False), *timestamps(),
    )
    op.create_index("ix_chat_conversations_owner_updated", "chat_conversations", ["user_id", "updated_at"])
    op.create_table(
        "chat_messages",
        sa.Column("id", sa.UUID(), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("conversation_id", sa.UUID(), sa.ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("request_id", sa.UUID(), nullable=False),
        sa.Column("role", sa.String(12), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("display_metadata", postgresql.JSONB(), nullable=False, server_default="{}"),
        *timestamps(),
        sa.UniqueConstraint("conversation_id", "request_id", "role", name="uq_chat_message_request_role"),
        sa.CheckConstraint("role IN ('user', 'assistant')", name="chat_message_role"),
        sa.CheckConstraint("status IN ('PENDING', 'COMPLETED', 'FAILED')", name="chat_message_status"),
    )
    op.create_index("ix_chat_messages_conversation_created", "chat_messages", ["conversation_id", "created_at", "id"])
    op.create_index("uq_chat_conversation_pending", "chat_messages", ["conversation_id"], unique=True,
                    postgresql_where=sa.text("role = 'user' AND status = 'PENDING'"))


def downgrade():
    op.drop_table("chat_messages")
    op.drop_table("chat_conversations")
