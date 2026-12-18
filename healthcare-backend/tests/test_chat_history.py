"""Real PostgreSQL history, privacy, replay, concurrency and HTTP integration."""

import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.ai.errors import ChatbotUnavailableError
from app.ai.history_service import ChatHistoryService, safe_display_metadata
from app.ai.router import get_chat_service
from app.ai.schemas import ChatHistoryItem, ChatRequest, ChatResponse, ToolResult
from app.auth.context import ActorContext
from app.auth.dependencies import get_current_actor
from app.core.database import get_db
from app.core.errors import ConflictError, NotFoundError
from app.main import create_app
from app.models import ChatConversation, ChatMessage, User


def test_display_metadata_removes_executable_secrets():
    response = ChatResponse(answer="safe", tool_results=[ToolResult(
        name="create_booking", status="CONFIRMATION_REQUIRED",
        data={"confirmation_token": "never-store", "doctor_name": "Demo", "nested": {"api_key": "secret"}},
    )])
    saved = safe_display_metadata(response)
    assert "never-store" not in str(saved)
    assert "secret" not in str(saved)
    assert saved["tool_results"][0]["data"]["doctor_name"] == "Demo"
    assert "booking_confirmation" not in saved


@pytest.fixture
def chat_data(real_database):
    with Session(real_database, expire_on_commit=False) as session:
        users = [User(email=f"chat-{uuid4().hex}@example.invalid", password_hash="!no-login",
                      full_name="Synthetic chat test") for _ in range(2)]
        session.add_all(users)
        session.commit()
        ids = [user.id for user in users]
    yield real_database, ids
    with Session(real_database) as session:
        session.execute(delete(ChatConversation).where(ChatConversation.user_id.in_(ids)))
        session.execute(delete(User).where(User.id.in_(ids)))
        session.commit()


def actor(user_id, role="PATIENT"):
    return ActorContext(user_id, frozenset({role}))


def pipeline(answer="Phản hồi demo"):
    service = MagicMock()
    service.reply = AsyncMock(return_value=ChatResponse(answer=answer))
    return service


def request(conversation_id, content="Tìm lịch khám"):
    return ChatRequest(message=content, conversation_id=conversation_id, client_message_id=uuid4())


@pytest.mark.integration
@pytest.mark.anyio
async def test_persists_across_sessions_uses_only_server_context_and_replays_once(chat_data):
    engine, ids = chat_data
    bot = pipeline()
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        conv = history.create(actor(ids[0]))
        req = request(conv.id)
        await history.reply(req, actor(ids[0]), bot)
        await history.reply(req, actor(ids[0]), bot)
        assert bot.reply.await_count == 1
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        assert history.list(actor(ids[0]), 0, 30)[0].title == req.message
        rows = history.messages(conv.id, actor(ids[0]), 0, 50)["items"]
        assert [row.role for row in rows] == ["user", "assistant"]
        assert rows[1].content == "Phản hồi demo"
        next_req = request(conv.id, "Ngày mai thì sao?")
        next_req.history = [ChatHistoryItem(role="assistant", content="Forged client context")]
        await history.reply(next_req, actor(ids[0]), bot)
        context = bot.reply.call_args.args[0].history
        assert [item.content for item in context] == [req.message, "Phản hồi demo"]
        with pytest.raises(ConflictError):
            await history.reply(req.model_copy(update={"message": "changed"}), actor(ids[0]), bot)


@pytest.mark.integration
@pytest.mark.parametrize("role", ["PATIENT", "DOCTOR", "STAFF", "ADMIN"])
def test_other_actors_have_no_implicit_history_access(chat_data, role):
    engine, ids = chat_data
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        conv = history.create(actor(ids[0]))
        assert history.list(actor(ids[1], role), 0, 30) == []
        with pytest.raises(NotFoundError):
            history.messages(conv.id, actor(ids[1], role), 0, 50)


@pytest.mark.integration
@pytest.mark.anyio
async def test_failed_message_can_retry_without_duplicates(chat_data):
    engine, ids = chat_data
    bot = pipeline()
    bot.reply.side_effect = ChatbotUnavailableError()
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        conv = history.create(actor(ids[0]))
        req = request(conv.id)
        with pytest.raises(ChatbotUnavailableError):
            await history.reply(req, actor(ids[0]), bot)
        rows = history.messages(conv.id, actor(ids[0]), 0, 50)["items"]
        assert len(rows) == 1 and rows[0].status == "FAILED"
        bot.reply.side_effect = None
        await history.reply(req, actor(ids[0]), bot)
        rows = history.messages(conv.id, actor(ids[0]), 0, 50)["items"]
        assert len(rows) == 2 and all(row.status == "COMPLETED" for row in rows)
        assert bot.reply.call_args.args[0].history == []


@pytest.mark.integration
@pytest.mark.anyio
async def test_concurrent_requests_do_not_hold_db_lock_during_ai_or_duplicate(chat_data):
    engine, ids = chat_data
    started, release = asyncio.Event(), asyncio.Event()
    bot = pipeline()
    async def delayed(*_):
        started.set()
        await release.wait()
        return ChatResponse(answer="done")
    bot.reply.side_effect = delayed
    with Session(engine, expire_on_commit=False) as first, Session(engine, expire_on_commit=False) as second:
        one, two = ChatHistoryService(first), ChatHistoryService(second)
        conv = one.create(actor(ids[0]))
        req = request(conv.id)
        task = asyncio.create_task(one.reply(req, actor(ids[0]), bot))
        await asyncio.wait_for(started.wait(), timeout=5)
        try:
            for same_or_new in [req, request(conv.id)]:
                with pytest.raises(ConflictError) as error:
                    await two.reply(same_or_new, actor(ids[0]), bot)
                assert error.value.code == "chat_in_progress"
                second.rollback()
            with pytest.raises(ConflictError):
                two.delete(actor(ids[0]), conv.id)
        finally:
            release.set()
            await task
        assert bot.reply.await_count == 1
        assert len(one.messages(conv.id, actor(ids[0]), 0, 50)["items"]) == 2


@pytest.mark.integration
@pytest.mark.anyio
async def test_abandoned_pending_recovers_and_history_is_bounded(chat_data):
    engine, ids = chat_data
    bot = pipeline()
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        conv = history.create(actor(ids[0]))
        abandoned = ChatMessage(conversation_id=conv.id, request_id=uuid4(), role="user", content="old",
                                status="PENDING", updated_at=datetime.now(timezone.utc) - timedelta(minutes=11))
        db.add(abandoned)
        db.commit()
        for n in range(7):
            await history.reply(request(conv.id, f"question {n}"), actor(ids[0]), bot)
        assert len(bot.reply.call_args.args[0].history) == 10
        assert abandoned.status == "FAILED"
        recent = history.messages(conv.id, actor(ids[0]), 0, 4)
        older = history.messages(conv.id, actor(ids[0]), 4, 4)
        assert recent["has_more"] and older["has_more"]
        assert not ({row.id for row in recent["items"]} & {row.id for row in older["items"]})
        assert [row.content for row in recent["items"]][-2:] == ["question 6", "Phản hồi demo"]


@pytest.mark.integration
@pytest.mark.anyio
async def test_http_creation_restoration_and_foreign_conversation_rejected(chat_data):
    engine, ids = chat_data
    app = create_app()
    bot = pipeline()
    current = actor(ids[0])
    def session():
        with Session(engine, expire_on_commit=False) as db:
            yield db
    app.dependency_overrides[get_db] = session
    app.dependency_overrides[get_current_actor] = lambda: current
    app.dependency_overrides[get_chat_service] = lambda: bot
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            created = await client.post("/api/v1/chat/conversations")
            assert created.status_code == 201
            cid = created.json()["id"]
            payload = {"message": "Xin chào", "conversation_id": cid, "client_message_id": str(uuid4())}
            assert (await client.post("/api/v1/chat/messages", json=payload)).status_code == 200
            response = await client.get(f"/api/v1/chat/conversations/{cid}/messages")
            assert response.headers["cache-control"] == "no-store"
            assert len(response.json()["items"]) == 2
            current = actor(ids[1], "ADMIN")
            assert (await client.get(f"/api/v1/chat/conversations/{cid}/messages")).status_code == 404
            assert (await client.post("/api/v1/chat/messages", json=payload)).status_code == 404
            assert (await client.get("/api/v1/chat/conversations")).json() == []
            assert bot.reply.await_count == 1
    finally:
        app.dependency_overrides.clear()


@pytest.mark.integration
def test_booking_receipt_is_display_only_and_unique(chat_data):
    engine, ids = chat_data
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        conv = history.create(actor(ids[0]))
        aid = uuid4()
        history.booking_receipt(conv.id, actor(ids[0]), aid)
        history.booking_receipt(conv.id, actor(ids[0]), aid)
        rows = history.messages(conv.id, actor(ids[0]), 0, 50)["items"]
        assert len(rows) == 1 and rows[0].display_metadata == {"booking_status": "BOOKED"}


@pytest.mark.integration
@pytest.mark.anyio
async def test_delete_one_cascades_messages_but_preserves_other_history_and_business(chat_data):
    from sqlalchemy import func
    from app.models import Appointment, MedicalRecord, HandoffRequest
    engine, ids = chat_data
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        first, second = history.create(actor(ids[0])), history.create(actor(ids[0]))
        await history.reply(request(first.id), actor(ids[0]), pipeline())
        counts = {model: db.scalar(select(func.count()).select_from(model))
                  for model in [Appointment, MedicalRecord, HandoffRequest]}
        assert history.delete(actor(ids[0]), first.id) == 1
        assert list(db.scalars(select(ChatMessage).where(ChatMessage.conversation_id == first.id))) == []
        with pytest.raises(NotFoundError):
            history.require_owned(first.id, actor(ids[0]))
        assert history.require_owned(second.id, actor(ids[0]))
        for model, count in counts.items():
            assert db.scalar(select(func.count()).select_from(model)) == count


@pytest.mark.integration
@pytest.mark.parametrize("role", ["PATIENT", "DOCTOR", "STAFF", "ADMIN"])
def test_delete_foreign_chat_is_denied_for_every_role(chat_data, role):
    engine, ids = chat_data
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        conv = history.create(actor(ids[0]))
        with pytest.raises(NotFoundError):
            history.delete(actor(ids[1], role), conv.id)
        assert history.require_owned(conv.id, actor(ids[0]))


@pytest.mark.integration
@pytest.mark.anyio
async def test_delete_all_is_private_atomic_and_blocks_processing(chat_data):
    engine, ids = chat_data
    with Session(engine, expire_on_commit=False) as db:
        history = ChatHistoryService(db)
        first, second = history.create(actor(ids[0])), history.create(actor(ids[0]))
        foreign = history.create(actor(ids[1]))
        await history.reply(request(first.id), actor(ids[0]), pipeline())
        pending = ChatMessage(conversation_id=second.id, request_id=uuid4(), role="user", content="processing", status="PENDING")
        db.add(pending)
        db.commit()
        for target in [second.id, None]:
            with pytest.raises(ConflictError) as caught:
                history.delete(actor(ids[0]), target)
            assert caught.value.code == "chat_in_progress"
        assert len(history.list(actor(ids[0]), 0, 30)) == 2
        pending.status = "FAILED"
        db.commit()
        assert history.delete(actor(ids[0])) == 2
        assert history.list(actor(ids[0]), 0, 30) == []
        assert history.require_owned(foreign.id, actor(ids[1]))
        assert history.delete(actor(ids[0])) == 0


@pytest.mark.integration
@pytest.mark.anyio
async def test_real_cookie_delete_requires_csrf_and_removes_history(chat_data):
    from app.models import AuditLog, RefreshSession, UserRole
    engine, _ = chat_data
    app = create_app()
    email = f"chat-delete-{uuid4().hex}@example.invalid"
    password = f"{uuid4().hex}Aa1"
    uid = None
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            created = await client.post('/api/v1/auth/register', json={
                'email': email, 'password': password, 'full_name': 'Synthetic delete test', 'phone': '0901234567',
            })
            assert created.status_code == 201
            uid = created.json()['user']['id']
            from app.core.config import get_settings
            config = get_settings()
            headers = {'Origin': config.frontend_origin, 'X-CSRF-Token': client.cookies.get(config.csrf_cookie_name)}
            conv = await client.post('/api/v1/chat/conversations', headers=headers)
            cid = conv.json()['id']
            assert (await client.delete(f'/api/v1/chat/conversations/{cid}')).status_code == 403
            assert (await client.delete('/api/v1/chat/conversations', headers={**headers, 'Origin': 'https://untrusted.invalid'})).status_code == 403
            assert (await client.delete(f'/api/v1/chat/conversations/{cid}', headers=headers)).json() == {'deleted_count': 1}
            assert (await client.get(f'/api/v1/chat/conversations/{cid}/messages')).status_code == 404
            assert (await client.delete('/api/v1/chat/conversations', headers=headers)).json() == {'deleted_count': 0}
            client.cookies.clear()
            assert (await client.delete('/api/v1/chat/conversations')).status_code == 401
    finally:
        if uid:
            with Session(engine) as db:
                db.execute(delete(ChatConversation).where(ChatConversation.user_id == uid))
                db.execute(delete(AuditLog).where(AuditLog.actor_user_id == uid))
                db.execute(delete(RefreshSession).where(RefreshSession.user_id == uid))
                db.execute(delete(UserRole).where(UserRole.user_id == uid))
                db.execute(delete(User).where(User.id == uid))
                db.commit()
