"""Private conversation history, separate from documents and the RAG corpus."""

from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class ChatConversation(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "chat_conversations"
    __table_args__ = (Index("ix_chat_conversations_owner_updated", "user_id", "updated_at"),)

    user_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(120), nullable=False, default="Cuộc trò chuyện mới")


class ChatMessage(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "chat_messages"
    __table_args__ = (
        UniqueConstraint("conversation_id", "request_id", "role", name="uq_chat_message_request_role"),
        CheckConstraint("role IN ('user', 'assistant')", name="chat_message_role"),
        CheckConstraint("status IN ('PENDING', 'COMPLETED', 'FAILED')", name="chat_message_status"),
        Index("ix_chat_messages_conversation_created", "conversation_id", "created_at", "id"),
        Index("uq_chat_conversation_pending", "conversation_id", unique=True,
              postgresql_where=text("role = 'user' AND status = 'PENDING'")),
    )

    conversation_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    role: Mapped[str] = mapped_column(String(12), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="COMPLETED")
    display_metadata: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
