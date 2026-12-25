import React, { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import api from '../utils/api'
import {
  Alert,
  Avatar,
  Badge,
  Dropdown,
  Layout,
  Menu,
  Space,
  Switch,
  Typography,
  theme,
  Modal,
  Form,
  Grid,
  Input,
  Drawer,
  Button,
  message,
  Popover,
  List,
} from 'antd'
import {
  AppstoreOutlined,
  BankOutlined,
  BellOutlined,
  CheckCircleOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  InboxOutlined,
  KeyOutlined,
  LogoutOutlined,
  MoonOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  SmileOutlined,
  SunOutlined,
  TeamOutlined,
  ToolOutlined,
  UserOutlined,
  UsergroupAddOutlined,
  AppstoreAddOutlined,
  CarOutlined,
  SafetyCertificateOutlined,
  WechatOutlined,
  MessageOutlined,
  MenuOutlined,
  NotificationOutlined,
  LeftOutlined,
  RightOutlined,
  UpOutlined,
  DownOutlined,
  ApiOutlined,
  RobotOutlined, BookOutlined,
  FacebookOutlined,
  CloudUploadOutlined,
  RocketOutlined,
  VideoCameraOutlined,
  DesktopOutlined,
  ExperimentOutlined,
  PictureOutlined,
  MobileOutlined,
} from '@ant-design/icons'
import { useAuth } from '../contexts/AuthContext'
import { useChat } from '../contexts/ChatContext'
import FloatingChatWidget from './chat/FloatingChatWidget'
import ErrorBoundary from './common/ErrorBoundary'
import WebPushModal from './common/WebPushModal'
import { getWebPushStatus, registerServiceWorker, syncAppBadge } from '../utils/webPush'

const { Header, Sider, Content } = Layout
const { Text, Title } = Typography
const { useBreakpoint } = Grid

const MOBILE_ROUTE_TITLES = [
  ['/dashboard', 'Tổng quan'],
  ['/orders', 'Đơn hàng'],
  ['/quotations', 'Báo giá'],
  ['/customers', 'Khách hàng'],
  ['/inventory', 'Kho vận'],
  ['/products', 'Sản phẩm & Dịch vụ'],
  ['/production', 'Sản xuất'],
  ['/delivery', 'Giao hàng'],
  ['/warranty', 'Bảo hành'],
  ['/approvals', 'Phê duyệt'],
  ['/announcements', 'Thông báo nội bộ'],
  ['/internal-chat', 'Chat nội bộ'],
  ['/zalo/inbox', 'Zalo Inbox'],
  ['/zalo/campaigns', 'Chiến dịch ZNS'],
  ['/facebook/inbox', 'Facebook Inbox'],
  ['/facebook/bot', 'Auto Bot Fanpage'],
  ['/live/', 'Live Studio'],
  ['/settings/general', 'Cài đặt & Mẫu báo giá'],
  ['/settings/users', 'Quản lý Nhân viên'],
  ['/settings/departments', 'Quản lý Phòng ban'],
  ['/settings/roles', 'Vai trò & Quyền'],
  ['/settings/factories', 'Nhà máy Sản xuất'],
  ['/settings/zalo-templates', 'Mẫu Zalo ZNS'],
  ['/settings/zalo', 'Cấu hình Zalo OA'],
  ['/settings/facebook', 'Cấu hình Fanpage'],
  ['/settings/website', 'Tích hợp Website'],
  ['/settings/ai-agents', 'Trợ lý AI'],
  ['/settings/ai-knowledge', 'Huấn luyện AI (RAG)'],
  ['/settings/', 'Cài đặt'],
  ['/admin/', 'Quản trị hệ thống'],
]

function getMobilePageTitle(pathname = '') {
  const match = MOBILE_ROUTE_TITLES.find(([prefix]) => pathname.startsWith(prefix))
  return match ? match[1] : 'Fujitech CRM'
}

function MainLayout({ children, isDarkMode, toggleTheme }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { token } = theme.useToken()
  const screens = useBreakpoint()
  const isMobile = screens.lg !== undefined
    ? screens.lg === false
    : (typeof window !== 'undefined' ? window.innerWidth < 992 : false)
  const iosTopSafePadding = 'env(safe-area-inset-top, 0px)'
  const [drawerVisible, setDrawerVisible] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [headerCollapsed, setHeaderCollapsed] = useState(false)
  const isEffectiveHeaderCollapsed = !isMobile && headerCollapsed
  
  const { user, logout, isSuperAdmin, isCompanyAdmin, hasPermission, maintenanceMode, isModuleActive } = useAuth()
  const { totalUnreadCount = 0 } = useChat() || {}

  // ── Thông báo ──────────────────────────────────────────────────
  const [unreadCount, setUnreadCount] = useState(0)
  const [appBadgeCount, setAppBadgeCount] = useState(null)
  const [pendingInventoryCount, setPendingInventoryCount] = useState(0)
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0)
  const [pendingSalesCount, setPendingSalesCount] = useState(0)
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0)
  const [pendingProductionCount, setPendingProductionCount] = useState(0)
  const [pendingDeliveryCount, setPendingDeliveryCount] = useState(0)
  const [unreadAnnouncementsCount, setUnreadAnnouncementsCount] = useState(0)
  const [notifications, setNotifications] = useState([])
  const [notifVisible, setNotifVisible] = useState(false)
  const [pushModalOpen, setPushModalOpen] = useState(false)
  const [pushStatus, setPushStatus] = useState(null)

  React.useEffect(() => {
    const themeMeta = document.querySelector('meta[name="theme-color"]')
    if (themeMeta) {
      themeMeta.setAttribute('content', isDarkMode ? '#0f172a' : '#ffffff')
    }
  }, [isDarkMode])

  React.useEffect(() => {
    if (!isMobile || typeof window === 'undefined') return
    const resetWindowOffset = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0)
      }
    }
    resetWindowOffset()
    const rafId = window.requestAnimationFrame(resetWindowOffset)
    const t1 = window.setTimeout(resetWindowOffset, 150)
    const t2 = window.setTimeout(resetWindowOffset, 400)
    window.addEventListener('pageshow', resetWindowOffset)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.removeEventListener('pageshow', resetWindowOffset)
    }
  }, [isMobile])

  React.useEffect(() => {
    if (!user) return
    registerServiceWorker().catch(() => {})
    getWebPushStatus().then((st) => setPushStatus(st)).catch(() => {})
  }, [user])

  React.useEffect(() => {
    if (!user) return
    const nextBadge = typeof appBadgeCount === 'number' ? appBadgeCount : (unreadCount || 0) + (totalUnreadCount || 0)
    syncAppBadge(nextBadge)
  }, [user, appBadgeCount, unreadCount, totalUnreadCount])

  React.useEffect(() => {
    if (!user) return

    const fetchCounts = () => {
      api.get('/notifications/unread-count/').then(res => {
        setUnreadCount(res.data.unread_count || 0)
        setAppBadgeCount(typeof res.data.app_badge_count === 'number' ? res.data.app_badge_count : null)
        setPendingInventoryCount(res.data.pending_inventory_count || 0)
        setPendingApprovalCount(res.data.pending_approval_count || 0)
        setPendingSalesCount(res.data.pending_sales_count || 0)
        setPendingOrdersCount(res.data.pending_orders_count || 0)
        setPendingProductionCount(res.data.pending_production_count || 0)
        setPendingDeliveryCount(res.data.pending_delivery_count || 0)
        setUnreadAnnouncementsCount(res.data.unread_announcements_count || 0)
      }).catch(() => {})
    }

    // Gọi lần đầu
    fetchCounts()

    // Lắng nghe sự kiện để cập nhật tức thì (ngay sau khi duyệt/xóa)
    window.addEventListener('refresh-notifications', fetchCounts)

    // Lặp lại mỗi 30 giây
    const intervalId = setInterval(fetchCounts, 30000)

    return () => {
      clearInterval(intervalId)
      window.removeEventListener('refresh-notifications', fetchCounts)
    }
  }, [user])

  // ── Menu items (tuỳ theo quyền) ────────────────────────────────
  const menuItems = isSuperAdmin
    ? [
        {
          key: '/admin/dashboard',
          icon: <DashboardOutlined />,
          label: <Link to="/admin/dashboard">Dashboard Hệ thống</Link>,
        },
        {
          key: '/admin/companies',
          icon: <BankOutlined />,
          label: <Link to="/admin/companies">Quản lý Khách hàng SaaS</Link>,
        },
        {
          key: '/admin/users',
          icon: <TeamOutlined />,
          label: <Link to="/admin/users">Quản lý Tài khoản</Link>,
        },
        {
          key: '/admin/settings',
          icon: <SettingOutlined />,
          label: <Link to="/admin/settings">Cấu hình Gói & Hạn mức</Link>,
        },
        {
          key: '/admin/backup-settings',
          icon: <CloudUploadOutlined />,
          label: <Link to="/admin/backup-settings">Backup & Restore</Link>,
        },
        {
          key: '/admin/quotation-templates',
          icon: <FileTextOutlined />,
          label: <Link to="/admin/quotation-templates">Kho Mẫu Báo Giá</Link>,
        },
      ]
    : [
        ...(hasPermission('dashboard.view') ? [{
          key: '/dashboard',
          icon: <DashboardOutlined />,
          label: <Link to="/dashboard">Dashboard</Link>,
        }] : []),
        ...(hasPermission('notifications.view_announcements') ? [{
          key: '/announcements',
          icon: <NotificationOutlined />,
          label: <Link to="/announcements">Thông báo nội bộ {unreadAnnouncementsCount > 0 && <Badge count={unreadAnnouncementsCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('approvals') && hasPermission(['approvals.approve', 'approvals.delete']) ? [{
          key: '/approvals',
          icon: <CheckCircleOutlined />,
          label: <Link to="/approvals">Phê duyệt {pendingApprovalCount > 0 && <Badge count={pendingApprovalCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('crm') && hasPermission('crm.view') ? [{
          key: '/customers',
          icon: <TeamOutlined />,
          label: <Link to="/customers">Khách hàng</Link>,
        }] : []),
        ...(isModuleActive('products') && hasPermission('products.view') ? [{
          key: '/products',
          icon: <InboxOutlined />,
          label: <Link to="/products">Sản phẩm & Dịch vụ</Link>,
        }] : []),
        ...(isModuleActive('sales') && hasPermission('sales.view') ? [{
          key: '/quotations',
          icon: <ShoppingCartOutlined />,
          label: <Link to="/quotations">Bán hàng (Báo giá) {pendingSalesCount > 0 && <Badge count={pendingSalesCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('orders') && hasPermission('orders.view') ? [{
          key: '/orders',
          icon: <FileDoneOutlined />,
          label: <Link to="/orders">Đơn hàng {pendingOrdersCount > 0 && <Badge count={pendingOrdersCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('inventory') && hasPermission('inventory.view') ? [{
          key: '/inventory',
          icon: <DatabaseOutlined />,
          label: <Link to="/inventory">Kho vận {pendingInventoryCount > 0 && <Badge count={pendingInventoryCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('production') && hasPermission('production.view') ? [{
          key: '/production',
          icon: <ToolOutlined />,
          label: <Link to="/production">Sản xuất {pendingProductionCount > 0 && <Badge count={pendingProductionCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('delivery') && hasPermission('delivery.view') ? [{
          key: '/delivery',
          icon: <CarOutlined />,
          label: <Link to="/delivery">Giao hàng {pendingDeliveryCount > 0 && <Badge count={pendingDeliveryCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('warranty') && hasPermission('warranty.view') ? [{
          key: '/warranty',
          icon: <SafetyCertificateOutlined />,
          label: <Link to="/warranty">Bảo hành</Link>,
        }] : []),
        ...(isModuleActive('chat') && hasPermission('chat.view') ? [{
          key: '/internal-chat',
          icon: <MessageOutlined style={{ color: '#0284c7' }} />,
          label: <Link to="/internal-chat">Chat nội bộ {totalUnreadCount > 0 && <Badge count={totalUnreadCount} style={{ marginLeft: 8 }} />}</Link>,
        }] : []),
        ...(isModuleActive('zalo') && (hasPermission('zalo.view') || hasPermission('zalo.config') || hasPermission('zalo.manage_templates') || hasPermission('zalo.campaigns')) ? [{
          key: 'zalo-group',
          icon: <WechatOutlined style={{ color: '#0068ff' }} />,
          label: 'Zalo (Omnichannel)',
          children: [
            ...(hasPermission('zalo.view') ? [{
              key: '/zalo/inbox',
              icon: <WechatOutlined style={{ color: '#0068ff' }} />,
              label: <Link to="/zalo/inbox">Zalo Inbox</Link>,
            }] : []),
            ...(hasPermission('zalo.config') ? [{
              key: '/settings/zalo',
              icon: <SettingOutlined />,
              label: <Link to="/settings/zalo">Cấu hình Zalo OA</Link>,
            }] : []),
            ...(hasPermission('zalo.manage_templates') ? [{
              key: '/settings/zalo-templates',
              icon: <MessageOutlined />,
              label: <Link to="/settings/zalo-templates">Mẫu Zalo ZNS</Link>,
            }] : []),
            ...(hasPermission('zalo.campaigns') ? [{
              key: '/zalo/campaigns',
              icon: <RocketOutlined style={{ color: '#2563eb' }} />,
              label: <Link to="/zalo/campaigns">Chiến dịch ZNS</Link>,
            }] : []),
          ],
        }] : []),
        ...(isModuleActive('facebook') && (hasPermission('facebook.view_inbox') || hasPermission('facebook.manage_config') || hasPermission('facebook.manage_bot')) ? [{
          key: 'facebook-group',
          icon: <span style={{ color: '#1877f2', fontWeight: 900, fontSize: 14 }}>𝐟</span>,
          label: 'Facebook (Omnichannel)',
          children: [
            ...(hasPermission('facebook.view_inbox') ? [{
              key: '/facebook/inbox',
              icon: <span style={{ color: '#1877f2', fontWeight: 900, fontSize: 14 }}>𝐟</span>,
              label: <Link to="/facebook/inbox">Facebook Inbox</Link>,
            }] : []),
            ...(hasPermission('facebook.manage_bot') ? [{
              key: '/facebook/bot',
              icon: <RobotOutlined style={{ color: '#10b981' }} />,
              label: <Link to="/facebook/bot" title="Tự động hóa Fanpage (Facebook Auto Bot)">Auto Bot Fanpage</Link>,
            }] : []),
            ...(hasPermission('facebook.manage_config') ? [{
              key: '/settings/facebook',
              icon: <SettingOutlined />,
              label: <Link to="/settings/facebook" title="Cấu hình kết nối Trang Fanpage">Cấu hình Fanpage</Link>,
            }] : []),
          ],
        }] : []),
        ...(isModuleActive('website_integration') && hasPermission('website_integration.manage') ? [{
          key: '/settings/website',
          icon: <ApiOutlined style={{ color: '#eb2f96' }} />,
          label: <Link to="/settings/website">Tích hợp Website</Link>,
        }] : []),
        ...(isModuleActive('ai_agent') && hasPermission('ai_agent.manage_agents') ? [
          { type: 'divider' },
          {
            key: 'live-group',
            icon: <VideoCameraOutlined style={{ color: '#f5222d' }} />,
            label: 'Live (Livestream)',
            children: [
              {
                key: '/live/dashboard',
                icon: <DashboardOutlined />,
                label: <Link to="/live/dashboard">Live Dashboard</Link>,
              },
              {
                key: '/live/sessions',
                icon: <VideoCameraOutlined />,
                label: <Link to="/live/sessions">Phiên Livestream</Link>,
              },
              {
                key: '/live/platforms',
                icon: <ApiOutlined />,
                label: <Link to="/live/platforms">Kết nối nền tảng</Link>,
              },
              {
                key: '/live/assets',
                icon: <PictureOutlined />,
                label: <Link to="/live/assets">Kho tài nguyên Live</Link>,
              },
              {
                key: '/live/devices',
                icon: <DesktopOutlined />,
                label: <Link to="/live/devices">Máy chủ (Devices)</Link>,
              },
              {
                key: 'live-studio-smart',
                icon: <ExperimentOutlined style={{ color: '#fa8c16' }} />,
                label: (
                  <span
                    onClick={async (e) => {
                      e.stopPropagation()
                      const ACTIVE_STATUSES = ['running', 'paused', 'human_takeover']
                      try {
                        const res = await api.get('/live_sessions/sessions/')
                        const sessions = Array.isArray(res.data) ? res.data : (res.data?.results ?? [])
                        const active = sessions.filter(s => ACTIVE_STATUSES.includes(s.status))
                        if (active.length === 1) {
                          navigate(`/live/studio/${active[0].id}`)
                        } else if (active.length > 1) {
                          navigate('/live/sessions')
                          message.info('Có nhiều phiên LIVE đang hoạt động. Hãy chọn một phiên để mở Live Studio.')
                        } else {
                          navigate('/live/sessions')
                          message.info('Chưa có phiên LIVE đang hoạt động. Hãy chọn một phiên để mở Live Studio.')
                        }
                      } catch {
                        navigate('/live/sessions')
                      }
                    }}
                    style={{ cursor: 'pointer', display: 'block', width: '100%' }}
                  >
                    Live Studio <span style={{ fontSize: 10, color: '#fa8c16', fontWeight: 700 }}>Beta</span>
                  </span>
                ),
              },
            ],
          }
        ] : []),
        ...(isModuleActive('ai_agent') && (hasPermission('ai_agent.view_dashboard') || hasPermission('ai_agent.manage_agents') || hasPermission('ai_agent.manage_knowledge') || hasPermission('ai_agent.manage_keys')) ? [
          { type: 'divider' },
          {
            key: 'tools-group',
            icon: <AppstoreAddOutlined style={{ color: '#fa8c16' }} />,
            label: 'AI Agents',
            children: [
              ...(hasPermission('ai_agent.manage_agents') || hasPermission('ai_agent.manage_keys') || hasPermission('ai_agent.view_dashboard') ? [{
                key: '/settings/ai-agents',
                icon: <RobotOutlined style={{ color: '#52c41a' }} />,
                label: <Link to="/settings/ai-agents">Trợ lý AI</Link>,
              }] : []),
              ...(hasPermission('ai_agent.manage_knowledge') ? [{
                key: '/settings/ai-knowledge',
                icon: <BookOutlined style={{ color: '#1890ff' }} />,
                label: <Link to="/settings/ai-knowledge">Huấn luyện AI (RAG)</Link>,
              }] : [])
            ],
          }
        ] : []),
        ...(hasPermission(['settings.company', 'settings.users', 'settings.departments', 'settings.roles']) ? [
            { type: 'divider' },
            {
              key: 'settings-group',
              icon: <SettingOutlined />,
              label: 'Quản lý công ty',
              children: [
                ...(hasPermission('settings.company') ? [{
                  key: '/settings/general',
                  icon: <SettingOutlined />,
                  label: <Link to="/settings/general">Cài đặt & Mẫu báo giá</Link>,
                }] : []),
                ...(hasPermission('settings.users') ? [{
                  key: '/settings/users',
                  icon: <UsergroupAddOutlined />,
                  label: <Link to="/settings/users">Nhân viên</Link>,
                }] : []),
                ...(hasPermission('settings.departments') ? [{
                  key: '/settings/departments',
                  icon: <TeamOutlined />,
                  label: <Link to="/settings/departments">Phòng ban</Link>,
                }] : []),
                ...(hasPermission('settings.roles') ? [{
                  key: '/settings/roles',
                  icon: <KeyOutlined />,
                  label: <Link to="/settings/roles">Vai trò & Quyền</Link>,
                }] : []),
              ],
            },
          ]
        : []),
      ]

  // ── Modal Đổi mật khẩu ───────────────────────────────────────────
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [passwordForm] = Form.useForm()

  const handlePasswordSubmit = async (values) => {
    try {
      await api.post('/users/change-password/', values)
      message.success('Đổi mật khẩu thành công!')
      setPasswordModalOpen(false)
    } catch (err) {
      const errData = err.response?.data
      if (errData && typeof errData === 'object') {
        const msg = Object.values(errData).flat().join(' ')
        message.error(msg || 'Mật khẩu cũ không đúng hoặc có lỗi xảy ra.')
      } else {
        message.error('Có lỗi xảy ra khi đổi mật khẩu.')
      }
    }
  }



  const handleNotifVisibleChange = (newVisible) => {
    setNotifVisible(newVisible)
    if (newVisible) {
      api.get('/notifications/').then(res => {
        const data = Array.isArray(res.data) ? res.data : res.data?.results ?? []
        setNotifications(data)
      }).catch(() => {})
    }
  }

  const handleMarkAsRead = async (item) => {
    if (!item.is_read) {
      try {
        await api.patch(`/notifications/${item.id}/read/`)
        setUnreadCount(prev => Math.max(0, prev - 1))
        setNotifications(prev => prev.map(n => n.id === item.id ? { ...n, is_read: true } : n))
      } catch {}
    }
  }

  const handleMarkAllRead = async () => {
    try {
      await api.post('/notifications/mark-all-read/')
      setUnreadCount(0)
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })))
      message.success('Đã đánh dấu tất cả là đã đọc.')
    } catch {}
  }

  // ── Avatar dropdown menu ─────────────────────────────────────────
  const userMenuItems = [
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: 'Hồ sơ cá nhân',
      disabled: true,
    },
    {
      key: 'change-password',
      icon: <KeyOutlined />,
      label: 'Đổi mật khẩu',
    },
    {
      key: 'push-notifications',
      icon: <MobileOutlined />,
      label: 'Thông báo đẩy (Mobile/PWA)',
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: 'Đăng xuất',
      danger: true,
    },
  ]

  const onUserMenuClick = ({ key }) => {
    if (key === 'logout') logout()
    if (key === 'change-password') {
      setPasswordModalOpen(true)
      passwordForm.resetFields()
    }
    if (key === 'push-notifications') {
      setPushModalOpen(true)
    }
  }

  // ── Tên hiển thị ─────────────────────────────────────────────────
  const displayName = user?.full_name || user?.username || 'Người dùng'
  const initials = displayName
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  const avatarGradient = user?.is_superuser
    ? 'linear-gradient(135deg, #f59e0b 0%, #dc2626 100%)'
    : user?.is_company_admin
      ? 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)'
      : 'linear-gradient(135deg, #059669 0%, #0891b2 100%)'

  // ── Lời chào tùy chỉnh ───────────────────────────────────────────
  let greetingMessage = 'Chào mừng bạn quay lại hệ thống. Chúc bạn một ngày làm việc hiệu quả!'
  if (user?.is_superuser) {
    greetingMessage = 'Hệ thống đang hoạt động ổn định. Chúc bạn một ngày làm việc hiệu quả!'
  } else if (user?.is_company_admin) {
    greetingMessage = 'Chào mừng Giám đốc. Cùng xem qua tình hình kinh doanh hôm nay nhé!'
  } else if (hasPermission('crm.view') || hasPermission('crm.create')) {
    greetingMessage = 'Chào mừng bạn quay lại. Hôm nay có lịch hẹn khách hàng nào không?'
  }

  const siderContent = (
    <>
      {/* ── Logo ───────────────────────────────────────────────── */}
      <div
        style={{
          height: 80,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          padding: '0 20px',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          flexShrink: 0,
        }}
      >
          <div
            style={{
              width: 64,
              height: 64,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <img src="/logo.png" alt="Fujitech Logo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
        {!collapsed && (
          <Title
            level={4}
            style={{ margin: 0, color: '#ffffff', fontWeight: 800, letterSpacing: 0, whiteSpace: 'nowrap' }}
          >
            Fujitech Hub
          </Title>
        )}
      </div>

      {/* ── Company or SuperAdmin Badge ─────────────────────────── */}
      {isSuperAdmin ? (
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.06)',
          }}
        >
          <div
            style={{
              background: 'linear-gradient(135deg, rgba(249, 115, 22, 0.2) 0%, rgba(220, 38, 38, 0.2) 100%)',
              border: '1px solid rgba(249, 115, 22, 0.35)',
              borderRadius: 8,
              padding: '8px 12px',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              justifyContent: collapsed ? 'center' : 'flex-start',
            }}
          >
            <SettingOutlined style={{ color: '#fdba74', fontSize: 16 }} />
            {!collapsed && (
              <div>
                <Text style={{ color: '#fdba74', fontSize: 11, fontWeight: 800, display: 'block', letterSpacing: 0.5 }}>
                  SYSTEM ADMIN
                </Text>
                <Text style={{ color: '#e5e7eb', fontSize: 11 }}>
                  SaaS Platform Console
                </Text>
              </div>
            )}
          </div>
        </div>
      ) : user?.company_name ? (
        <div
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.06)',
          }}
        >
          <div
            style={{
              background: 'rgba(37, 99, 235, 0.2)',
              borderRadius: 8,
              padding: '6px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: collapsed ? 'center' : 'flex-start',
              gap: 6,
              overflow: 'hidden'
            }}
          >
            <BankOutlined style={{ color: '#93c5fd', fontSize: 12, flexShrink: 0 }} />
            {!collapsed && (
              <Text style={{ color: '#93c5fd', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                {user.company_name}
              </Text>
            )}
          </div>
        </div>
      ) : null}

      <Menu
        mode="inline"
        theme="dark"
        selectedKeys={[location.pathname]}
        defaultOpenKeys={[]}
        items={menuItems}
        inlineIndent={16}
        style={{
          borderRight: 0,
          padding: '12px 10px',
          background: 'transparent',
          fontWeight: 600,
        }}
        onClick={() => {
          if (isMobile) setDrawerVisible(false)
        }}
      />
    </>
  )

  return (
    <Layout style={{ minHeight: '100dvh', background: token.colorBgLayout }}>
      {isMobile ? (
        <Drawer
          placement="left"
          closable={false}
          onClose={() => setDrawerVisible(false)}
          open={drawerVisible}
          styles={{ body: { padding: 0, paddingTop: iosTopSafePadding, background: 'radial-gradient(circle at 50% 0%, rgba(14, 165, 233, 0.15) 0%, transparent 60%), linear-gradient(180deg, #0f172a 0%, #020617 100%)' } }}
          width={260}
        >
          {siderContent}
        </Drawer>
      ) : (
        <>
          <Sider
            collapsible
            collapsed={collapsed}
            trigger={null}
            width={270}
            theme="dark"
            className="custom-sider-scrollbar"
            style={{
              background: 'radial-gradient(circle at 50% 0%, rgba(14, 165, 233, 0.15) 0%, transparent 60%), linear-gradient(180deg, #0f172a 0%, #020617 100%)',
              boxShadow: '8px 0 24px rgba(15, 23, 42, 0.16)',
              minHeight: '100dvh',
              position: 'fixed',
              left: 0,
              top: 0,
              bottom: 0,
              zIndex: 100,
              overflowY: 'auto',
              transition: 'all 0.2s',
            }}
          >
            {siderContent}
          </Sider>
          <div
            onClick={() => setCollapsed(!collapsed)}
            style={{
              position: 'fixed',
              top: '50%',
              left: collapsed ? 80 : 270,
              transform: 'translate(0, -50%)',
              zIndex: 101,
              width: 14,
              height: 48,
              background: '#1e293b',
              border: '1px solid rgba(255,255,255,0.05)',
              borderLeft: 'none',
              borderRadius: '0 8px 8px 0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#94a3b8',
              transition: 'all 0.2s',
              boxShadow: '4px 0 8px rgba(0,0,0,0.1)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = '#fff'
              e.currentTarget.style.background = '#3b82f6'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = '#94a3b8'
              e.currentTarget.style.background = '#1e293b'
            }}
          >
            {collapsed ? <RightOutlined style={{ fontSize: 10, fontWeight: 900 }} /> : <LeftOutlined style={{ fontSize: 10, fontWeight: 900 }} />}
          </div>
        </>
      )}

      {/* ── Main content area (offset by sider width) ────────────── */}
      <Layout
        style={{
          minWidth: 0,
          height: '100dvh',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          background: token.colorBgLayout,
          marginLeft: isMobile ? 0 : (collapsed ? 80 : 270),
          transition: 'all 0.2s',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'relative',
            flexShrink: 0,
            zIndex: 101,
            paddingTop: iosTopSafePadding,
            background: isEffectiveHeaderCollapsed
              ? token.colorBgLayout
              : isMobile
                ? (isDarkMode ? '#0f172a' : '#ffffff')
                : (isDarkMode
                  ? '#1e293b'
                  : 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)'),
            borderBottom: isMobile
              ? (isDarkMode ? '1px solid rgba(255, 255, 255, 0.08)' : '1px solid #e2e8f0')
              : 'none',
            boxShadow: isEffectiveHeaderCollapsed
              ? 'none'
              : isMobile
                ? '0 1px 4px rgba(15, 23, 42, 0.04)'
                : (isDarkMode
                  ? '0 2px 12px rgba(0, 0, 0, 0.28)'
                  : '0 2px 12px rgba(15, 23, 42, 0.06)'),
          }}
        >
          <Header
            style={{
              height: isEffectiveHeaderCollapsed ? 0 : (isMobile ? 56 : 80),
              minHeight: isEffectiveHeaderCollapsed ? 0 : (isMobile ? 56 : 80),
              lineHeight: 'normal',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: isMobile ? 10 : 16,
              background: 'transparent',
              boxShadow: 'none',
              padding: isEffectiveHeaderCollapsed ? 0 : (isMobile ? '0 12px' : '0 24px'),
              position: 'relative',
              zIndex: 10,
              flexShrink: 0,
              overflow: 'hidden',
              transition: isMobile ? 'none' : 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
              opacity: isEffectiveHeaderCollapsed ? 0 : 1,
              visibility: isEffectiveHeaderCollapsed ? 'hidden' : 'visible',
            }}
          >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: isMobile ? 10 : 16,
              minWidth: 0,
              flex: 1,
            }}
          >
            {isMobile && (
              <Button
                type="text"
                aria-label="Mở menu"
                icon={<MenuOutlined style={{ fontSize: 18, color: isDarkMode ? '#e2e8f0' : '#0f172a' }} />}
                onClick={() => setDrawerVisible(true)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : '#f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  padding: 0,
                }}
              />
            )}
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 14,
                background: isDarkMode 
                  ? 'linear-gradient(135deg, #1e3a8a 0%, #312e81 100%)' 
                  : 'linear-gradient(135deg, #eff6ff 0%, #e0e7ff 100%)',
                display: isMobile ? 'none' : 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: isDarkMode 
                  ? '0 4px 14px rgba(0,0,0,0.5)' 
                  : '0 4px 14px rgba(59, 130, 246, 0.15)',
              }}
            >
              <SmileOutlined style={{ fontSize: 24, color: isDarkMode ? '#60a5fa' : '#2563eb', animation: 'wave 2.5s infinite', transformOrigin: '70% 70%' }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 0 : 2, minWidth: 0, flex: 1, overflow: 'hidden' }}>
              {isMobile ? (
                <>
                  <Text
                    strong
                    style={{
                      fontSize: 16,
                      fontWeight: 700,
                      color: isDarkMode ? '#f8fafc' : '#0f172a',
                      lineHeight: 1.2,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {getMobilePageTitle(location.pathname)}
                  </Text>
                  <Text
                    type="secondary"
                    style={{
                      fontSize: 11,
                      lineHeight: 1.25,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {user?.company_name ? `${displayName} • ${user.company_name}` : displayName}
                  </Text>
                </>
              ) : (
                <>
                  <Title
                    level={3}
                    style={{
                      margin: 0,
                      fontSize: 22,
                      fontWeight: 800,
                      wordBreak: 'break-word',
                      fontFamily: "'Inter', sans-serif",
                      lineHeight: 1.25,
                    }}
                  >
                    <span
                      style={{
                        backgroundImage: isDarkMode 
                          ? 'linear-gradient(90deg, #60a5fa, #c084fc)' 
                          : 'linear-gradient(90deg, #2563eb, #9333ea)',
                        WebkitBackgroundClip: 'text',
                        backgroundClip: 'text',
                        WebkitTextFillColor: 'transparent',
                        color: 'transparent',
                      }}
                    >
                      Xin chào, {user?.full_name || user?.username}!
                    </span>
                  </Title>
                  <Text
                    type="secondary"
                    style={{
                      fontSize: 13,
                      fontWeight: 500,
                      fontFamily: "'Inter', sans-serif",
                      lineHeight: 1.3,
                    }}
                  >
                    {greetingMessage}
                  </Text>
                </>
              )}
            </div>
            <style>
              {`
                @keyframes wave {
                  0% { transform: rotate(0deg); }
                  10% { transform: rotate(14deg); }
                  20% { transform: rotate(-8deg); }
                  30% { transform: rotate(14deg); }
                  40% { transform: rotate(-4deg); }
                  50% { transform: rotate(10deg); }
                  60% { transform: rotate(0deg); }
                  100% { transform: rotate(0deg); }
                }
              `}
            </style>
          </div>

          <Space size={isMobile ? 8 : 20} align="center" style={{ flexShrink: 0 }}>
            {isMobile ? (
              <Button
                type="text"
                aria-label="Đổi giao diện Sáng/Tối"
                onClick={toggleTheme}
                icon={isDarkMode
                  ? <SunOutlined style={{ fontSize: 17, color: '#fbbf24' }} />
                  : <MoonOutlined style={{ fontSize: 17, color: '#475569' }} />}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : '#f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                }}
              />
            ) : (
              <Switch
                checked={isDarkMode}
                checkedChildren={<MoonOutlined />}
                unCheckedChildren={<SunOutlined />}
                onChange={toggleTheme}
              />
            )}

            <Popover
              content={
                <div style={{ width: isMobile ? '85vw' : 320, maxWidth: 350, maxHeight: '70vh', overflowY: 'auto', overflowX: 'hidden' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <Text strong>Thông báo</Text>
                    {notifications.length > 0 && (
                      <Button type="link" size="small" onClick={handleMarkAllRead} style={{ padding: 0 }}>
                        Đánh dấu tất cả đã đọc
                      </Button>
                    )}
                  </div>
                  <div
                    onClick={() => {
                      setNotifVisible(false)
                      setPushModalOpen(true)
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 10px',
                      marginBottom: 10,
                      borderRadius: 8,
                      background: pushStatus?.subscribed ? '#f0fdf4' : '#eff6ff',
                      border: pushStatus?.subscribed ? '1px solid #bbf7d0' : '1px solid #bfdbfe',
                      cursor: 'pointer',
                    }}
                  >
                    <Space size={8}>
                      <MobileOutlined style={{ color: pushStatus?.subscribed ? '#16a34a' : '#2563eb' }} />
                      <Text style={{ fontSize: 12, fontWeight: 600, color: pushStatus?.subscribed ? '#15803d' : '#1d4ed8' }}>
                        {pushStatus?.subscribed
                          ? 'Đã bật thông báo đẩy màn hình'
                          : 'Bật thông báo ra màn hình điện thoại'}
                      </Text>
                    </Space>
                    <RightOutlined style={{ fontSize: 11, color: '#64748b' }} />
                  </div>
                  {notifications.length === 0 ? (
                    <Text type="secondary" style={{ display: 'block', textAlign: 'center', padding: '20px 0' }}>
                      Không có thông báo nào.
                    </Text>
                  ) : (
                    <List
                      itemLayout="horizontal"
                      dataSource={notifications}
                      renderItem={(item) => (
                        <List.Item
                          style={{
                            cursor: 'pointer',
                            background: item.is_read ? 'transparent' : '#f0f5ff',
                            padding: '8px 12px',
                            borderBottom: '1px solid #f0f0f0',
                            borderRadius: 4,
                            marginBottom: 4,
                          }}
                          onClick={() => handleMarkAsRead(item)}
                        >
                          <List.Item.Meta
                            title={
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                <Text strong={!item.is_read} style={{ fontSize: 13, color: item.is_read ? '#595959' : '#1890ff', wordBreak: 'break-word', whiteSpace: 'normal', flex: 1, paddingRight: 8 }}>
                                  {item.title}
                                </Text>
                                {!item.is_read && <Badge status="processing" style={{ flexShrink: 0, marginTop: 4 }} />}
                              </div>
                            }
                            description={
                              <div>
                                <Text style={{ fontSize: 12, color: item.is_read ? '#8c8c8c' : '#595959', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', marginTop: 4, wordBreak: 'break-word' }}>
                                  {item.message ? item.message.replace(/<[^>]*>?/gm, '').replace(/&nbsp;/g, ' ') : ''}
                                </Text>
                                <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
                                  {new Date(item.created_at).toLocaleString('vi-VN')}
                                </Text>
                              </div>
                            }
                          />
                        </List.Item>
                      )}
                    />
                  )}
                </div>
              }
              trigger="click"
              placement={isMobile ? 'bottom' : 'bottomRight'}
              open={notifVisible}
              onOpenChange={handleNotifVisibleChange}
            >
              <Badge count={unreadCount} offset={isMobile ? [-4, 4] : [-2, 4]} size="small">
                {isMobile ? (
                  <Button
                    type="text"
                    aria-label="Thông báo"
                    icon={<BellOutlined style={{ fontSize: 17, color: isDarkMode ? '#e2e8f0' : '#334155' }} />}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: '50%',
                      background: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : '#f1f5f9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 0,
                    }}
                  />
                ) : (
                  <BellOutlined
                    style={{
                      color: token.colorTextSecondary,
                      cursor: 'pointer',
                      fontSize: 20,
                    }}
                  />
                )}
              </Badge>
            </Popover>

            {/* ── User Avatar Dropdown ──────────────────────────── */}
            <Dropdown
              menu={{ items: userMenuItems, onClick: onUserMenuClick }}
              placement="bottomRight"
              trigger={['click']}
            >
              <Space
                size={10}
                align="center"
                style={{ cursor: 'pointer', userSelect: 'none' }}
              >
                <Avatar
                  size={36}
                  style={{
                    background: avatarGradient,
                    boxShadow: '0 8px 18px rgba(37, 99, 235, 0.22)',
                    fontWeight: 700,
                    fontSize: 14,
                  }}
                >
                  {initials || <UserOutlined />}
                </Avatar>
                <div style={{ lineHeight: 1.3, display: isMobile ? 'none' : 'block' }}>
                  <div>
                    <Text strong style={{ fontSize: 14 }}>
                      {displayName}
                    </Text>
                  </div>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {user?.is_superuser
                      ? 'System Admin'
                      : user?.role_name || user?.job_title || 'Nhân viên'}
                  </Text>
                </div>
              </Space>
            </Dropdown>
          </Space>
        </Header>

          {/* Toggle Header Button (chỉ hiển thị trên Desktop; mobile luôn giữ App Bar 56px gọn đẹp) */}
          {!isMobile && (
          <div
            onClick={() => setHeaderCollapsed(!headerCollapsed)}
            role="button"
            aria-label={headerCollapsed ? 'Hiện thanh tiêu đề' : 'Thu gọn thanh tiêu đề'}
            style={{
              position: 'absolute',
              top: '100%',
              right: 24,
              zIndex: 102,
              width: 34,
              height: 16,
              background: token.colorBgContainer,
              border: '1px solid #cbd5e1',
              borderTop: 'none',
              borderRadius: '0 0 8px 8px',
              boxShadow: '0 3px 8px rgba(15, 23, 42, 0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#64748b',
              transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = '#2563eb'
              e.currentTarget.style.background = '#f8fafc'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = '#64748b'
              e.currentTarget.style.background = token.colorBgContainer
            }}
          >
            {headerCollapsed ? <DownOutlined style={{ fontSize: 11, fontWeight: 900 }} /> : <UpOutlined style={{ fontSize: 11, fontWeight: 900 }} />}
          </div>
          )}
        </div>

        <Content
          id="main-content-scroll"
          style={{
            margin: '0',
            padding: 0,
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            width: '100%',
            minWidth: 0,
            overflow: 'auto',
            background: token.colorBgLayout,
            transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        >
          {(() => {
            const isFullViewportPage =
              location.pathname.includes('/inbox') ||
              (isMobile && location.pathname.startsWith('/internal-chat'))
            const pageBody = (
              <>
                {maintenanceMode && (
                  <Alert
                    message="HỆ THỐNG ĐANG TRONG CHẾ ĐỘ BẢO TRÌ DỮ LIỆU"
                    description="Toàn bộ chức năng thêm, sửa, xóa dữ liệu trên hệ thống tạm thời bị khóa để phục vụ bảo trì kỹ thuật. Bạn vẫn có thể tra cứu, truy cập và xem báo cáo bình thường."
                    type="warning"
                    showIcon
                    banner
                    style={{ marginBottom: isMobile ? 12 : 20, borderRadius: 8, border: '1px solid #f59e0b', background: '#fffbeb', color: '#b45309', fontWeight: 500 }}
                  />
                )}
                {children}
              </>
            )
            if (isFullViewportPage) return pageBody
            return (
              <div
                style={{
                  padding: isMobile ? '12px 12px calc(76px + env(safe-area-inset-bottom, 0px))' : '24px 24px 72px',
                  flex: '1 0 auto',
                  width: '100%',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {pageBody}
              </div>
            )
          })()}
        </Content>
      </Layout>

      {/* Widget Chat Nội Bộ nổi (Floating) toàn hệ thống */}
      <ErrorBoundary fallback={null}>
        <FloatingChatWidget />
      </ErrorBoundary>

      {/* Modal Đổi Mật Khẩu */}
      <Modal
        title={<span><KeyOutlined /> Đổi mật khẩu cá nhân</span>}
        open={passwordModalOpen}
        onCancel={() => setPasswordModalOpen(false)}
        footer={null}
        destroyOnHidden
      >
        <Form
          form={passwordForm}
          layout="vertical"
          onFinish={handlePasswordSubmit}
          style={{ marginTop: 24 }}
        >
          <Form.Item
            name="old_password"
            label="Mật khẩu cũ"
            rules={[{ required: true, message: 'Vui lòng nhập mật khẩu cũ' }]}
          >
            <Input.Password size="large" />
          </Form.Item>
          <Form.Item
            name="new_password"
            label="Mật khẩu mới"
            rules={[
              { required: true, message: 'Vui lòng nhập mật khẩu mới' },
              { min: 8, message: 'Mật khẩu mới phải có ít nhất 8 ký tự' }
            ]}
          >
            <Input.Password size="large" />
          </Form.Item>
          <Form.Item
            name="confirm_password"
            label="Nhập lại mật khẩu mới"
            dependencies={['new_password']}
            rules={[
              { required: true, message: 'Vui lòng xác nhận mật khẩu mới' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('new_password') === value) {
                    return Promise.resolve()
                  }
                  return Promise.reject(new Error('Hai mật khẩu không khớp!'))
                },
              }),
            ]}
          >
            <Input.Password size="large" />
          </Form.Item>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <Button onClick={() => setPasswordModalOpen(false)}>Hủy</Button>
            <Button type="primary" htmlType="submit">Xác nhận đổi</Button>
          </div>
        </Form>
      </Modal>

      {/* Modal Cài đặt Thông báo Đẩy (Web Push / PWA) */}
      <WebPushModal
        open={pushModalOpen}
        onClose={() => setPushModalOpen(false)}
        isMobile={isMobile}
        onStatusChange={setPushStatus}
      />
    </Layout>
  )
}

export default MainLayout
