# ENH-UI-CHAT-001 — Navbar và lịch sử trò chuyện

## Phạm vi được phê duyệt

Người dùng đã phê duyệt thay sidebar bằng navbar ngang có menu khi rê chuột, chuyển chatbot thành icon nổi và lưu hội thoại vào PostgreSQL. Đây là mở rộng sau các Phase đã hoàn thành; không thay đổi đề tài, roadmap hay viết lại SRS. Baseline đang lưu trong `docs/SRS_FINAL.docx` là v1.2, kế thừa v1.1.

| Yêu cầu | Implementation | Kiểm chứng |
|---|---|---|
| UI-01: Navbar ngang, menu hover/click/keyboard; menu nhấn trên mobile | `AppShell.tsx`, tái sử dụng cấu hình nhóm và lọc quyền | RTL hover/keyboard/mobile; Playwright desktop/mobile |
| UI-02: Icon chat nổi, thu nhỏ/mở rộng, giữ chat khi chuyển trang | `ChatWidget.tsx` giữ một instance `ChatPage`; tách state theo user | RTL giữ chat, đổi user; Playwright chuyển trang và thu nhỏ |
| CHAT-01: Lịch sử riêng theo tài khoản, khôi phục sau tải lại/đăng nhập | Hai model PostgreSQL, `history_repository.py`, `history_service.py`; UI lịch sử và cuộc trò chuyện mới | PostgreSQL multi-session/API; Playwright reload/logout/login |
| CHAT-02: Lấy ngữ cảnh từ server, tối đa 10 tin hoàn tất | Wrapper gọi đúng `ChatService.reply` hiện có | Test client giả mạo context bị bỏ qua, giới hạn context |
| CHAT-03: Thử lại không lưu trùng; tuần tự hóa yêu cầu cùng hội thoại | UUID request, unique request/role, row lock + pending marker | PostgreSQL replay, failure/retry, concurrent requests |
| CHAT-04: Bảo vệ quyền và trạng thái đặt lịch | Auth/CSRF hiện có; owner-only; không lưu token xác nhận; no-store | Cross-role/HTTP tests, metadata tests, regression booking |

## Tái sử dụng và mở rộng

- REUSED: Gemini client, RAG, ChatService, ChatOrchestrator, Risk Alert, ToolExecutor, AppointmentService, HandoffService, VoiceControls, cookie auth/ActorContext, cấu hình nhóm điều hướng.
- EXTENDED: Router/schema AI, request xác nhận đặt lịch, ChatPage/API client, AppShell. `/chat` được giữ để tương thích đường dẫn cũ; mục Chatbot không còn trong navbar.
- NEW: Model chat, repository/service lưu lịch sử, migration, ChatWidget và các test của mở rộng này.
- Không sửa code Gemini/RAG/orchestrator hoặc các service nghiệp vụ. Không đưa MedicalRecord vào ngữ cảnh, corpus hoặc lịch sử bằng cách tự truy vấn bệnh án.

## Các file chính tạo và sửa

- Backend mới: `app/models/chat.py`, `app/ai/history_repository.py`, `app/ai/history_service.py`, `migrations/versions/0006_chat_history.py`.
- Backend mở rộng: `app/ai/router.py`, `app/ai/schemas.py`, `app/ai/tools/schemas.py`, `app/models/__init__.py`.
- Frontend mới: `src/features/chat/ChatWidget.tsx`.
- Frontend mở rộng: `src/layouts/AppShell.tsx`, `src/features/chat/ChatPage.tsx`, `src/features/chat/api.ts`.
- Test mới: Backend `tests/test_chat_history.py`; Frontend `src/test/navbar-chat-history.test.tsx`, `e2e/navbar-chat-history.spec.ts`.
- Test/config cập nhật: các test Phase 7–11 và KB liên quan dropdown chờ tải lịch sử; kiểm tra danh sách bảng/revision; `playwright.config.ts` tắt warmup embedding chỉ trong server kiểm thử.
- Tài liệu: Change Request này và dòng FR-CHAT-05 trong `docs/requirement-traceability.md`.

## Database và API hiện tại

Migration `0006_chat_history` nối sau `0005_document_contribution`, đã apply trên máy phát triển. Không sửa migration cũ.

- `chat_conversations`: UUID, `user_id` FK tới User, title và timestamps.
- `chat_messages`: UUID, FK conversation, request UUID, role/content/status, display metadata JSONB và timestamps.
- Unique `(conversation_id, request_id, role)`; partial unique cho một user message PENDING trên mỗi conversation; index owner/update và conversation/time/id.
- `POST /api/v1/chat/conversations`: tạo hội thoại của actor hiện tại.
- `GET /api/v1/chat/conversations`: danh sách phân trang chỉ của actor.
- `GET /api/v1/chat/conversations/{id}/messages`: tin nhắn phân trang; lịch sử cũ có thể tải thêm.
- `POST /api/v1/chat/messages`: mở rộng với cặp `conversation_id` + `client_message_id`. Khi có cặp này, Backend đọc ngữ cảnh đã lưu, bỏ qua history do client gửi. Hợp đồng cũ vẫn dùng được cho client cũ.
- `POST /api/v1/chat/bookings/confirm`: nhận thêm conversation ID tùy chọn; kiểm tra owner trước nghiệp vụ, ghi biên nhận chat sau khi AppointmentService đặt thành công.

Tin nhắn được ghi PENDING trong giao dịch ngắn, giải phóng row lock trước khi gọi pipeline. Khi thành công, user message và assistant message được hoàn tất cùng giao dịch; khi AI lỗi, user message lưu FAILED để thử lại cùng request ID. Pending quá 10 phút được coi là bị bỏ dở để cho phép tiếp tục. Không giữ transaction lock qua thời gian chờ Gemini. Đây là chống trùng lưu hội thoại, không phải bảo đảm exactly-once cho mọi tác động của dịch vụ bên ngoài khi tiến trình bị dừng đột ngột.

Metadata chỉ phục vụ hiển thị nguồn, kết quả công cụ và cảnh báo; token xác nhận đặt lịch không lưu. Mở lại hội thoại cũ không phục hồi quyền xác nhận cũ. Các trạng thái nghiệp vụ vẫn được Backend kiểm tra lại. Staff/Admin không có quyền mặc định đọc chat của tài khoản khác. Các response chat đặt `Cache-Control: no-store`.

## Kiểm thử và kết quả

- Backend regression, bật `RUN_DB_INTEGRATION=1`: **202 passed**, không skip.
- Frontend Vitest/RTL: **61 passed** (7 test mới), không skip.
- PostgreSQL chat suite: **11 passed**, gồm multi-session, ownership 4 vai trò, retry/idempotency, hai yêu cầu đồng thời, context, phân trang và HTTP.
- Playwright mới: **1 passed** qua chuỗi đăng ký → navbar hover → chat → thu nhỏ/chuyển trang → reload → logout/login → khôi phục → mobile. Dùng API/auth/PostgreSQL thật và nhánh Risk Alert/Handoff hiện có; không mock HTTP, không gọi Gemini để chạy kịch bản này. Tài khoản và Handoff synthetic của lượt chạy được dọn sau test.
- `alembic upgrade head`: PASS; `alembic check`: không còn thay đổi schema chưa có migration.
- `scripts/check_database.py`: PASS, PostgreSQL 18.6, pgvector 0.8.7, revision `0006_chat_history`.
- `npm run lint`, `npm run build`: PASS.

Evidence local: `docs/test-results/navbar-chat-backend.xml`, `docs/test-results/navbar-chat-frontend.xml`; ảnh Playwright tại `healthcare-frontend/test-results/navbar-chat-history-hover--bc08e--login-with-real-PostgreSQL/`. Các thư mục kết quả test đang bị Git ignore; đây là artifact local, không phải file source đã commit.

## Giới hạn

- Không bổ sung xóa/đổi tên/tìm kiếm toàn văn hội thoại hoặc thời hạn tự xóa.
- Không đo lại độ chính xác Gemini/RAG/STT hay benchmark live Tool Calling; regression mô phỏng provider và E2E nhánh safety không thay thế các đánh giá này.
- Trạng thái Handoff/slot trong tin cũ là thông tin tại thời điểm trả lời; không dùng như dữ liệu động hiện tại.
- Hội thoại cũ trước migration chỉ tồn tại trong bộ nhớ trình duyệt nên không thể khôi phục hồi tố.
- SRS Word và báo cáo Google Docs chưa được sửa để mô tả mở rộng mới; tài liệu này ghi nhận phạm vi được người dùng phê duyệt và bằng chứng implementation.

Kết quả: **PASS trong phạm vi mở rộng được yêu cầu**. Chưa commit/push.

## Mở rộng tiếp theo — ENH-UI-CHAT-002

Các kết quả và giới hạn phía trên phản ánh lần nghiệm thu ENH-UI-CHAT-001. Sau đó người dùng phê duyệt thiết kế lại bảng trợ lý sát phải và bổ sung xóa một/tất cả lịch sử theo tài khoản. Chức năng xóa đã được triển khai trên hai bảng hiện có, không thêm migration; pipeline AI giữ nguyên. Xem `ENH-UI-CHAT-002-panel-redesign-delete.md` cho kết quả kiểm thử và giới hạn mới nhất; giới hạn “không bổ sung xóa” phía trên chỉ thuộc baseline ENH-UI-CHAT-001.
