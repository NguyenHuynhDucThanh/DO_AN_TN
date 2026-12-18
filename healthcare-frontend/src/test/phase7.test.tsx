import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatPage } from '../features/chat/ChatPage'
import { sendChatMessage } from '../features/chat/api'
import { renderPage } from './render'

vi.mock('../features/chat/api', async () => {
  const actual = await vi.importActual('../features/chat/api')
  return { ...actual,
    listConversations: vi.fn().mockResolvedValue([]),
    createConversation: vi.fn().mockResolvedValue({ id: 'history-test', title: 'Cuộc trò chuyện mới' }),
    listChatMessages: vi.fn().mockResolvedValue({ items: [], has_more: false }), sendChatMessage: vi.fn() }
})

function apiError(code: string, detail: string) {
  return Object.assign(new Error(detail), {
    isAxiosError: true,
    response: { status: 503, data: { error: { code, detail } } },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Phase 7 Gemini basic chatbot UI', () => {
  it('sends text and renders a stable chatbot response', async () => {
    vi.mocked(sendChatMessage).mockResolvedValue({ answer: 'Hãy chuẩn bị giấy tờ và thông tin cần trao đổi.', sources: [] })
    const user = userEvent.setup()
    renderPage(<ChatPage />)

    await user.type(screen.getByLabelText('Tin nhắn'), 'Tôi nên chuẩn bị gì trước khi khám?')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))

    await waitFor(() => expect(vi.mocked(sendChatMessage).mock.calls[0]?.[0]).toEqual({
      message: 'Tôi nên chuẩn bị gì trước khi khám?',
      history: [],
      use_rag: true,
      conversation_id: 'history-test',
      client_message_id: expect.any(String),
    }))
    expect(screen.getByText('Tôi nên chuẩn bị gì trước khi khám?')).toBeInTheDocument()
    expect(await screen.findByText('Hãy chuẩn bị giấy tờ và thông tin cần trao đổi.')).toBeInTheDocument()
  })

  it('uses server-owned history instead of sending client conversation text', async () => {
    vi.mocked(sendChatMessage)
      .mockResolvedValueOnce({ answer: 'Câu trả lời thứ nhất.', sources: [] })
      .mockResolvedValueOnce({ answer: 'Câu trả lời thứ hai.', sources: [] })
    const user = userEvent.setup()
    renderPage(<ChatPage />)

    await user.type(screen.getByLabelText('Tin nhắn'), 'Câu hỏi thứ nhất')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))
    await screen.findByText('Câu trả lời thứ nhất.')
    await user.type(screen.getByLabelText('Tin nhắn'), 'Câu hỏi thứ hai')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))

    await waitFor(() => expect(vi.mocked(sendChatMessage).mock.calls.at(-1)?.[0]).toEqual({
      message: 'Câu hỏi thứ hai',
      history: [],
      use_rag: true,
      conversation_id: 'history-test',
      client_message_id: expect.any(String),
    }))
  })

  it('validates empty input without calling the Backend', async () => {
    const user = userEvent.setup()
    renderPage(<ChatPage />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Gửi' }))
    expect(await screen.findByText('Hãy nhập nội dung cần hỏi.')).toBeInTheDocument()
    expect(sendChatMessage).not.toHaveBeenCalled()
  })

  it('shows loading, safe unavailable feedback, and retries', async () => {
    vi.mocked(sendChatMessage)
      .mockRejectedValueOnce(apiError('chatbot_rate_limited', 'raw provider detail must not render'))
      .mockResolvedValueOnce({ answer: 'Chatbot đã hoạt động lại.', sources: [] })
    const user = userEvent.setup()
    renderPage(<ChatPage />)

    await user.type(screen.getByLabelText('Tin nhắn'), 'Xin chào')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))

    expect(await screen.findByText(/Chatbot tạm thời không khả dụng/)).toBeInTheDocument()
    expect(screen.queryByText('raw provider detail must not render')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Chatbot đã hoạt động lại.')).toBeInTheDocument()
    expect(sendChatMessage).toHaveBeenCalledTimes(2)
  })
})
