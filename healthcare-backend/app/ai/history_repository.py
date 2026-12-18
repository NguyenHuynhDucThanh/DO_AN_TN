"""Data access for owned conversation lists and bounded message history."""

from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models.chat import ChatConversation, ChatMessage


class ChatHistoryRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def owned(self, conversation_id: UUID, user_id: UUID, *, lock: bool = False):
        query = select(ChatConversation).where(
            ChatConversation.id == conversation_id, ChatConversation.user_id == user_id
        )
        return self.session.scalar(query.with_for_update() if lock else query)

    def conversations(self, user_id: UUID, offset: int, limit: int):
        return list(self.session.scalars(
            select(ChatConversation).where(ChatConversation.user_id == user_id)
            .order_by(ChatConversation.updated_at.desc(), ChatConversation.id.desc())
            .offset(offset).limit(limit)
        ))

    def lock_owned_ids(self, user_id: UUID):
        return list(self.session.scalars(select(ChatConversation.id).where(
            ChatConversation.user_id == user_id
        ).order_by(ChatConversation.id).with_for_update()))

    def delete_conversations(self, ids: list[UUID]):
        self.session.execute(delete(ChatConversation).where(ChatConversation.id.in_(ids)))

    def has_pending(self, ids: list[UUID]):
        return self.session.scalar(select(ChatMessage.id).where(
            ChatMessage.conversation_id.in_(ids), ChatMessage.status == "PENDING",
            ChatMessage.role == "user",
        ).limit(1)) is not None

    def messages(self, conversation_id: UUID, offset: int = 0, limit: int = 50, *, completed: bool = False):
        query = select(ChatMessage).where(ChatMessage.conversation_id == conversation_id)
        if completed:
            query = query.where(ChatMessage.status == "COMPLETED")
        return list(self.session.scalars(query.order_by(
            ChatMessage.created_at.desc(), ChatMessage.id.desc()
        ).offset(offset).limit(limit)))

    def request_message(self, conversation_id: UUID, request_id: UUID, role: str):
        return self.session.scalar(select(ChatMessage).where(
            ChatMessage.conversation_id == conversation_id,
            ChatMessage.request_id == request_id, ChatMessage.role == role,
        ))

    def pending(self, conversation_id: UUID):
        return self.session.scalar(select(ChatMessage).where(
            ChatMessage.conversation_id == conversation_id,
            ChatMessage.role == "user", ChatMessage.status == "PENDING",
        ))
