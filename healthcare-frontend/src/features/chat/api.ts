import { apiClient } from '../../api/client'

export type ChatRole = 'user' | 'assistant'

export type ChatMessage = {
  role: ChatRole
  content: string
  request_id?: string
  status?: 'PENDING' | 'COMPLETED' | 'FAILED'
}

export type ChatRequest = {
  message: string
  history: ChatMessage[]
  use_rag?: boolean
  conversation_id?: string
  client_message_id?: string
}

export type Conversation = { id: string; title: string; created_at: string; updated_at: string }
export type StoredMessage = ChatMessage & {
  id: string
  display_metadata: { sources?: ChatSource[]; risk_alert?: RiskAlert | null; tool_results?: ToolResult[] }
}
export type MessageHistory = { items: StoredMessage[]; has_more: boolean }

export async function listConversations(offset = 0) {
  return (await apiClient.get<Conversation[]>('/chat/conversations', { params: { offset, limit: 30 } })).data
}
export async function createConversation() {
  return (await apiClient.post<Conversation>('/chat/conversations')).data
}
export async function deleteConversation(id?: string) {
  return (await apiClient.delete<{ deleted_count: number }>(
    id ? `/chat/conversations/${id}` : '/chat/conversations',
  )).data
}
export async function listChatMessages(conversationId: string, offset = 0) {
  return (await apiClient.get<MessageHistory>(`/chat/conversations/${conversationId}/messages`, {
    params: { offset, limit: 50 },
  })).data
}

export type ChatSource = {
  document_id: string
  title: string | null
  category: string | null
  source_name: string | null
  article_id: string | null
  page: number | null
}

export type ChatResponse = {
  answer: string
  sources: ChatSource[]
  tool_results?: ToolResult[]
  booking_confirmation?: BookingConfirmation | null
  risk_alert?: RiskAlert | null
}

export type RiskAlert = {
  level: 'URGENT'
  title: string
  message: string
  recommended_actions: string[]
  rule_codes: string[]
  handoff: {
    status: 'PENDING' | 'FAILED'
    handoff_id?: string | null
    message: string
  }
}

export type ToolResult = {
  name: string
  status: 'SUCCESS' | 'CONFIRMATION_REQUIRED'
  data: Record<string, unknown>
}

export type BookingConfirmation = {
  status: 'CONFIRMATION_REQUIRED'
  confirmation_token: string
  slot_id: string
  doctor_id: string
  doctor_name: string
  specialty_id: string
  specialty_name: string
  start_at: string
  end_at: string
}

export type BookingConfirmationResponse = {
  status: 'BOOKED'
  appointment_id: string
  slot_id: string
}

export async function sendChatMessage(payload: ChatRequest) {
  // The first Windows CPU request may need to load BGE-M3 into memory before Gemini runs.
  const { data } = await apiClient.post<ChatResponse>('/chat/messages', payload, { timeout: 120_000 })
  return data
}

export async function confirmChatBooking(confirmationToken: string, conversationId?: string) {
  const { data } = await apiClient.post<BookingConfirmationResponse>('/chat/bookings/confirm', {
    confirmation_token: confirmationToken,
    ...(conversationId ? { conversation_id: conversationId } : {}),
  })
  return data
}

export type TranscriptionResponse = {
  transcript: string
  language: string
  duration_seconds: number | null
}

export async function transcribeAudio(audio: Blob) {
  const form = new FormData()
  const extension = audio.type.includes('ogg') ? 'ogg' : audio.type.includes('wav') ? 'wav' : 'webm'
  form.append('audio', audio, `push-to-talk.${extension}`)
  const { data } = await apiClient.post<TranscriptionResponse>('/voice/transcriptions', form, {
    timeout: 100_000,
  })
  return data
}
