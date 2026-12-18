import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, Divider, Modal, Space, Tag, Typography, message } from 'antd'
import {
  BellOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  MobileOutlined,
  PlusSquareOutlined,
  SendOutlined,
  ShareAltOutlined,
  StopOutlined,
} from '@ant-design/icons'
import {
  getWebPushStatus,
  subscribeDeviceToPush,
  unsubscribeDeviceFromPush,
} from '../../utils/webPush'
import api from '../../utils/api'

const { Text } = Typography

export default function WebPushModal({ open, onClose, isMobile, onStatusChange }) {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(false)
  const [testing, setTesting] = useState(false)

  const refreshStatus = useCallback(async () => {
    const info = await getWebPushStatus()
    setStatus(info)
    if (onStatusChange) onStatusChange(info)
  }, [onStatusChange])

  useEffect(() => {
    if (open) {
      refreshStatus()
    }
  }, [open, refreshStatus])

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

        <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
          <Text strong style={{ display: 'block', marginBottom: 4 }}>
            Các thông báo sẽ đẩy trực tiếp ra màn hình thiết bị:
          </Text>
          <ul style={{ paddingLeft: 18, margin: 0 }}>
            <li>Đơn hàng mới cần duyệt, kết quả duyệt / từ chối đơn</li>
            <li>Khách hàng mới được phân công &amp; Thông báo nội bộ công ty</li>
            <li>Tin nhắn Chat nội bộ mới (1-1, Phòng ban, Nhóm)</li>
            <li>Tin nhắn khách hàng mới từ Zalo OA &amp; Facebook Fanpage</li>
          </ul>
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
        </Space>
      </div>
    </Modal>
  )
}
