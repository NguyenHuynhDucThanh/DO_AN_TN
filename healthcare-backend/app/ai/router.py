"""HTTP layer for the Phase 7 chatbot extended with Phase 8 RAG."""

from typing import Annotated
from uuid import UUID
import logging

from fastapi import APIRouter, Depends, Request, Query, Response
from sqlalchemy.orm import Session

from app.ai.chat_service import ChatService
from app.ai.gemini_client import GeminiClient
from app.ai.schemas import ChatRequest, ChatResponse
from app.ai.schemas import BookingConfirmationResponse
from app.ai.schemas import ConversationRead, MessageHistoryRead
from app.ai.history_service import ChatHistoryService
from app.ai.orchestrator import ChatOrchestrator
from app.ai.tools.executor import ToolExecutor
from app.ai.tools.schemas import ConfirmBookingRequest
from app.auth.context import ActorContext
from app.auth.dependencies import get_current_actor
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import enforce_rate_limit
from app.documents.embeddings import get_embedding_service
from app.rag.factory import build_retriever
from app.rag.service import RagService

def private_chat_response(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "Cookie"


router = APIRouter(prefix="/chat", tags=["Chatbot"], dependencies=[Depends(private_chat_response)])


def get_chat_history_service(db: Annotated[Session, Depends(get_db)]) -> ChatHistoryService:
    return ChatHistoryService(db)


@router.post("/conversations", response_model=ConversationRead, status_code=201)
def create_conversation(
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
):
    return history.create(actor)


@router.get("/conversations", response_model=list[ConversationRead])
def list_conversations(
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=30, ge=1, le=100),
):
    return history.list(actor, offset, limit)


@router.get("/conversations/{conversation_id}/messages", response_model=MessageHistoryRead)
def list_messages(
    conversation_id: UUID,
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
):
    return history.messages(conversation_id, actor, offset, limit)


@router.delete("/conversations")
def delete_all_conversations(
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
):
    return {"deleted_count": history.delete(actor)}


@router.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: UUID,
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
):
    return {"deleted_count": history.delete(actor, conversation_id)}


def get_chat_service(db: Annotated[Session, Depends(get_db)]) -> ChatService:
    settings = get_settings()
    gemini = GeminiClient(settings)
    embeddings = get_embedding_service()
    retriever = build_retriever(db, settings)
    rag = RagService(embeddings, retriever, gemini)
    tools = ToolExecutor(db, settings)
    orchestrator = ChatOrchestrator(gemini, rag, tools, settings)
    return ChatService(gemini, rag, orchestrator)


def get_tool_executor(db: Annotated[Session, Depends(get_db)]) -> ToolExecutor:
    return ToolExecutor(db, get_settings())


@router.post("/messages", response_model=ChatResponse)
async def send_message(
    request: ChatRequest,
    http_request: Request,
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    service: Annotated[ChatService, Depends(get_chat_service)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
) -> ChatResponse:
    settings = get_settings()
    enforce_rate_limit(
        http_request,
        scope="chat_message",
        identity=str(actor.user_id),
        limit=settings.chat_rate_limit,
        window_seconds=settings.common_rate_window_seconds,
        enabled=settings.rate_limit_enabled,
    )
    if request.conversation_id is not None:
        return await history.reply(request, actor, service)
    # Keep the original text API compatible with existing clients and regression tests.
    return await service.reply(request, actor)


@router.post("/bookings/confirm", response_model=BookingConfirmationResponse)
def confirm_booking(
    request: ConfirmBookingRequest,
    actor: Annotated[ActorContext, Depends(get_current_actor)],
    tools: Annotated[ToolExecutor, Depends(get_tool_executor)],
    history: Annotated[ChatHistoryService, Depends(get_chat_history_service)],
) -> BookingConfirmationResponse:
    if request.conversation_id is not None:
        history.require_owned(request.conversation_id, actor)
    appointment = tools.confirm_booking(request.confirmation_token, actor)
    if request.conversation_id is not None:
        try:
            history.booking_receipt(request.conversation_id, actor, appointment.id)
        except Exception:
            # Booking is already committed by AppointmentService; do not report it as failed.
            history.session.rollback()
            logging.getLogger(__name__).warning("Could not store chat booking receipt")
    return BookingConfirmationResponse(
        appointment_id=appointment.id,
        slot_id=appointment.schedule_slot_id,
    )
