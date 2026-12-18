import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider, IconButton, Stack, Typography } from '@mui/material'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { parseApiError } from '../../api/errors'
import { deleteConversation, type Conversation } from './api'

type Props = {
  items: Conversation[]
  activeId: string | null
  busy: boolean
  hasMore: boolean
  loadingMore: boolean
  onMore: () => void
  onSelect: (id: string) => void
  onDeleted: (id: string | undefined, count: number) => void
}

export function ConversationHistory({ items, activeId, busy, hasMore, loadingMore, onMore, onSelect, onDeleted }: Props) {
  const [target, setTarget] = useState<Conversation | 'all' | null>(null)
  const queryClient = useQueryClient()
  const deletion = useMutation({
    mutationFn: (id: string | undefined) => deleteConversation(id),
    onSuccess: async (result, id) => {
      await queryClient.cancelQueries({ queryKey: id ? ['chat-messages', id] : ['chat-messages'] })
      onDeleted(id, result.deleted_count)
      queryClient.removeQueries({ queryKey: id ? ['chat-messages', id] : ['chat-messages'] })
      void queryClient.invalidateQueries({ queryKey: ['chat-conversations'] })
      setTarget(null)
    },
  })
  const chooseDelete = (value: Conversation | 'all') => { deletion.reset(); setTarget(value) }

  return <Stack spacing={2} sx={{ py: 2 }}>
    <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
      <Typography variant="h3">Lịch sử trò chuyện</Typography>
      {items.length > 0 && <Button color="error" size="small" disabled={busy || deletion.isPending}
        onClick={() => chooseDelete('all')}>Xóa tất cả</Button>}
    </Stack>
    <Typography variant="body2" color="text.secondary">Chỉ bạn có thể xem và quản lý các cuộc trò chuyện này.</Typography>
    {items.length === 0 && <Box sx={{ py: 5, textAlign: 'center' }}>
      <Typography>Chưa có cuộc trò chuyện nào.</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Bắt đầu một cuộc trò chuyện mới khi bạn cần hỗ trợ.</Typography>
    </Box>}
    <Box component="ul" aria-label="Danh sách cuộc trò chuyện" sx={{ p: 0, m: 0, listStyle: 'none' }}>
      {items.map((item) => <Box component="li" key={item.id}>
        <Stack direction="row" sx={{ alignItems: 'center', py: 1, bgcolor: activeId === item.id ? '#edf6f4' : 'transparent', borderRadius: 1 }}>
          <Button color="inherit" disabled={busy || deletion.isPending} onClick={() => onSelect(item.id)}
            sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', px: 1.25 }}>
            <Stack sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontWeight: 650, width: '100%', textAlign: 'left' }}>{item.title}</Typography>
              <Typography variant="caption" color="text.secondary">
                {new Date(item.updated_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}
              </Typography>
            </Stack>
          </Button>
          <IconButton aria-label={`Xóa cuộc trò chuyện ${item.title}`} color="error" size="small"
            disabled={busy || deletion.isPending} onClick={() => chooseDelete(item)}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
            </svg>
          </IconButton>
        </Stack><Divider />
      </Box>)}
    </Box>
    {hasMore && <Button disabled={loadingMore || deletion.isPending} onClick={onMore}>Xem thêm cuộc trò chuyện</Button>}
    <Dialog open={target !== null} onClose={() => { if (!deletion.isPending) setTarget(null) }}
      onKeyDown={(event) => event.stopPropagation()}
      aria-labelledby="delete-chat-title" maxWidth="xs" fullWidth transitionDuration={0}>
      <DialogTitle id="delete-chat-title">{target === 'all' ? 'Xóa toàn bộ lịch sử?' : 'Xóa cuộc trò chuyện?'}</DialogTitle>
      <DialogContent>
        <DialogContentText>
          {target === 'all' ? 'Tất cả cuộc trò chuyện và tin nhắn trong tài khoản của bạn sẽ bị xóa vĩnh viễn.'
            : `Cuộc trò chuyện “${target?.title ?? ''}” và các tin nhắn bên trong sẽ bị xóa vĩnh viễn.`}
          {' '}Lịch hẹn, hồ sơ khám và yêu cầu hỗ trợ vẫn được giữ nguyên.
        </DialogContentText>
        {deletion.error && <Alert severity="error" sx={{ mt: 2 }}>{parseApiError(deletion.error).message}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button disabled={deletion.isPending} onClick={() => setTarget(null)}>Giữ lại</Button>
        <Button variant="contained" color="error" disabled={deletion.isPending || busy}
          onClick={() => deletion.mutate(target === 'all' ? undefined : target!.id)}>
          {deletion.isPending ? 'Đang xóa…' : 'Xóa vĩnh viễn'}
        </Button>
      </DialogActions>
    </Dialog>
  </Stack>
}
