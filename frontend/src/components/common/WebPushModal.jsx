import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, Divider, Modal, Popconfirm, Space, Spin, Switch, Tag, Typography, message } from 'antd'
import {
  BellOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  FacebookOutlined,
  MessageOutlined,
  MobileOutlined,
  NotificationOutlined,
  PlusSquareOutlined,
  SendOutlined,
  ShareAltOutlined,
  ShoppingCartOutlined,
  StopOutlined,
  TeamOutlined,
  WechatOutlined,
} from '@ant-design/icons'
import {
  getWebPushPreferences,
  getWebPushStatus,
  subscribeDeviceToPush,
  syncAppBadge,
  unsubscribeDeviceFromPush,
  updateWebPushPreferences,
} from '../../utils/webPush'
import api from '../../utils/api'

const { Text } = Typography

const DEFAULT_PREFERENCES = {
  orders: true,
  crm: true,
  announcements: true,
  chat: true,
  zalo: true,
  facebook: true,
}

const PUSH_CATEGORY_ITEMS = [
  {
    key: 'orders',
    label: 'Đơn hàng & Phê duyệt',
    description: 'Đơn hàng mới cần duyệt, kết quả duyệt / từ chối đơn',
    icon: <ShoppingCartOutlined style={{ color: '#2563eb' }} />,
  },
  {
    key: 'crm',
    label: 'Khách hàng CRM & Hệ thống',
    description: 'Khách hàng mới được phân công, cảnh báo tồn kho & hệ thống',
    icon: <TeamOutlined style={{ color: '#059669' }} />,
  },
  {
    key: 'announcements',
    label: 'Thông báo nội bộ công ty',
    description: 'Bảng tin, thông báo chung từ Ban Giám Đốc / quản lý',
    icon: <NotificationOutlined style={{ color: '#d97706' }} />,
  },
  {
    key: 'chat',
    label: 'Chat nội bộ',
    description: 'Tin nhắn 1-1, Phòng ban và Nhóm chat nội bộ',
    icon: <MessageOutlined style={{ color: '#0284c7' }} />,
  },
  {
    key: 'zalo',
    label: 'Tin nhắn khách hàng Zalo OA',
    description: 'Khi có khách hàng nhắn tin mới qua Zalo OA',
    icon: <WechatOutlined style={{ color: '#0068ff' }} />,
  },
  {
    key: 'facebook',
    label: 'Tin nhắn khách hàng Facebook',
    description: 'Khi có khách hàng nhắn tin mới qua Facebook Fanpage',
    icon: <FacebookOutlined style={{ color: '#1877f2' }} />,
  },
]

export default function WebPushModal({ open, onClose, isMobile, onStatusChange }) {
  const [status, setStatus] = useState(null)
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES)
  const [prefsLoading, setPrefsLoading] = useState(false)
  const [savingKey, setSavingKey] = useState(null)
  const [loading, setLoading] = useState(false)
  const [testing, setTesting] = useState(false)
  const [clearingBadge, setClearingBadge] = useState(false)

  const refreshStatus = useCallback(async () => {
    const info = await getWebPushStatus()
    setStatus(info)
    if (info?.preferences) {
      setPreferences({ ...DEFAULT_PREFERENCES, ...info.preferences })
    }
    if (onStatusChange) onStatusChange(info)
  }, [onStatusChange])

  useEffect(() => {
    if (open) {
      refreshStatus()
      setPrefsLoading(true)
      getWebPushPreferences()
        .then((prefs) => {
          if (prefs && typeof prefs === 'object') {
            setPreferences({ ...DEFAULT_PREFERENCES, ...prefs })
          }
        })
        .catch(() => {})
        .finally(() => setPrefsLoading(false))
    }
  }, [open, refreshStatus])

  const handleTogglePreference = async (key, checked) => {
    const prev = preferences
    const next = { ...preferences, [key]: checked }
    setPreferences(next)
    setSavingKey(key)
    try {
      const saved = await updateWebPushPreferences({ [key]: checked })
      setPreferences({ ...DEFAULT_PREFERENCES, ...saved })
      window.dispatchEvent(new Event('refresh-notifications'))
      message.success(checked ? 'Đã bật thông báo cho mục này.' : 'Đã tắt thông báo ra màn hình cho mục này.')
    } catch (err) {
      setPreferences(prev)
      const detail = err?.response?.data?.detail || 'Không thể lưu tùy chọn thông báo.'
      message.error(detail)
    } finally {
      setSavingKey(null)
    }
  }

  const handleEnablePush = async () => {
    setLoading(true)
    try {
      await subscribeDeviceToPush()
      message.success('Đã bật thông báo đẩy ra màn hình thiết bị!')
      await refreshStatus()
    } catch (err) {
      const detail = err?.response?.data?.detail || err?.message || 'Không thể bật thông báo đẩy.'
      message.error(detail)
    } finally {
      setLoading(false)
    }
  }

  const handleDisablePush = async () => {
    setLoading(true)
    try {
      await unsubscribeDeviceFromPush()
      message.info('Đã tắt thông báo đẩy trên thiết bị này.')
      await refreshStatus()
    } catch (err) {
      const detail = err?.response?.data?.detail || 'Không thể tắt thông báo đẩy.'
      message.error(detail)
    } finally {
      setLoading(false)
    }
  }

  const handleTestPush = async () => {
    setTesting(true)
    try {
      const { data } = await api.post('/notifications/push/test/')
      message.success(data?.detail || 'Đã gửi thông báo thử!')
    } catch (err) {
      const detail = err?.response?.data?.detail || 'Chưa gửi được thông báo thử.'
      message.error(detail)
    } finally {
      setTesting(false)
    }
  }

  const handleClearBadge = async () => {
    setClearingBadge(true)
    try {
      const { data } = await api.post('/notifications/push/clear-badge/')
      syncAppBadge(data?.app_badge_count ?? 0)
      window.dispatchEvent(new Event('refresh-notifications'))
      message.success(data?.detail || 'Đã đánh dấu tất cả là đã đọc và đặt lại số thông báo.')
    } catch (err) {
      const detail = err?.response?.data?.detail || 'Không thể đặt lại số thông báo trên biểu tượng.'
      message.error(detail)
    } finally {
      setClearingBadge(false)
    }
  }

  const renderStatusTag = () => {
    if (!status) return null
    if (status.needsIosInstall) {
      return <Tag color="blue" icon={<MobileOutlined />}>Cần thêm vào Màn hình chính</Tag>
    }
    if (status.subscribed) {
      return <Tag color="success" icon={<CheckCircleOutlined />}>Đang bật trên thiết bị này</Tag>
    }
    if (status.permission === 'denied') {
      return <Tag color="error" icon={<CloseCircleOutlined />}>Đang bị chặn quyền thông báo</Tag>
    }
    if (!status.supported) {
      return <Tag color="warning">Trình duyệt chưa hỗ trợ Web Push</Tag>
    }
    return <Tag color="default">Chưa bật thông báo đẩy</Tag>
  }

  return (
    <Modal
      title={
        <Space>
          <BellOutlined style={{ color: '#2563eb' }} />
          <span>Cài đặt thông báo đẩy & Ứng dụng</span>
        </Space>
      }
      open={open}
      onCancel={onClose}
      footer={null}
      width={isMobile ? '94vw' : 500}
      destroyOnClose={false}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Card size="small" style={{ borderRadius: 10, background: '#f8fafc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Text strong>Trạng thái thiết bị hiện tại</Text>
            {renderStatusTag()}
          </div>
          {status?.deviceCount > 0 && (
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
              Tài khoản của bạn đang nhận thông báo trên {status.deviceCount} thiết bị.
            </Text>
          )}
        </Card>

        {status?.needsIosInstall && (
          <Alert
            type="info"
            showIcon
            icon={<MobileOutlined />}
            message="Hướng dẫn đưa CRM ra Màn hình chính iPhone / iPad"
            description={
              <div style={{ fontSize: 13, lineHeight: 1.6, marginTop: 4 }}>
                <div>Apple yêu cầu mở từ Màn hình chính (iOS 16.4 trở lên) mới nhận được thông báo ngoài màn hình khóa:</div>
                <div style={{ marginTop: 6 }}>
                  1. Mở CRM bằng trình duyệt <strong>Safari</strong>, chạm nút <ShareAltOutlined /> <strong>Chia sẻ</strong> ở thanh dưới.
                </div>
                <div>
                  2. Cuộn xuống chọn <PlusSquareOutlined /> <strong>Thêm vào MH chính</strong> (Add to Home Screen) rồi bấm <strong>Thêm</strong>.
                </div>
                <div>
                  3. Thoát Safari, mở biểu tượng <strong>Fujitech CRM</strong> ngoài màn hình chính và vào lại mục này để bật thông báo.
                </div>
              </div>
            }
          />
        )}

        {status?.permission === 'denied' && !status?.needsIosInstall && (
          <Alert
            type="warning"
            showIcon
            message="Quyền thông báo đang bị khóa"
            description="Trên iPhone: vào Cài đặt -> Thông báo -> Fujitech CRM -> bật Cho phép thông báo. Trên Chrome/Edge: bấm biểu tượng ổ khóa cạnh thanh địa chỉ -> Cho phép Thông báo, rồi tải lại trang."
          />
        )}

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Text strong style={{ fontSize: 13 }}>
              Tùy chọn loại thông báo đẩy ra màn hình
            </Text>
            {prefsLoading && <Spin size="small" />}
          </div>
          <div
            style={{
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              overflow: 'hidden',
              background: '#fff',
            }}
          >
            {PUSH_CATEGORY_ITEMS.map((item, idx) => (
              <div
                key={item.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderBottom: idx < PUSH_CATEGORY_ITEMS.length - 1 ? '1px solid #f1f5f9' : 'none',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 16, marginTop: 2, flexShrink: 0 }}>{item.icon}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>{item.label}</div>
                    <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.4 }}>{item.description}</div>
                  </div>
                </div>
                <Switch
                  size="small"
                  checked={!!preferences[item.key]}
                  loading={savingKey === item.key}
                  onChange={(checked) => handleTogglePreference(item.key, checked)}
                />
              </div>
            ))}
          </div>
          <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 6 }}>
            Lưu ý: Khi tắt mục nào, thông báo trên chuông trong ứng dụng vẫn lưu bình thường, chỉ không đẩy ra màn hình thiết bị.
          </Text>
        </div>

        <Divider style={{ margin: '4px 0' }} />

        <Space direction="vertical" style={{ width: '100%' }} size={10}>
          {!status?.subscribed ? (
            <Button
              type="primary"
              size="large"
              block
              icon={<BellOutlined />}
              loading={loading}
              disabled={status?.needsIosInstall || !status?.supported}
              onClick={handleEnablePush}
            >
              Bật thông báo trên thiết bị này
            </Button>
          ) : (
            <>
              <Button
                type="primary"
                size="large"
                block
                icon={<SendOutlined />}
                loading={testing}
                onClick={handleTestPush}
              >
                Gửi thông báo thử ngay
              </Button>
              <Button
                danger
                block
                icon={<StopOutlined />}
                loading={loading}
                onClick={handleDisablePush}
              >
                Tắt thông báo trên thiết bị này
              </Button>
            </>
          )}
          <Popconfirm
            title="Đánh dấu tất cả là đã đọc?"
            description="Toàn bộ thông báo, tin nhắn nội bộ, Zalo & Facebook chưa đọc (trong quyền của bạn) sẽ chuyển sang đã đọc và đặt lại số badge về 0."
            okText="Đồng ý"
            cancelText="Hủy"
            onConfirm={handleClearBadge}
          >
            <Button
              block
              icon={<CheckCircleOutlined />}
              loading={clearingBadge}
            >
              Đánh dấu tất cả đã đọc (Xóa số badge)
            </Button>
          </Popconfirm>
        </Space>
      </div>
    </Modal>
  )
}
