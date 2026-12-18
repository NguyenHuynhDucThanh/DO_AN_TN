import { Box, Button, Stack, Typography } from '@mui/material'
import type { ToolResult } from './api'

function text(value: unknown) { return typeof value === 'string' ? value : '' }

export function ChatToolCards({ results, live, disabled, onChoose }: {
  results: ToolResult[]; live: boolean; disabled: boolean; onChoose: (message: string) => void
}) {
  const cards = results.filter((result) => result.status === 'SUCCESS'
    && ['available_slots', 'list_doctors', 'search_specialty'].includes(result.name))
  return <Stack spacing={1.25} sx={{ mt: cards.length ? 1.5 : 0 }}>
    {cards.map((result, resultIndex) => {
      const items = Array.isArray(result.data.items) ? result.data.items : []
      return <Stack key={resultIndex} spacing={1}>
        {items.slice(0, 12).map((raw, index) => {
          if (!raw || typeof raw !== 'object') return null
          const item = raw as Record<string, unknown>
          const doctor = text(item.doctor_name) || text(item.full_name)
          const specialty = text(item.specialty_name)
          const start = new Date(text(item.start_at))
          const hasTime = !Number.isNaN(start.getTime())
          const when = hasTime ? start.toLocaleString('vi-VN', {
            dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
          }) : ''
          const label = doctor || text(item.name)
          if (!label) return null
          return <Box key={text(item.slot_id) || text(item.id) || index} sx={{ border: '1px solid #dce9e5', borderLeft: '3px solid',
            borderLeftColor: 'primary.main', bgcolor: '#fff', p: 1.5, borderRadius: 1 }}>
            <Typography sx={{ fontWeight: 700 }}>{label}</Typography>
            {specialty && <Typography variant="body2" color="text.secondary">{specialty}</Typography>}
            {when && <Typography sx={{ mt: 0.5 }}>{when}</Typography>}
            {result.name === 'available_slots' && hasTime && live && <Button size="small" disabled={disabled}
              onClick={() => onChoose(`Tôi muốn đặt lịch với bác sĩ ${doctor}, chuyên khoa ${specialty}, vào ${when}.`)}
              sx={{ mt: 1 }}>Chọn lịch</Button>}
          </Box>
        })}
      </Stack>
    })}
    {!live && cards.length > 0 && <Typography variant="caption" color="text.secondary">
      Thông tin tại thời điểm trả lời. Hãy yêu cầu tra cứu lại để xem lịch hiện tại.
    </Typography>}
  </Stack>
}
