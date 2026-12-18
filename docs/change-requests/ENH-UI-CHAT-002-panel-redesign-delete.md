# ENH-UI-CHAT-002 — Thiết kế lại giao diện chatbot và xóa lịch sử

Đề tài: **Xây dựng hệ thống y tế tích hợp chatbot hỗ trợ tư vấn, tra cứu và đặt lịch hẹn.**

## Phạm vi được phê duyệt

Đổi chatbot nổi thành bảng trợ lý sát cạnh phải, bên dưới navbar; nền sáng, câu trả lời rộng, tin người dùng nền nhạt. Trên điện thoại bảng gần toàn màn hình. Giữ pipeline và lịch sử PostgreSQL hiện có; thêm xóa từng cuộc trò chuyện hoặc toàn bộ lịch sử của chính tài khoản.

## REUSED / EXTENDED / NEW

- **REUSED:** ChatService, orchestrator, Gemini/RAG/Tool Calling/Risk Alert, Handoff, booking confirmation, Voice/STT/TTS, cookie auth/CSRF và hai bảng lịch sử của ENH-UI-CHAT-001.
- **EXTENDED:** ChatWidget/ChatPage, trình bày kết quả công cụ và nguồn tham khảo; lịch sử qua biểu tượng đồng hồ; ô nhập cố định phía dưới và micrô thu gọn; API/repository/service lịch sử hỗ trợ xóa.
- **NEW:** `ConversationHistory.tsx` với danh sách tiêu đề/thời gian, dialog xác nhận xóa; `ChatToolCards.tsx` hiển thị bác sĩ/chuyên khoa/lịch khám.

Chọn thẻ lịch chỉ gửi yêu cầu qua API chat hiện có, không gọi thẳng API đặt lịch. Bước xác nhận đặt lịch và kiểm tra nghiệp vụ Backend được giữ nguyên. Nguồn tham khảo thu gọn bằng details; cảnh báo Risk Alert vẫn hiển thị đầy đủ. Mở lịch sử không phục hồi token xác nhận cũ.

## Xóa lịch sử và bảo vệ dữ liệu

- `DELETE /api/v1/chat/conversations/{id}`: chỉ xóa cuộc trò chuyện thuộc actor hiện tại; tài khoản khác, kể cả Admin/Staff, không được xóa hộ.
- `DELETE /api/v1/chat/conversations`: xóa các cuộc trò chuyện thuộc actor hiện tại tại thời điểm lấy danh sách trong giao dịch.
- Yêu cầu đăng nhập, CSRF và Origin hợp lệ theo dependency hiện có. Phản hồi chat giữ `Cache-Control: no-store`.
- Khóa hàng conversation khi xóa; nếu có tin nhắn PENDING, trả 409 và rollback, không xóa một phần.
- Xóa vĩnh viễn conversation và messages qua FK cascade hiện có. Không xóa Appointment, MedicalRecord hay Handoff. Frontend yêu cầu xác nhận và dọn cache tin nhắn tương ứng.
- **Không thêm bảng, không sửa schema, không tạo migration trong lần thay đổi này.** Revision vẫn `0006_chat_history`.

## Files tạo/sửa trong lần thay đổi này

- Backend mở rộng: `app/ai/history_repository.py`, `app/ai/history_service.py`, `app/ai/router.py`.
- Frontend mở rộng: `src/features/chat/ChatWidget.tsx`, `ChatPage.tsx`, `VoiceControls.tsx`, `api.ts`; `src/api/errors.ts` bổ sung thông báo rõ cho `chat_in_progress`.
- Frontend mới: `src/features/chat/ConversationHistory.tsx`, `ChatToolCards.tsx`.
- Tests mở rộng: `healthcare-backend/tests/test_chat_history.py`; `healthcare-frontend/src/test/navbar-chat-history.test.tsx`; `healthcare-frontend/e2e/navbar-chat-history.spec.ts`.
- Tài liệu: báo cáo này, traceability và ghi chú nối tiếp trong ENH-UI-CHAT-001.

Các file nền tảng lịch sử/migration 0006 đã có từ lần triển khai ENH-UI-CHAT-001, dù hiện chưa commit; không tính là schema mới của ENH-UI-CHAT-002. Không sửa SRS hoặc báo cáo Google Docs.

## Kiểm thử

- Backend regression bật `RUN_DB_INTEGRATION=1`: **209 passed**, không skip. Bao gồm ownership bốn vai trò, cascade, giữ dữ liệu nghiệp vụ, xóa tất cả nguyên tử, chặn xóa khi AI đang xử lý và HTTP cookie/CSRF/Origin thật.
- Frontend Vitest/RTL: **64 passed**, không skip, chạy với `--maxWorkers=1`. Lượt chạy song song trước đó có 63 pass và một test Admin workflow cũ vượt timeout 5 giây; chạy lại toàn bộ lần lượt đạt 64/64, không thay timeout hoặc sửa code workflow đó.
- Playwright: **1 passed**, kiểm tra navbar, chat, đổi trang, reload/logout/login khôi phục, desktop/mobile, hủy dialog xóa, xóa một và xóa tất cả trên PostgreSQL thật. Chỉ dùng tài khoản synthetic của lượt test và dọn sau khi chạy; không xóa lịch sử có sẵn của người dùng.
- `npm run lint`, `npm run build`: PASS.
- `scripts/check_database.py`: PASS; PostgreSQL 18.6, pgvector 0.8.7, revision `0006_chat_history`.
- Đã xem ảnh desktop và mobile để kiểm tra bố cục bảng trợ lý/lịch sử.

Evidence local: `docs/test-results/chat-panel-backend.xml`, `docs/test-results/chat-panel-frontend.xml`; ảnh trong `healthcare-frontend/test-results/navbar-chat-history-hover--bc08e--login-with-real-PostgreSQL/`. Artifact kết quả đang bị Git ignore.

## Giới hạn

- Test trình duyệt dùng nhánh Risk Alert/Handoff hiện có, không gọi live Gemini; không phải benchmark độ chính xác Gemini/RAG/STT. Test UI mô phỏng kết quả công cụ để xác minh thẻ lịch không tự đặt lịch.
- Hội thoại đang PENDING không được xóa. Nếu tiến trình AI bị dừng bất thường, cơ chế phục hồi có sẵn chỉ đánh dấu pending quá 10 phút thành FAILED khi gửi/thử lại; chưa có tác vụ tự dọn pending.
- Thẻ lịch trong lịch sử là thông tin tại thời điểm trả lời; không có nút chọn lịch cũ, cần tra cứu lại lịch hiện tại.
- Không thêm tìm kiếm toàn văn, đổi tên hội thoại hoặc thời hạn tự xóa. Lịch sử chỉ bị xóa khi người dùng xác nhận; chưa commit/push.

Kết quả: **PASS trong phạm vi thiết kế lại giao diện và xóa lịch sử được yêu cầu.**
