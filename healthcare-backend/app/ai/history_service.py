"""Persist exchanges around the existing ChatService; never implement AI routing here."""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy.orm import Session

from app.ai.chat_service import ChatService
from app.ai.history_repository import ChatHistoryRepository
from app.ai.schemas import ChatHistoryItem, ChatRequest, ChatResponse
from app.auth.context import ActorContext
from app.core.errors import ConflictError, NotFoundError
from app.models.chat import ChatConversation, ChatMessage


def safe_display_metadata(response: ChatResponse) -> dict:
    """Keep display data, never persist executable confirmation tokens or credentials."""
    def clean(value):
        if isinstance(value, dict):
            return {key: clean(item) for key, item in value.items()
                    if not any(word in key.lower() for word in ("token", "password", "secret", "api_key"))}
        if isinstance(value, list):
            return [clean(item) for item in value]
        return value
    return clean(response.model_dump(mode="json", include={"sources", "tool_results", "risk_alert"}))


class ChatHistoryService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repository = ChatHistoryRepository(session)

    def require_owned(self, conversation_id: UUID, actor: ActorContext, *, lock: bool = False):
        conversation = self.repository.owned(conversation_id, actor.user_id, lock=lock)
        if conversation is None:
            raise NotFoundError("Conversation was not found.", "conversation_not_found")
        return conversation

    def create(self, actor: ActorContext):
        conversation = ChatConversation(user_id=actor.user_id, title="Cuộc trò chuyện mới")
        self.session.add(conversation)
        self.session.commit()
        return conversation

    def list(self, actor: ActorContext, offset: int, limit: int):
        return self.repository.conversations(actor.user_id, offset, limit)

    def messages(self, conversation_id: UUID, actor: ActorContext, offset: int, limit: int):
        self.require_owned(conversation_id, actor)
        rows = self.repository.messages(conversation_id, offset, limit + 1)
        return {"items": list(reversed(rows[:limit])), "has_more": len(rows) > limit}

    def delete(self, actor: ActorContext, conversation_id: UUID | None = None) -> int:
        """Delete only owned history; FK cascade removes messages, never business records."""
        try:
            ids = [self.require_owned(conversation_id, actor, lock=True).id] if conversation_id else (
                self.repository.lock_owned_ids(actor.user_id)
            )
            if self.repository.has_pending(ids):
                raise ConflictError(
                    "Một cuộc trò chuyện đang được xử lý. Vui lòng thử lại sau khi có phản hồi.",
                    "chat_in_progress",
                )
            self.repository.delete_conversations(ids)
            self.session.commit()
            return len(ids)
        except Exception:
            self.session.rollback()
            raise

    def booking_receipt(self, conversation_id: UUID, actor: ActorContext, appointment_id: UUID):
        conversation = self.require_owned(conversation_id, actor)
        if self.repository.request_message(conversation_id, appointment_id, "assistant") is None:
            self.session.add(ChatMessage(
                conversation_id=conversation_id, request_id=appointment_id, role="assistant",
                content=f"Đặt lịch thành công. Mã lịch hẹn: LH-{appointment_id.hex[:8].upper()}",
                status="COMPLETED", display_metadata={"booking_status": "BOOKED"},
            ))
            conversation.updated_at = datetime.now(timezone.utc)
            self.session.commit()

    async def reply(self, request: ChatRequest, actor: ActorContext, chatbot: ChatService):
        conversation = self.require_owned(request.conversation_id, actor, lock=True)
        user_message = self.repository.request_message(conversation.id, request.client_message_id, "user")
        if user_message is not None and user_message.content != request.message:
            raise ConflictError("This message identifier has already been used.", "chat_request_reused")
        if user_message is not None and user_message.status == "COMPLETED":
            answer = self.repository.request_message(conversation.id, request.client_message_id, "assistant")
            # Historical replay deliberately has no executable booking_confirmation.
            return ChatResponse(answer=answer.content, **answer.display_metadata)
        pending = self.repository.pending(conversation.id)
        if pending is not None:
            if pending.updated_at > datetime.now(timezone.utc) - timedelta(minutes=10):
                raise ConflictError("A message is still being processed. Please try again later.", "chat_in_progress")
            pending.status = "FAILED"
            self.session.flush()
        history = [ChatHistoryItem(role=row.role, content=row.content[:4000]) for row in reversed(
            self.repository.messages(conversation.id, limit=10, completed=True)
        )]
        if user_message is None:
            user_message = ChatMessage(
                conversation_id=conversation.id, request_id=request.client_message_id,
                role="user", content=request.message, status="PENDING",
            )
            self.session.add(user_message)
        else:
            user_message.status = "PENDING"
            user_message.updated_at = datetime.now(timezone.utc)
        conversation_id = conversation.id
        request_id = request.client_message_id
        if conversation.title == "Cuộc trò chuyện mới":
            conversation.title = " ".join(request.message.split())[:100]
        conversation.updated_at = datetime.now(timezone.utc)
        self.session.commit()  # Release row lock before Gemini/model loading/network I/O.
        try:
            response = await chatbot.reply(ChatRequest(
                message=request.message, history=history, use_rag=request.use_rag,
            ), actor)
        except BaseException:
            self.session.rollback()
            failed = self.repository.request_message(conversation_id, request_id, "user")
            failed.status = "FAILED"
            self.session.commit()
            raise
        # Business tools own their transactions; only append display history here.
        user_message = self.repository.request_message(conversation_id, request_id, "user")
        user_message.status = "COMPLETED"
        self.session.add(ChatMessage(
            conversation_id=conversation_id, request_id=request_id, role="assistant",
            content=response.answer, status="COMPLETED", display_metadata=safe_display_metadata(response),
        ))
        conversation = self.require_owned(conversation_id, actor)
        if conversation.title == "Cuộc trò chuyện mới":
            conversation.title = " ".join(request.message.split())[:100]
        conversation.updated_at = datetime.now(timezone.utc)
        self.session.commit()
        return response
