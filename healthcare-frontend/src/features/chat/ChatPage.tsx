import { zodResolver } from '@hookform/resolvers/zod'
import { Alert, Box, Button, CircularProgress, Divider, IconButton, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { parseApiError } from '../../api/errors'
import { PageHeader } from '../../components/PageHeader'
import { Link as RouterLink } from 'react-router-dom'
import { ConversationHistory } from './ConversationHistory'
import { ChatToolCards } from './ChatToolCards'
import {
  confirmChatBooking,
  createConversation,
  listConversations,
  listChatMessages,
  sendChatMessage,
  type BookingConfirmation,
  type ChatMessage,
  type ChatRequest,
  type ChatSource,
  type RiskAlert,
  type ToolResult,
} from './api'
import { SpeakButton, VoiceControls } from './VoiceControls'

const chatSchema = z.object({
  message: z.string().trim().min(1, 'Hãy nhập nội dung cần hỏi.').max(4000, 'Tin nhắn tối đa 4.000 ký tự.'),
})

type ChatForm = z.infer<typeof chatSchema>
type UiChatMessage = ChatMessage & {
  sources?: ChatSource[]
  riskAlert?: RiskAlert | null
  toolResults?: ToolResult[]
}

function appointmentReference(id: string) {
  return `LH-${id.replaceAll('-', '').slice(0, 8).toUpperCase()}`
}

export function ChatPage({ compact = false, active = true, embedded = false }: { compact?: boolean; active?: boolean; embedded?: boolean }) {
  const panel = compact || embedded
  const queryClient = useQueryClient()
  const [localMessages, setMessages] = useState<UiChatMessage[]>([])
  const [selection, setSelection] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const conversations = useInfiniteQuery({
    queryKey: ['chat-conversations'], initialPageParam: 0,
    queryFn: ({ pageParam }) => listConversations(pageParam),
    getNextPageParam: (lastPage, pages) => lastPage.length === 30 ? pages.length * 30 : undefined,
  })
  const conversationList = conversations.data?.pages.flat() ?? []
  const conversationId = selection === 'new' ? null : selection ?? conversationList[0]?.id ?? null
  const stored = useInfiniteQuery({
    queryKey: ['chat-messages', conversationId], enabled: Boolean(conversationId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listChatMessages(conversationId!, pageParam),
    getNextPageParam: (lastPage, pages) => lastPage.has_more ? pages.length * 50 : undefined,
  })
  const storedMessages: UiChatMessage[] = stored.data?.pages.slice().reverse().flatMap((page) => page.items.map((message) => ({
    ...message, sources: message.display_metadata.sources, riskAlert: message.display_metadata.risk_alert,
    toolResults: message.display_metadata.tool_results,
  }))) ?? []
  const messages = [...storedMessages, ...localMessages.filter((message) => !storedMessages.some(
    (saved) => saved.request_id === message.request_id && saved.role === message.role,
  ))]
  const lastMessage = messages.at(-1)
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [lastMessage?.request_id, lastMessage?.role, lastMessage?.content])
  const [lastRequest, setLastRequest] = useState<ChatRequest | null>(null)
  const [confirmation, setConfirmation] = useState<BookingConfirmation | null>(null)
  const { control, handleSubmit, reset, setValue, setFocus } = useForm<ChatForm>({
    resolver: zodResolver(chatSchema),
    defaultValues: { message: '' },
  })
  const mutation = useMutation({
    mutationFn: async (payload: ChatRequest) => {
      const id = payload.conversation_id ?? (await createConversation()).id
      const request = { ...payload, conversation_id: id }
      setSelection(id)
      setLastRequest(request)
      return sendChatMessage(request)
    },
    onSuccess: (response, request) => {
      setMessages((current) => [...current, {
        role: 'assistant',
        request_id: request.client_message_id,
        content: response.answer,
        sources: response.sources,
        riskAlert: response.risk_alert,
        toolResults: response.tool_results,
      }])
      setConfirmation(response.booking_confirmation ?? null)
      logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat-conversations'] })
      void queryClient.invalidateQueries({ queryKey: ['chat-messages'] })
    },
  })
  const confirmMutation = useMutation({
    mutationFn: (token: string) => confirmChatBooking(token, conversationId ?? undefined),
    onSuccess: (response) => {
      setConfirmation(null)
      setMessages((current) => [...current, {
        role: 'assistant',
        request_id: response.appointment_id,
        content: `Đặt lịch thành công. Mã lịch hẹn: ${appointmentReference(response.appointment_id)}`,
      }])
      void queryClient.invalidateQueries({ queryKey: ['chat-messages', conversationId] })
      void queryClient.invalidateQueries({ queryKey: ['appointments'] })
      void queryClient.invalidateQueries({ queryKey: ['slots'] })
    },
  })

  const sendText = (message: string) => {
    const payload: ChatRequest = {
      message: message.trim(),
      history: [], // Backend loads the bounded context from this user's stored conversation.
      use_rag: true,
      client_message_id: crypto.randomUUID(),
      ...(conversationId ? { conversation_id: conversationId } : {}),
    }
    setConfirmation(null)
    setMessages((current) => [...current, { role: 'user', content: payload.message, request_id: payload.client_message_id }])
    setLastRequest(payload)
    mutation.mutate(payload)
    reset()
  }
  const submit = handleSubmit(({ message }) => sendText(message))

  const retry = () => {
    if (lastRequest) mutation.mutate(lastRequest)
  }
  const parsedError = mutation.error ? parseApiError(mutation.error) : null
  const unavailable = parsedError?.code?.startsWith('chatbot_') || parsedError?.code?.startsWith('rag_')
  const busy = mutation.isPending || confirmMutation.isPending
  const changeConversation = (id: string) => {
    setSelection(id)
    setMessages([])
    setLastRequest(null)
    setConfirmation(null)
    setHistoryOpen(false)
    setNotice(null)
    mutation.reset()
    confirmMutation.reset()
    reset()
  }

  return (
    <Stack spacing={panel ? 1 : 2.5} sx={{ maxWidth: 960, mx: 'auto', minWidth: 0,
      ...(panel ? { height: '100%', minHeight: 0, '& > :not([data-chat-scroll])': { flexShrink: 0 } } : {}) }}>
      {!panel && <PageHeader
        eyebrow="Hỗ trợ sức khỏe"
        title="Chatbot thông tin sức khỏe"
        description="Hỏi thông tin sức khỏe phổ thông, tìm bác sĩ và lịch khám phù hợp. Bạn luôn được yêu cầu xác nhận trước khi đặt lịch."
      />}

      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', pb: 1, borderBottom: '1px solid #e5ece9' }}>
        <Button disabled={busy} variant="text" onClick={() => changeConversation('new')}
          sx={{ color: 'text.primary', px: 0.5, fontWeight: 650 }}>+ Cuộc trò chuyện mới</Button>
        <Tooltip title={historyOpen ? 'Quay lại cuộc trò chuyện' : 'Lịch sử trò chuyện'}>
          <IconButton aria-label={historyOpen ? 'Quay lại cuộc trò chuyện' : 'Lịch sử trò chuyện'}
            aria-pressed={historyOpen} onClick={() => setHistoryOpen((value) => !value)}
            sx={{ bgcolor: historyOpen ? '#e5f1ed' : 'transparent' }}>
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
            </svg>
          </IconButton>
        </Tooltip>
      </Stack>
      {notice && <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert>}
      {(conversations.error || stored.error) && <Alert severity="error" action={<Button onClick={() => {
        void conversations.refetch()
        if (conversationId) void stored.refetch()
      }}>Tải lại</Button>}>Không tải được lịch sử trò chuyện. Vui lòng thử lại.</Alert>}

      {!historyOpen && <Box component="details" sx={{ color: 'text.secondary', fontSize: '0.8rem', py: 0.25 }}>
        <Box component="summary" sx={{ cursor: 'pointer' }}>Thông tin tham khảo, không thay thế bác sĩ</Box>
        <Typography variant="caption" component="p" sx={{ mt: 0.75 }}>
          Chatbot không chẩn đoán và không kê đơn. Không nhập thông tin định danh hoặc nội dung hồ sơ khám riêng tư.
        </Typography>
      </Box>}

      <Paper
        ref={logRef}
        variant="outlined"
        role={historyOpen ? 'region' : 'log'}
        data-chat-scroll
        aria-label={historyOpen ? 'Nội dung lịch sử trò chuyện' : undefined}
        aria-live="polite"
        sx={{ minHeight: panel ? 100 : 400, maxHeight: panel ? undefined : 590,
          flex: panel ? '1 1 0' : undefined, overflowY: 'auto', px: 0.5, py: 1, bgcolor: 'transparent', border: 0, borderRadius: 0 }}
      >
        {historyOpen ? <ConversationHistory
          items={conversationList} activeId={conversationId} busy={busy} hasMore={Boolean(conversations.hasNextPage)}
          loadingMore={conversations.isFetchingNextPage} onMore={() => void conversations.fetchNextPage()}
          onSelect={changeConversation} onDeleted={(id, count) => {
            if (!id || id === conversationId) changeConversation('new')
            setNotice(`Đã xóa ${count} cuộc trò chuyện.`)
          }} /> : stored.isLoading && conversationId ? <Typography role="status">Đang tải cuộc trò chuyện…</Typography> : messages.length === 0 ? (
          <Stack spacing={2} sx={{ minHeight: 250, justifyContent: 'center', alignItems: 'flex-start', py: 3 }}>
            <Box aria-hidden sx={{ width: 46, height: 46, borderRadius: 1, bgcolor: '#e8f1ed', color: 'primary.dark', display: 'grid', placeItems: 'center', fontSize: 30 }}>+</Box>
            <Typography variant="h3" sx={{ fontSize: '1.4rem', maxWidth: 300 }}>Bạn cần hỗ trợ điều gì?</Typography>
            <Typography variant="body2" color="text.secondary">Tra cứu thông tin sức khỏe hoặc cùng tìm một lịch khám phù hợp.</Typography>
            <Stack spacing={1} sx={{ width: '100%' }}>
              <Button variant="outlined" sx={{ justifyContent: 'flex-start', py: 1.25 }}
                onClick={() => { setValue('message', 'Tôi muốn tìm lịch khám phù hợp.'); setFocus('message') }}>Tìm lịch khám</Button>
              <Button variant="outlined" sx={{ justifyContent: 'flex-start', py: 1.25 }}
                onClick={() => { setValue('message', 'Tôi muốn tìm hiểu về '); setFocus('message') }}>Tra cứu thông tin sức khỏe</Button>
              <Button component={RouterLink} to="/handoffs" variant="outlined" sx={{ justifyContent: 'flex-start', py: 1.25 }}>Liên hệ hỗ trợ</Button>
            </Stack>
          </Stack>
        ) : (
          <Stack spacing={2} aria-label="Danh sách tin nhắn">
            {stored.hasNextPage && <Button onClick={() => void stored.fetchNextPage()}
              disabled={stored.isFetchingNextPage}>Tải tin nhắn cũ hơn</Button>}
            {messages.map((message, index) => (
              <Box
                key={`${message.role}-${index}`}
                sx={{
                  alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                  width: message.role === 'assistant' ? '100%' : undefined,
                  maxWidth: message.role === 'user' ? '90%' : '100%',
                  bgcolor: message.role === 'user' ? '#e8f1ed' : 'transparent',
                  color: 'text.primary',
                  px: message.role === 'user' ? 1.75 : 0,
                  py: message.role === 'user' ? 1.25 : 1.5,
                  borderRadius: message.role === 'user' ? 1 : 0,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                  {message.role === 'user' ? 'Bạn' : 'Trợ lý'}
                </Typography>
                {message.status === 'FAILED' && <Button disabled={busy} color="inherit" onClick={() => {
                  const payload: ChatRequest = { message: message.content, history: [], use_rag: true,
                    conversation_id: conversationId!, client_message_id: message.request_id }
                  setLastRequest(payload)
                  mutation.mutate(payload)
                }}>Thử gửi lại tin nhắn</Button>}
                {message.status === 'PENDING' && !mutation.isPending && <Typography variant="caption">
                  Tin nhắn đang được xử lý. Hãy tải lại lịch sử sau ít phút.
                </Typography>}
                {message.riskAlert ? (
                  <Alert severity="error" aria-label="Cảnh báo an toàn khẩn cấp">
                    <Typography sx={{ fontWeight: 700 }}>{message.riskAlert.title}</Typography>
                    <Typography>{message.riskAlert.message}</Typography>
                    <Box component="ul" sx={{ pl: 2.5, my: 1 }}>
                      {message.riskAlert.recommended_actions.map((action) => (
                        <li key={action}><Typography variant="body2">{action}</Typography></li>
                      ))}
                    </Box>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {message.riskAlert.handoff.status === 'PENDING'
                        ? 'Yêu cầu hỗ trợ đang chờ nhân viên tiếp nhận.'
                        : 'Chưa thể tạo yêu cầu hỗ trợ tự động.'}
                    </Typography>
                    <Typography variant="caption">{message.riskAlert.handoff.message}</Typography>
                  </Alert>
                ) : (
                  <Typography>{message.content}</Typography>
                )}
                {message.role === 'assistant' && message.sources && message.sources.length > 0 && (
                  <Box component="details" aria-label="Nguồn tham khảo" sx={{ mt: 1.25, color: 'text.secondary' }}>
                    <Box component="summary" sx={{ cursor: 'pointer', fontSize: '0.8rem', fontWeight: 650 }}>
                      <span>Nguồn tham khảo</span> ({message.sources.length})
                    </Box>
                    <Box component="ol" sx={{ pl: 2.5, mt: 1 }}>
                      {message.sources.map((source, sourceIndex) => <Box component="li" key={sourceIndex} sx={{ mb: 0.75 }}>
                        <Typography variant="caption">{source.title ?? source.source_name ?? 'Tài liệu đã phê duyệt'}
                          {source.page ? ` · Trang ${source.page}` : ''}</Typography>
                      </Box>)}
                    </Box>
                  </Box>
                )}
                {message.role === 'assistant' && message.toolResults && <ChatToolCards
                  results={message.toolResults} disabled={busy} onChoose={sendText}
                  live={localMessages.some((item) => item.role === 'assistant' && item.request_id === message.request_id)} />}
                {message.role === 'assistant' && <SpeakButton text={message.content} />}
              </Box>
            ))}
            {mutation.isPending && (
              <Stack role="status" direction="row" spacing={1} sx={{ alignItems: 'center', px: 1 }}>
                <CircularProgress size={20} />
                <Typography color="text.secondary">Chatbot đang trả lời…</Typography>
              </Stack>
            )}
          </Stack>
        )}
      </Paper>

      {confirmation && !historyOpen && (
        <Paper variant="outlined" sx={{ p: panel ? 1.5 : { xs: 2, md: 3 }, maxHeight: panel ? 190 : undefined,
          overflowY: 'auto', borderColor: 'primary.main', bgcolor: '#f7fbfa' }} aria-label="Xác nhận đặt lịch">
          <Stack spacing={1.25}>
            <Typography variant="h3">Xác nhận đặt lịch</Typography>
            <Divider />
            <Typography><strong>Bác sĩ:</strong> {confirmation.doctor_name}</Typography>
            <Typography><strong>Chuyên khoa:</strong> {confirmation.specialty_name}</Typography>
            <Typography><strong>Ngày:</strong> {new Date(confirmation.start_at).toLocaleDateString('vi-VN')}</Typography>
            <Typography>
              <strong>Thời gian:</strong>{' '}
              {new Date(confirmation.start_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
              {' – '}
              {new Date(confirmation.end_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <Button
                variant="contained"
                disabled={confirmMutation.isPending}
                onClick={() => confirmMutation.mutate(confirmation.confirmation_token)}
              >
                {confirmMutation.isPending ? 'Đang đặt lịch…' : 'Xác nhận đặt lịch'}
              </Button>
              <Button variant="text" disabled={confirmMutation.isPending} onClick={() => setConfirmation(null)}>
                Không đặt
              </Button>
            </Stack>
          </Stack>
        </Paper>
      )}

      {confirmMutation.error && (
        <Alert severity="error">
          {parseApiError(confirmMutation.error).status === 409
            ? 'Khung giờ này vừa được người khác đặt. Hãy yêu cầu chatbot tìm khung giờ khác.'
            : parseApiError(confirmMutation.error).message}
        </Alert>
      )}

      {parsedError && (
        <Alert
          severity="error"
          action={<Button onClick={retry} disabled={mutation.isPending}>Thử lại</Button>}
        >
          {unavailable ? 'Chatbot tạm thời không khả dụng. Các chức năng đặt lịch và tra cứu thủ công vẫn hoạt động.' : parsedError.message}
        </Alert>
      )}

      {!historyOpen && <Box component="form" onSubmit={submit} noValidate
        sx={{ borderTop: '1px solid #dce7e2', pt: 1.5, bgcolor: '#fbfcf9' }}>
        <Controller name="message" control={control} render={({ field, fieldState }) => (
          <TextField {...field} label="Tin nhắn" placeholder="Nhập nội dung cần hỗ trợ…" multiline minRows={1} maxRows={4}
            fullWidth disabled={busy} error={Boolean(fieldState.error)} helperText={fieldState.error?.message}
            sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'white', borderRadius: 1.5 } }} />
        )} />
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mt: 0.75, gap: 1 }}>
          {active && <VoiceControls compact onTranscript={(transcript) => setValue('message', transcript, { shouldValidate: true })} />}
          <Button type="submit" variant="contained" aria-label={mutation.isPending ? 'Đang gửi…' : 'Gửi'} disabled={busy || conversations.isLoading || Boolean(conversations.error)
            || Boolean(conversationId && (stored.isLoading || stored.error))} sx={{ minWidth: 88, flexShrink: 0 }}>
            {mutation.isPending ? 'Đang gửi…' : 'Gửi ↑'}
          </Button>
        </Stack>
        <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.75 }}>
          Không gửi thông tin định danh hoặc nội dung hồ sơ khám riêng tư.
        </Typography>
      </Box>}
    </Stack>
  )
}
