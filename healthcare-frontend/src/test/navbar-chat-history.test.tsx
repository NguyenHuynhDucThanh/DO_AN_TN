import { ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from '../layouts/AppShell'
import { ChatPage } from '../features/chat/ChatPage'
import { confirmChatBooking, createConversation, deleteConversation, listChatMessages, listConversations, sendChatMessage } from '../features/chat/api'
import { theme } from '../theme/theme'

const auth = vi.hoisted(() => ({ user: { id: 'patient-a', full_name: 'Người dùng demo', roles: ['PATIENT'] },
  status: 'authenticated', logout: vi.fn() }))
vi.mock('../features/auth/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../features/chat/api', async () => ({
  ...await vi.importActual('../features/chat/api'),
  confirmChatBooking: vi.fn(), deleteConversation: vi.fn(), createConversation: vi.fn(), listConversations: vi.fn(), listChatMessages: vi.fn(), sendChatMessage: vi.fn(),
}))

function mount(shell = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><ThemeProvider theme={theme}><MemoryRouter>
    {shell ? <Routes><Route element={<AppShell />}>
      <Route index element={<div>Trang chính</div>} /><Route path="/doctors" element={<div>Danh sách bác sĩ</div>} />
      <Route path="*" element={<Outlet />} />
    </Route></Routes> : <ChatPage />}
  </MemoryRouter></ThemeProvider></QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.user = { id: 'patient-a', full_name: 'Người dùng demo', roles: ['PATIENT'] }
  vi.mocked(listConversations).mockResolvedValue([])
  vi.mocked(createConversation).mockResolvedValue({ id: 'conv-new', title: 'Cuộc trò chuyện mới', created_at: '', updated_at: '' })
  vi.mocked(listChatMessages).mockResolvedValue({ items: [], has_more: false })
  vi.mocked(sendChatMessage).mockResolvedValue({ answer: 'Phản hồi đã lưu', sources: [] })
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: true, media: query,
    onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(),
    removeEventListener: vi.fn(), dispatchEvent: () => false }))
})

describe('Navbar and persistent floating chatbot', () => {
  it('opens on hover, stays open over the menu, closes on leave, and reuses role filtering', async () => {
    const user = userEvent.setup()
    mount()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Quản lý' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Công việc bác sĩ' })).not.toBeInTheDocument()
    const explore = screen.getByRole('button', { name: 'Khám phá' })
    await user.hover(explore)
    const doctors = screen.getByRole('menuitem', { name: 'Bác sĩ' })
    await user.hover(doctors)
    expect(doctors).toBeVisible()
    await user.click(doctors)
    expect(screen.getByText('Danh sách bác sĩ')).toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await user.hover(explore)
    await user.unhover(explore)
    await waitFor(() => expect(explore).toHaveAttribute('aria-expanded', 'false'))
    expect(screen.queryByRole('menuitem', { name: 'Chatbot' })).not.toBeInTheDocument()
  })

  it('supports keyboard navigation and Escape', async () => {
    const user = userEvent.setup()
    mount()
    const button = screen.getByRole('button', { name: 'Khám phá' })
    button.focus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Trang chủ' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps the floating conversation when minimized and navigating to another page', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Mở chatbot' }))
    await user.type(await screen.findByLabelText('Tin nhắn'), 'Xin chào')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))
    expect(await screen.findByText('Phản hồi đã lưu')).toBeVisible()
    const sent = vi.mocked(sendChatMessage).mock.calls[0][0]
    expect(sent).toMatchObject({ conversation_id: 'conv-new', client_message_id: expect.any(String), history: [] })
    await user.click(screen.getByRole('button', { name: 'Ẩn chatbot' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.hover(screen.getByRole('button', { name: 'Khám phá' }))
    await user.click(screen.getByRole('menuitem', { name: 'Bác sĩ' }))
    await user.click(screen.getByRole('button', { name: 'Mở chatbot' }))
    expect(screen.getByText('Phản hồi đã lưu')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Mở rộng cửa sổ' }))
    expect(screen.getByRole('button', { name: 'Thu nhỏ cửa sổ' })).toBeVisible()
  })

  it('restores messages, sources and warnings without reactivating historical booking tokens', async () => {
    vi.mocked(listConversations).mockResolvedValue([{ id: 'old', title: 'Tra cứu cũ', created_at: '', updated_at: '' }])
    vi.mocked(listChatMessages).mockResolvedValue({ items: [{ id: 'msg', request_id: 'req', role: 'assistant',
      content: 'Thông tin lịch khám cũ', status: 'COMPLETED', display_metadata: { sources: [
        { document_id: 'doc', title: 'Tài liệu nguồn', category: null, source_name: null, article_id: null, page: 2 },
      ] } }], has_more: false })
    mount(false)
    expect(await screen.findByText('Thông tin lịch khám cũ')).toBeVisible()
    await userEvent.click(screen.getByText('Nguồn tham khảo'))
    expect(screen.getByText(/Tài liệu nguồn/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Xác nhận đặt lịch' })).not.toBeInTheDocument()
    expect(sendChatMessage).not.toHaveBeenCalled()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '+ Cuộc trò chuyện mới' }))
    expect(screen.queryByText('Thông tin lịch khám cũ')).not.toBeInTheDocument()
  })

  it('clears the old user widget state when the account changes', async () => {
    const user = userEvent.setup()
    const view = mount()
    await user.click(screen.getByRole('button', { name: 'Mở chatbot' }))
    expect(await screen.findByLabelText('Tin nhắn')).toBeVisible()
    view.unmount()
    auth.user = { id: 'patient-b', full_name: 'Tài khoản khác', roles: ['PATIENT'] }
    mount()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows history failure and retries the same message identifier', async () => {
    const user = userEvent.setup()
    vi.mocked(sendChatMessage).mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ answer: 'Đã thử lại', sources: [] })
    mount(false)
    await user.type(screen.getByLabelText('Tin nhắn'), 'Tin nhắn kiểm thử')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))
    await user.click(await screen.findByRole('button', { name: 'Thử lại' }))
    await screen.findByText('Đã thử lại')
    expect(vi.mocked(sendChatMessage).mock.calls[0][0]).toEqual(vi.mocked(sendChatMessage).mock.calls[1][0])
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(within(screen.getByRole('log')).getAllByText('Tin nhắn kiểm thử')).toHaveLength(1)
  })

  it('mobile menu opens by click rather than hover', async () => {
    vi.mocked(window.matchMedia).mockImplementation((query) => ({ matches: false, media: query,
      onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(),
      removeEventListener: vi.fn(), dispatchEvent: () => false }))
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Mở menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Khám phá' }))
    expect(screen.getByRole('menuitem', { name: 'Bác sĩ' })).toBeVisible()
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Quản lý bác sĩ' })).not.toBeInTheDocument())
  })

  it('requires confirmation before deleting a conversation and preserves the remaining history', async () => {
    const user = userEvent.setup()
    const first = { id: 'first', title: 'Tra cứu thứ nhất', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
    const second = { ...first, id: 'second', title: 'Tra cứu thứ hai' }
    vi.mocked(listConversations).mockResolvedValue([first, second])
    vi.mocked(listChatMessages).mockResolvedValue({ items: [{ id: 'm', request_id: 'r', role: 'assistant', content: 'Nội dung riêng', status: 'COMPLETED', display_metadata: {} }], has_more: false })
    vi.mocked(deleteConversation).mockResolvedValue({ deleted_count: 1 })
    mount(false)
    await screen.findByText('Nội dung riêng')
    await user.click(screen.getByRole('button', { name: 'Lịch sử trò chuyện' }))
    await user.click(screen.getByRole('button', { name: 'Xóa cuộc trò chuyện Tra cứu thứ nhất' }))
    expect(deleteConversation).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Giữ lại' }))
    expect(deleteConversation).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Xóa cuộc trò chuyện Tra cứu thứ nhất' }))
    vi.mocked(listConversations).mockResolvedValue([second])
    await user.click(screen.getByRole('button', { name: 'Xóa vĩnh viễn' }))
    expect(await screen.findByText('Đã xóa 1 cuộc trò chuyện.')).toBeVisible()
    expect(deleteConversation).toHaveBeenCalledWith('first')
    expect(screen.queryByText('Nội dung riêng')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lịch sử trò chuyện' }))
    expect(screen.queryByRole('button', { name: 'Xóa cuộc trò chuyện Tra cứu thứ nhất' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xóa cuộc trò chuyện Tra cứu thứ hai' })).toBeVisible()
  })

  it('handles delete-all conflict without hiding history, then clears after confirmation', async () => {
    const user = userEvent.setup()
    vi.mocked(listConversations).mockResolvedValue([{ id: 'a', title: 'Hội thoại đang có', created_at: '', updated_at: '' }])
    vi.mocked(deleteConversation).mockRejectedValueOnce(Object.assign(new Error('pending'), {
      isAxiosError: true, response: { status: 409, data: { error: { code: 'chat_in_progress', detail: 'Hội thoại đang xử lý.' } } },
    })).mockResolvedValueOnce({ deleted_count: 1 })
    mount(false)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Lịch sử trò chuyện' }))
    await user.click(screen.getByRole('button', { name: 'Xóa tất cả' }))
    await user.click(screen.getByRole('button', { name: 'Xóa vĩnh viễn' }))
    expect(await screen.findByText('Một cuộc trò chuyện đang được xử lý. Vui lòng thử lại sau khi có phản hồi.')).toBeVisible()
    expect(screen.getByRole('dialog', { name: 'Xóa toàn bộ lịch sử?' })).toBeVisible()
    vi.mocked(listConversations).mockResolvedValue([])
    await user.click(screen.getByRole('button', { name: 'Xóa vĩnh viễn' }))
    expect(await screen.findByText('Đã xóa 1 cuộc trò chuyện.')).toBeVisible()
    expect(deleteConversation).toHaveBeenLastCalledWith(undefined)
  })

  it('shows slot cards but routes selection back through chat, never books automatically', async () => {
    const user = userEvent.setup()
    vi.mocked(sendChatMessage).mockResolvedValue({ answer: 'Có lịch khám phù hợp.', sources: [], tool_results: [
      { name: 'available_slots', status: 'SUCCESS', data: { items: [{ slot_id: 'hidden-slot-id', doctor_name: 'BS. Nguyễn An', specialty_name: 'Nội tổng quát', start_at: '2099-01-01T01:00:00Z' }] } },
    ] })
    mount(false)
    await user.type(screen.getByLabelText('Tin nhắn'), 'Tìm lịch khám')
    await user.click(screen.getByRole('button', { name: 'Gửi' }))
    await user.click(await screen.findByRole('button', { name: 'Chọn lịch' }))
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(2))
    expect(vi.mocked(sendChatMessage).mock.calls[1][0].message).toContain('BS. Nguyễn An')
    expect(vi.mocked(sendChatMessage).mock.calls[1][0].message).not.toContain('hidden-slot-id')
    expect(confirmChatBooking).not.toHaveBeenCalled()
  })
})
