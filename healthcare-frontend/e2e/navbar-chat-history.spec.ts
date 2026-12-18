import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

test.use({ viewport: { width: 1440, height: 1000 } })

test('hover navbar and floating history survive navigation, reload and login with real PostgreSQL', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const email = `nav-chat-${randomUUID()}@example.invalid`
  const password = `${randomUUID()}Aa1`
  try {
    await page.goto('/register')
    await page.getByLabel('Họ và tên').fill('Người dùng kiểm thử hội thoại')
    await page.getByLabel('Số điện thoại').fill('0901234567')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Mật khẩu').fill(password)
    await page.getByRole('button', { name: 'Tạo tài khoản' }).click()
    await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible()

    await page.getByRole('button', { name: 'Khám phá' }).hover()
    const doctors = page.getByRole('menuitem', { name: 'Bác sĩ', exact: true })
    await doctors.hover()
    await expect(doctors).toBeVisible()
    await doctors.click()
    await expect(page.getByRole('heading', { name: 'Đội ngũ bác sĩ', exact: true })).toBeVisible()
    await expect(page.locator('aside')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('navbar-desktop.png') })

    await page.getByRole('button', { name: 'Mở chatbot', exact: true }).click()
    let chat = page.getByRole('dialog', { name: 'Trợ lý sức khỏe' })
    await expect(chat.getByText('Bạn cần hỗ trợ điều gì?', { exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('chat-empty-desktop.png') })
    await chat.getByLabel('Tin nhắn', { exact: true }).fill('Tôi đang bị khó thở dữ dội')
    await expect(chat.getByRole('button', { name: 'Gửi', exact: true })).toBeEnabled()
    const sent = page.waitForResponse((response) => response.url().endsWith('/chat/messages') && response.request().method() === 'POST')
    await chat.getByRole('button', { name: 'Gửi', exact: true }).click()
    const reply = await sent
    expect(reply.status()).toBe(200)
    const cid = reply.request().postDataJSON().conversation_id
    await expect(chat.getByLabel('Cảnh báo an toàn khẩn cấp')).toBeVisible()
    await expect(chat.getByText('Yêu cầu hỗ trợ đang chờ nhân viên tiếp nhận.', { exact: true })).toBeVisible()
    await expect(chat.getByRole('button', { name: 'Gửi', exact: true })).toBeEnabled()
    await page.screenshot({ path: testInfo.outputPath('chat-floating-desktop.png') })
    await chat.getByRole('button', { name: 'Lịch sử trò chuyện', exact: true }).click()
    await page.screenshot({ path: testInfo.outputPath('chat-history-desktop.png') })
    await chat.getByRole('button', { name: 'Quay lại cuộc trò chuyện', exact: true }).click()

    await chat.getByRole('button', { name: 'Ẩn chatbot', exact: true }).click()
    await page.getByRole('button', { name: 'Dịch vụ của tôi' }).hover()
    await page.getByRole('menuitem', { name: 'Lịch hẹn của tôi', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Lịch hẹn của tôi', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Mở chatbot', exact: true }).click()
    await expect(chat.getByLabel('Cảnh báo an toàn khẩn cấp')).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: 'Mở chatbot', exact: true }).click()
    chat = page.getByRole('dialog', { name: 'Trợ lý sức khỏe' })
    await expect(chat.getByLabel('Cảnh báo an toàn khẩn cấp')).toBeVisible()
    const history = await page.request.get(`http://localhost:8013/api/v1/chat/conversations/${cid}/messages`)
    expect(history.status()).toBe(200)
    const stored = await history.json()
    expect(stored.items).toHaveLength(2)
    expect(stored.items.every((message: { status: string }) => message.status === 'COMPLETED')).toBeTruthy()
    expect(JSON.stringify(stored)).not.toContain('confirmation_token')

    await page.getByRole('button', { name: 'Đăng xuất' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect((await page.request.get(`http://localhost:8013/api/v1/chat/conversations/${cid}/messages`)).status()).toBe(401)
    await page.goto('/login')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Mật khẩu').fill(password)
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).last().click()
    await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible()
    await page.getByRole('button', { name: 'Mở chatbot', exact: true }).click()
    await expect(page.getByRole('dialog').getByLabel('Cảnh báo an toàn khẩn cấp')).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
    await page.screenshot({ path: testInfo.outputPath('chat-floating-mobile.png') })
    await page.getByRole('button', { name: 'Ẩn chatbot', exact: true }).click()
    await page.getByRole('button', { name: 'Mở menu', exact: true }).click()
    await page.getByRole('button', { name: 'Khám phá' }).click()
    await expect(page.getByRole('menuitem', { name: 'Bác sĩ', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Mở menu', exact: true }).click()
    await page.getByRole('button', { name: 'Mở chatbot', exact: true }).click()
    chat = page.getByRole('dialog', { name: 'Trợ lý sức khỏe', exact: true })
    await chat.getByRole('button', { name: 'Lịch sử trò chuyện', exact: true }).click()
    await page.screenshot({ path: testInfo.outputPath('chat-history-mobile.png') })
    await chat.getByRole('button', { name: /Xóa cuộc trò chuyện/ }).click()
    const deletion = page.getByRole('dialog', { name: 'Xóa cuộc trò chuyện?', exact: true })
    await deletion.getByRole('button', { name: 'Giữ lại', exact: true }).click()
    expect((await page.request.get(`http://localhost:8013/api/v1/chat/conversations/${cid}/messages`)).status()).toBe(200)
    await chat.getByRole('button', { name: /Xóa cuộc trò chuyện/ }).click()
    await deletion.getByRole('button', { name: 'Xóa vĩnh viễn', exact: true }).click()
    await expect(chat.getByText('Đã xóa 1 cuộc trò chuyện.', { exact: true })).toBeVisible()
    expect((await page.request.get(`http://localhost:8013/api/v1/chat/conversations/${cid}/messages`)).status()).toBe(404)
    await page.reload()
    await page.getByRole('button', { name: 'Mở chatbot', exact: true }).click()
    chat = page.getByRole('dialog', { name: 'Trợ lý sức khỏe', exact: true })
    await expect(chat.getByText('Bạn cần hỗ trợ điều gì?', { exact: true })).toBeVisible()
    await chat.getByLabel('Tin nhắn', { exact: true }).fill('Tôi đang bị khó thở dữ dội')
    await chat.getByRole('button', { name: 'Gửi', exact: true }).click()
    await expect(chat.getByLabel('Cảnh báo an toàn khẩn cấp')).toBeVisible()
    await expect(chat.getByRole('button', { name: 'Gửi', exact: true })).toBeEnabled()
    await chat.getByRole('button', { name: 'Lịch sử trò chuyện', exact: true }).click()
    await chat.getByRole('button', { name: 'Xóa tất cả', exact: true }).click()
    await page.getByRole('dialog', { name: 'Xóa toàn bộ lịch sử?', exact: true })
      .getByRole('button', { name: 'Xóa vĩnh viễn', exact: true }).click()
    await expect(chat.getByText('Đã xóa 1 cuộc trò chuyện.', { exact: true })).toBeVisible()
    expect(await (await page.request.get('http://localhost:8013/api/v1/chat/conversations')).json()).toEqual([])
  } finally {
    // Remove only this run's synthetic account and associated chat/handoff artifacts.
    const backend = path.resolve('..', 'healthcare-backend')
    const script = `
from sqlalchemy import select, delete
from app.core.database import get_session_factory
from app.models import User, UserRole, RefreshSession, AuditLog, HandoffRequest, ChatConversation
with get_session_factory()() as db:
    uid = db.scalar(select(User.id).where(User.email == ${JSON.stringify(email)}))
    if uid:
        db.execute(delete(ChatConversation).where(ChatConversation.user_id == uid))
        db.execute(delete(AuditLog).where(AuditLog.actor_user_id == uid))
        db.execute(delete(HandoffRequest).where(HandoffRequest.requester_id == uid))
        db.execute(delete(RefreshSession).where(RefreshSession.user_id == uid))
        db.execute(delete(UserRole).where(UserRole.user_id == uid))
        db.execute(delete(User).where(User.id == uid))
        db.commit()
`
    execFileSync(path.join(backend, '.venv', 'Scripts', 'python.exe'), ['-c', script], { cwd: backend, stdio: 'pipe' })
  }
})
