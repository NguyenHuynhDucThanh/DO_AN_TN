import {
  AppBar, Box, Button, Chip, ClickAwayListener, Container, IconButton, MenuItem,
  MenuList, Paper, Stack, Toolbar, Typography, useMediaQuery, useTheme,
} from '@mui/material'
import { useEffect, useRef, useState } from 'react'
import { Link as RouterLink, Outlet, useLocation } from 'react-router-dom'
import type { Role } from '../types/domain'
import { DEV_AUTH_ENABLED } from '../api/client'
import { useAuth } from '../features/auth/AuthContext'
import { DevActorSwitcher } from '../features/dev-auth/DevActorSwitcher'
import { ChatWidget } from '../features/chat/ChatWidget'

type NavItem = { label: string; shortLabel: string; to: string; roles?: Role[] }
type NavGroup = { label: string; items: NavItem[] }

const navGroups: NavGroup[] = [
  {
    label: 'Khám phá',
    items: [
      { label: 'Trang chủ', shortLabel: 'TC', to: '/' },
      { label: 'Chuyên khoa', shortLabel: 'CK', to: '/specialties' },
      { label: 'Bác sĩ', shortLabel: 'BS', to: '/doctors' },
    ],
  },
  {
    label: 'Dịch vụ của tôi',
    items: [
      { label: 'Tìm lịch trống', shortLabel: 'LT', to: '/booking', roles: ['PATIENT'] },
      { label: 'Lịch hẹn của tôi', shortLabel: 'LH', to: '/appointments', roles: ['PATIENT'] },
      { label: 'Lịch sử khám', shortLabel: 'HS', to: '/medical-history', roles: ['PATIENT'] },
      { label: 'Yêu cầu hỗ trợ', shortLabel: 'HT', to: '/handoffs', roles: ['PATIENT', 'DOCTOR', 'STAFF', 'ADMIN'] },
    ],
  },
  {
    label: 'Công việc bác sĩ',
    items: [
      { label: 'Lịch làm việc', shortLabel: 'LV', to: '/doctor/schedules', roles: ['DOCTOR'] },
      { label: 'Lịch hẹn phụ trách', shortLabel: 'PT', to: '/doctor/appointments', roles: ['DOCTOR'] },
      { label: 'Tài liệu đóng góp', shortLabel: 'TL', to: '/doctor/contributions', roles: ['DOCTOR'] },
    ],
  },
  {
    label: 'Quản lý',
    items: [
      { label: 'Quản lý chuyên khoa', shortLabel: 'CK', to: '/admin/specialties', roles: ['ADMIN'] },
      { label: 'Quản lý bác sĩ', shortLabel: 'BS', to: '/admin/doctors', roles: ['ADMIN'] },
      { label: 'Tài liệu tri thức', shortLabel: 'TT', to: '/admin/documents', roles: ['ADMIN', 'STAFF'] },
    ],
  },
]

const roleLabels: Record<Role, string> = {
  PATIENT: 'Người bệnh', DOCTOR: 'Bác sĩ', STAFF: 'Nhân viên hỗ trợ', ADMIN: 'Quản trị viên',
}

export function AppShell() {
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'))
  const [mobileOpen, setMobileOpen] = useState(false)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [keyboardMenu, setKeyboardMenu] = useState(false)
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({})
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(hoverTimer.current), [])
  const { user, status, logout } = useAuth()
  const location = useLocation()
  const visibleGroups = navGroups.map((group) => ({ ...group,
    items: group.items.filter((item) => !item.roles || item.roles.some((role) => user?.roles.includes(role))),
  })).filter((group) => group.items.length > 0)
  const primaryRole = user?.roles[0]
  const close = () => { setOpenGroup(null); setKeyboardMenu(false) }

  const navigation = <ClickAwayListener onClickAway={close}>
    <Stack component="nav" aria-label="Điều hướng chính" direction={desktop ? 'row' : 'column'}
      spacing={0.5} sx={{ flex: 1, justifyContent: 'flex-start', minWidth: 0 }}>
      {visibleGroups.map((group, index) => {
        const open = openGroup === group.label
        const selected = group.items.some((item) => item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to))
        return <Box key={group.label} sx={{ position: 'relative' }}
          onMouseEnter={() => {
            clearTimeout(hoverTimer.current)
            if (desktop) { setKeyboardMenu(false); setOpenGroup(group.label) }
          }}
          onMouseLeave={(event) => {
            if (desktop && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
              hoverTimer.current = setTimeout(close, 120)
            }
          }}
          onBlur={(event) => {
            if (keyboardMenu && !event.currentTarget.contains(event.relatedTarget as Node)) close()
          }}>
          <Button ref={(element) => { buttons.current[group.label] = element }}
            aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `nav-menu-${index}` : undefined}
            color={selected ? 'primary' : 'inherit'}
            onClick={() => { setKeyboardMenu(false); setOpenGroup(open ? null : group.label) }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') { event.preventDefault(); setKeyboardMenu(true); setOpenGroup(group.label) }
              if (event.key === 'Escape') close()
            }} sx={{ whiteSpace: 'nowrap', minHeight: 44, px: 1.5, width: desktop ? 'auto' : '100%' }}>
            {group.label}<Box component="span" aria-hidden sx={{ ml: 0.75 }}>▾</Box>
          </Button>
          {open && <Paper variant="outlined" sx={{ position: desktop ? 'absolute' : 'static',
            top: '100%', left: 0, minWidth: 224, zIndex: 1200, boxShadow: desktop ? 3 : 0 }}>
            <MenuList id={`nav-menu-${index}`} aria-label={group.label} autoFocusItem={keyboardMenu}
              onKeyDown={(event) => {
                if (event.key === 'Escape') { close(); buttons.current[group.label]?.focus() }
              }}>
              {group.items.map((item) => <MenuItem key={item.to} component={RouterLink} to={item.to}
                selected={item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)}
                onClick={() => { close(); setMobileOpen(false) }}>{item.label}</MenuItem>)}
            </MenuList>
          </Paper>}
        </Box>
      })}
    </Stack>
  </ClickAwayListener>

  return <Box sx={{ minHeight: '100vh' }}>
    <AppBar position="sticky" elevation={0} color="inherit"
      sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Toolbar sx={{ minHeight: { xs: 60, sm: 66 }, gap: { xs: 1, lg: 3 } }}>
        {!desktop && <IconButton aria-label="Mở menu" aria-expanded={mobileOpen}
          onClick={() => { close(); setMobileOpen((value) => !value) }}>☰</IconButton>}
        <Stack component={RouterLink} to="/" direction="row" spacing={1} color="inherit"
          sx={{ flexGrow: desktop ? 0 : 1, alignItems: 'center', textDecoration: 'none', flexShrink: 0 }}>
          <Box aria-hidden sx={{ width: 34, height: 34, borderRadius: 1.5, display: 'grid',
            placeItems: 'center', bgcolor: 'primary.main', color: 'white', fontWeight: 800 }}>Y</Box>
          <Stack spacing={0}>
            <Typography variant="h6" sx={{ lineHeight: 1.15 }}>Y tế số</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', lg: 'block' } }}>Tra cứu và đặt lịch khám</Typography>
          </Stack>
        </Stack>
        {desktop && navigation}
        {DEV_AUTH_ENABLED && <DevActorSwitcher />}
        {status === 'authenticated' && user ? <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0 }}>
          <Stack sx={{ display: { xs: 'none', lg: 'flex' }, alignItems: 'flex-end', maxWidth: 180 }}>
            <Typography variant="body2" noWrap sx={{ fontWeight: 700, maxWidth: '100%' }}>{user.full_name}</Typography>
            {primaryRole && <Typography variant="caption" color="text.secondary">{roleLabels[primaryRole]}</Typography>}
          </Stack>
          <Button color="inherit" variant="outlined" onClick={() => void logout()}>Đăng xuất</Button>
        </Stack> : status === 'anonymous' ? <Button component={RouterLink} to="/login" variant="contained">Đăng nhập</Button>
          : <Chip size="small" label="Đang xác thực…" />}
      </Toolbar>
      {!desktop && mobileOpen && <Box sx={{ px: 2, pb: 1.5 }}>{navigation}</Box>}
    </AppBar>
    <Container key={`main-${user?.id ?? 'anonymous'}`} component="main" maxWidth="xl"
      sx={{ py: { xs: 3, md: 4.5 }, px: { xs: 2, sm: 3, lg: 4 }, minWidth: 0, pb: 12 }}>
      <Outlet />
    </Container>
    {status === 'authenticated' && user && location.pathname !== '/chat' && <ChatWidget key={`chat-${user.id}`} />}
  </Box>
}
