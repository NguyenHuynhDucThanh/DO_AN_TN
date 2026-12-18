import { Box, Fab, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'

const ChatPanel = lazy(() => import('./ChatPage').then((module) => ({ default: module.ChatPage })))

export function ChatWidget() {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const launcher = useRef<HTMLButtonElement>(null)
  const previouslyOpen = useRef(false)
  useEffect(() => {
    if (!open && previouslyOpen.current) launcher.current?.focus()
    previouslyOpen.current = open
  }, [open])
  const minimize = () => { setOpen(false); window.speechSynthesis?.cancel() }

  return <>
    {opened && <Paper role="dialog" aria-label="Trợ lý sức khỏe" variant="outlined"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); minimize() } }}
      sx={{ display: open ? 'flex' : 'none', flexDirection: 'column', position: 'fixed',
        zIndex: 1202, right: 0, top: { xs: 60, sm: 66 }, bottom: 0,
        width: expanded ? 'min(900px, 100vw)' : 'min(500px, 100vw)',
        boxShadow: '-4px 0 20px rgba(30,60,50,.06)', borderRadius: 0, bgcolor: '#fbfcf9', overflow: 'hidden' }}>
      <Stack direction="row" sx={{ px: 2.5, py: 1.5, bgcolor: '#fff', color: 'text.primary', borderBottom: '1px solid #e3ebe7', alignItems: 'center', gap: 1 }}>
        <Box aria-hidden sx={{ color: 'primary.main', fontSize: 25, lineHeight: 1 }}>✚</Box>
        <Typography sx={{ flex: 1, fontWeight: 750 }}>Trợ lý sức khỏe</Typography>
        <Tooltip title={expanded ? 'Thu nhỏ cửa sổ' : 'Mở rộng cửa sổ'}>
          <IconButton color="inherit" aria-label={expanded ? 'Thu nhỏ cửa sổ' : 'Mở rộng cửa sổ'}
            onClick={() => setExpanded((value) => !value)}>⛶</IconButton>
        </Tooltip>
        <IconButton color="inherit" aria-label="Ẩn chatbot" onClick={minimize}>×</IconButton>
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: { xs: 2, sm: 2.5 }, py: 1.5 }}>
        <Suspense fallback={<Typography role="status">Đang mở chatbot…</Typography>}>
          <ChatPanel compact={!expanded} embedded active={open} />
        </Suspense>
      </Box>
    </Paper>}
    <Tooltip title={open ? 'Ẩn chatbot' : 'Mở chatbot'}>
      <Fab ref={launcher} color="primary" aria-label={open ? 'Ẩn cửa sổ chatbot' : 'Mở chatbot'}
        aria-expanded={open} onClick={() => { if (open) minimize(); else { setOpened(true); setOpen(true) } }}
        sx={{ display: open ? 'none' : 'inline-flex', position: 'fixed', right: { xs: 16, sm: 28 }, bottom: 20, zIndex: 1201 }}>
        <svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M20 11.5a8 8 0 0 1-8 8H5l-3 2v-7A8 8 0 1 1 20 11.5Z" />
          <path d="M7 10h8M7 14h5" />
        </svg>
      </Fab>
    </Tooltip>
  </>
}
