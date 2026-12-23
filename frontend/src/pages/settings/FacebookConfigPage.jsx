import {
  ApiOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudServerOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LoginOutlined,
  MessageOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  SwapOutlined,
  UserOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  Descriptions,
  Divider,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useResponsive } from '../../hooks/useResponsive'
import api from '../../utils/api'

const { Title, Text, Paragraph } = Typography

const FB_BLUE = '#1877f2'

// ── Token Status Badge ────────────────────────────────────────────────────────
function TokenSourceLabel(source) {
  if (source === 'system_user') return 'System User (Meta BM)'
  if (source === 'manual') return 'Nhập thủ công'
  return 'Facebook Login'
}

function TokenStatusBadge({ config }) {
  const backupCount = config.active_backup_count || 0
  if (!config.primary_token_preview && backupCount === 0) {
    return <Tag icon={<CloseCircleOutlined />} color="default" style={{ margin: 0, borderRadius: 6 }}>Chưa có Token</Tag>
  }
  if (config.token_status === 'invalid') {
    if (backupCount > 0) {
      return (
        <Tag icon={<WarningOutlined />} color="warning" style={{ margin: 0, borderRadius: 6 }}>
          Token chính lỗi ({backupCount} dự phòng sẵn sàng)
        </Tag>
      )
    }
    return (
      <Tag icon={<CloseCircleOutlined />} color="error" style={{ margin: 0, borderRadius: 6 }}>
        Token lỗi / Hết hiệu lực
      </Tag>
    )
  }
  if (config.is_token_near_expiry) {
    return <Tag icon={<WarningOutlined />} color="warning" style={{ margin: 0, borderRadius: 6 }}>Sắp hết hạn</Tag>
  }
  return (
    <Tag icon={<CheckCircleOutlined />} color="success" style={{ margin: 0, borderRadius: 6 }}>
      Token hợp lệ ({TokenSourceLabel(config.token_source)})
    </Tag>
  )
}

export default function FacebookConfigPage() {
  const { isCompanyAdmin, hasPermission, maintenanceMode } = useAuth()
  const { isMobile } = useResponsive()
  const [pages, setPages] = useState([])
  const [loading, setLoading] = useState(false)
  const [modalVisible, setModalVisible] = useState(false)
  const [saving, setSaving] = useState(false)
  const [debuggingId, setDebuggingId] = useState(null)
  const [editingPage, setEditingPage] = useState(null)
  const [isCreatingNew, setIsCreatingNew] = useState(false)
  const [aiAgents, setAiAgents] = useState([])
  // Facebook Login OAuth
  const [oauthPages, setOauthPages] = useState([])       // pages returned by exchange-oauth-code
  const [selectPageModal, setSelectPageModal] = useState(false)
  const [oauthTargetConfigId, setOauthTargetConfigId] = useState(null)
  const [oauthMode, setOauthMode] = useState('primary')   // 'primary' | 'backup'
  const [oauthUserName, setOauthUserName] = useState('')
  // Token & Multi-Backup Manager Modal
  const [tokenModalPageId, setTokenModalPageId] = useState(null)
  const [sysTokenInput, setSysTokenInput] = useState('')
  const [sysTokenLabel, setSysTokenLabel] = useState('')
  const [demoteOldToBackup, setDemoteOldToBackup] = useState(true)
  const [submittingToken, setSubmittingToken] = useState(false)
  const [checkingAllTokens, setCheckingAllTokens] = useState(false)
  const [actionBackupId, setActionBackupId] = useState(null)
  const [form] = Form.useForm()
  const useSystemConfig = Form.useWatch('use_system_config', form)
  // Safe Delete Modal
  const [deleteModal, setDeleteModal] = useState({ open: false, page: null })
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)

  const tokenModalPage = pages.find(p => p.id === tokenModalPageId) || null

  const fetchPages = async () => {
    setLoading(true)
    try {
      const res = await api.get('/facebook/pages/')
      const data = Array.isArray(res.data) ? res.data : res.data?.results ?? []
      setPages(data)
    } catch { message.error('Không thể tải danh sách Trang Facebook.') }
    finally { setLoading(false) }
  }

  // ── Xử lý callback từ Facebook Login SDK / Redirect ──────────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const fbCode = params.get('code')
    const rawState = params.get('state') || ''
    let stateConfigId = localStorage.getItem('fb_oauth_config_id')
    let stateMode = localStorage.getItem('fb_oauth_mode') || 'primary'

    if (rawState) {
      if (rawState.includes(':')) {
        const [cid, m] = rawState.split(':')
        if (cid) stateConfigId = cid
        if (m === 'backup' || m === 'primary') stateMode = m
      } else {
        stateConfigId = rawState
      }
    }

    if (fbCode) {
      window.history.replaceState({}, document.title, window.location.pathname)
      localStorage.removeItem('fb_oauth_config_id')
      localStorage.removeItem('fb_oauth_mode')
      setOauthMode(stateMode)
      handleExchangeCode(fbCode, stateConfigId, stateMode)
    } else {
      fetchPages()
    }
    api.get('ai_agents/agents/')
      .then(res => setAiAgents(Array.isArray(res.data) ? res.data : res.data?.results ?? []))
      .catch(console.error)
  }, [])

  const handleExchangeCode = async (code, configId, mode = 'primary') => {
    setLoading(true)
    try {
      const redirectUri = window.location.origin + window.location.pathname
      const res = await api.post('/facebook/pages/exchange-oauth-code/', {
        code: code,
        redirect_uri: redirectUri,
        config_id: configId,
      })
      if (res.data.pages?.length) {
        setOauthPages(res.data.pages)
        setOauthTargetConfigId(configId || res.data.config_id)
        setOauthMode(mode)
        setOauthUserName(res.data.oauth_user_name || '')
        setSelectPageModal(true)
      }
      fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || 'Lỗi khi đổi mã xác thực Facebook.')
      fetchPages()
    } finally { setLoading(false) }
  }

  // ── Facebook Login JS SDK flow (Client-side) ──────────────────────────────
  const handleFacebookLogin = (config, mode = 'primary') => {
    if (maintenanceMode) { message.warning('Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    const appId = config.resolved_app_id || config.app_id
    if (!appId) {
      message.warning('Vui lòng lưu cấu hình App ID trước khi đăng nhập.')
      return
    }
    localStorage.setItem('fb_oauth_config_id', config.id)
    localStorage.setItem('fb_oauth_mode', mode)
    const redirectUri = encodeURIComponent(window.location.origin + window.location.pathname)
    const scope = encodeURIComponent('pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement')
    const stateVal = encodeURIComponent(`${config.id}:${mode}`)
    const oauthUrl = `https://www.facebook.com/v25.0/dialog/oauth?client_id=${appId}&redirect_uri=${redirectUri}&scope=${scope}&state=${stateVal}&response_type=code`
    window.location.href = oauthUrl
  }

  // ── Chọn trang sau OAuth ──────────────────────────────────────────────────
  const handleSelectPage = async (page) => {
    if (maintenanceMode) { message.warning('Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    try {
      const accountLabel = oauthUserName ? `FB: ${oauthUserName}` : ''
      const res = await api.post(`/facebook/pages/${oauthTargetConfigId}/select-page/`, {
        page_id: page.id,
        page_name: page.name,
        access_token: page.access_token,
        picture: page.picture,
        mode: oauthMode,
        account_label: accountLabel,
      })
      message.success(res.data?.detail || `Đã kết nối Trang: ${page.name}`)
      setSelectPageModal(false)
      if (oauthMode === 'backup') {
        setTokenModalPageId(Number(oauthTargetConfigId))
      }
      fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || 'Không thể kết nối trang này.')
    }
  }

  // ── Quản lý System User Token & Token Dự Phòng ────────────────────────────
  const openTokenManager = (page) => {
    setSysTokenInput('')
    setSysTokenLabel('')
    setDemoteOldToBackup(true)
    setTokenModalPageId(page.id)
  }

  const handleSubmitDirectToken = async (mode) => {
    if (maintenanceMode) { message.warning('Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    if (!tokenModalPage) return
    const clean = (sysTokenInput || '').trim()
    if (!clean) {
      message.warning('Vui lòng dán chuỗi System User Token hoặc Page Access Token.')
      return
    }
    setSubmittingToken(true)
    try {
      const res = await api.post(`/facebook/pages/${tokenModalPage.id}/set-system-token/`, {
        token: clean,
        mode,
        token_source: 'system_user',
        label: (sysTokenLabel || '').trim() || undefined,
        demote_old_to_backup: demoteOldToBackup,
      })
      message.success(res.data?.detail || 'Đã cập nhật Token thành công!')
      setSysTokenInput('')
      setSysTokenLabel('')
      await fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || err.response?.data?.detail || 'Không thể xác thực và lưu Token.')
    } finally {
      setSubmittingToken(false)
    }
  }

  const handleCheckAllTokens = async (config) => {
    setCheckingAllTokens(true)
    try {
      const res = await api.post(`/facebook/pages/${config.id}/check-all-tokens/`)
      if (res.data?.summary?.auto_promoted_to || !res.data?.summary?.primary_valid) {
        message.warning(res.data?.detail)
      } else {
        message.success(res.data?.detail || 'Toàn bộ Token đang hoạt động tốt!')
      }
      await fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || 'Không thể kiểm tra danh sách Token.')
    } finally {
      setCheckingAllTokens(false)
    }
  }

  const handlePromoteBackupToken = async (config, backupId) => {
    if (maintenanceMode) { message.warning('Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    setActionBackupId(backupId)
    try {
      const res = await api.post(`/facebook/pages/${config.id}/promote-backup-token/`, { backup_id: backupId })
      message.success(res.data?.detail || 'Đã chuyển Token dự phòng lên làm Token chính!')
      await fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || 'Không thể chuyển Token dự phòng.')
    } finally {
      setActionBackupId(null)
    }
  }

  const handleRemoveBackupToken = async (config, backupId) => {
    if (maintenanceMode) { message.warning('Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    setActionBackupId(backupId)
    try {
      const res = await api.post(`/facebook/pages/${config.id}/remove-backup-token/`, { backup_id: backupId })
      message.success(res.data?.detail || 'Đã xóa Token dự phòng.')
      await fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || 'Không thể xóa Token dự phòng.')
    } finally {
      setActionBackupId(null)
    }
  }

  // ── Debug Token ───────────────────────────────────────────────────────────
  const handleDebugToken = async (config) => {
    setDebuggingId(config.id)
    try {
      const res = await api.post(`/facebook/pages/${config.id}/debug-token/`)
      Modal.info({
        title: 'Kiểm tra chi tiết Token Facebook',
        width: isMobile ? '96vw' : 500,
        content: (
          <div style={{ marginTop: 12 }}>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="Trạng thái">
                {res.data.is_valid
                  ? <Tag icon={<CheckCircleOutlined />} color="success">Hợp lệ</Tag>
                  : <Tag icon={<CloseCircleOutlined />} color="error">Không hợp lệ</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="Loại Token">
                <Tag color="blue">{res.data.token_type}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Thời hạn">
                {res.data.token_expires_at_display || 'Không giới hạn (Page Token)'}
              </Descriptions.Item>
              <Descriptions.Item label="App ID">{res.data.app_id}</Descriptions.Item>
              <Descriptions.Item label="Quyền được cấp">
                {(res.data.scopes || []).join(', ') || 'Không có thông tin'}
              </Descriptions.Item>
            </Descriptions>
            {!res.data.is_valid && (
              <Alert
                type="error"
                style={{ marginTop: 12 }}
                message="Token không hợp lệ. Vui lòng dùng System User Token hoặc đăng nhập lại để lấy Token mới."
              />
            )}
          </div>
        )
      })
      fetchPages()
    } catch (err) {
      message.error(err.response?.data?.error || 'Không thể kiểm tra token.')
    } finally { setDebuggingId(null) }
  }

  // ── Modal form ────────────────────────────────────────────────────────────
  const handleOpenModal = (page = null, isNew = false) => {
    if (maintenanceMode) { message.warning('⚠️ Hệ thống đang bảo trì!'); return }
    setIsCreatingNew(isNew || !page)
    setEditingPage(page)
    if (page && !isNew) {
      form.setFieldsValue({
        page_name: page.page_name,
        page_id: page.page_id,
        use_system_config: page.use_system_config,
        app_id: page.app_id,
        app_secret: '',
        webhook_verify_token: page.webhook_verify_token,
        auto_create_customer_from_phone: page.auto_create_customer_from_phone,
        auto_assign_lead_to_customer_assignee: page.auto_assign_lead_to_customer_assignee ?? true,
        lead_cleanup_days: page.lead_cleanup_days || 30,
        request_phone_template: page.request_phone_template,
        request_email_template: page.request_email_template,
        ai_agent: page.ai_agent,
        is_active: page.is_active,
      })
    } else {
      form.resetFields()
      form.setFieldsValue({
        use_system_config: true,
        is_active: true,
        auto_create_customer_from_phone: false,
        auto_assign_lead_to_customer_assignee: true,
        lead_cleanup_days: 30,
        request_phone_template: "Dạ chào bạn, để tiện chuyên viên tư vấn chi tiết và gửi bảng giá ưu đãi, bạn cho mình xin số điện thoại liên hệ với ạ ❤️",
        request_email_template: "Dạ bạn cho mình xin địa chỉ Email để bên em gửi catalogue và thông tin chi tiết qua email cho mình nhé 📧",
        ai_agent: null,
      })
    }
    setModalVisible(true)
  }

  const handleSave = async () => {
    if (maintenanceMode) { message.warning('⚠️ Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    try {
      const values = await form.validateFields()
      setSaving(true)
      if (!values.page_access_token && editingPage) delete values.page_access_token
      if (!values.app_secret && editingPage) delete values.app_secret
      if (editingPage && !isCreatingNew) {
        await api.patch(`/facebook/pages/${editingPage.id}/`, values)
        message.success('Đã cập nhật cấu hình Trang Facebook!')
      } else {
        await api.post('/facebook/pages/', values)
        message.success('Đã thêm Trang Facebook thành công!')
      }
      setModalVisible(false)
      fetchPages()
    } catch (err) {
      message.error(err.response?.data?.detail || err.response?.data?.page_name?.[0] || 'Lỗi khi lưu.')
    } finally { setSaving(false) }
  }

  const handleDisconnect = async (id) => {
    try {
      await api.delete(`/facebook/pages/${id}/`)
      message.success('Đã ngắt kết nối Trang. Lịch sử hội thoại & tin nhắn được bảo vệ an toàn!')
      fetchPages()
    } catch { message.error('Không thể ngắt kết nối trang này.') }
  }

  const handleReconnect = async (id) => {
    try {
      await api.post(`/facebook/pages/${id}/reconnect/`)
      message.success('Đã khôi phục kết nối và kích hoạt lại Trang!')
      fetchPages()
    } catch { message.error('Lỗi khi khôi phục kết nối.') }
  }

  const openDeleteModal = (page) => {
    setDeleteModal({ open: true, page })
    setDeleteConfirmText('')
  }

  const handlePermanentDelete = async () => {
    const { page } = deleteModal
    if (!page) return
    setDeleting(true)
    try {
      await api.delete(`/facebook/pages/${page.id}/permanent-delete/`)
      message.success(`Đã xoá vĩnh viễn Trang "${page.page_name}" và toàn bộ dữ liệu liên quan.`)
      setDeleteModal({ open: false, page: null })
      fetchPages()
    } catch { message.error('Lỗi khi xoá vĩnh viễn. Vui lòng thử lại.') }
    finally { setDeleting(false) }
  }

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', overflowX: 'hidden' }}>
      {/* Header */}
      {isMobile ? (
        <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Text type="secondary" style={{ fontSize: 13, lineHeight: 1.45 }}>
            Kết nối Fanpage Facebook để nhận tin nhắn và quản lý khách hàng trực tiếp trong CRM
          </Text>
          {pages.length > 0 ? (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              size="large"
              block
              onClick={() => handleOpenModal(null, true)}
              style={{ background: FB_BLUE, borderColor: FB_BLUE, borderRadius: 10, height: 42, fontWeight: 600 }}
            >
              Thêm Trang mới
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              size="large"
              block
              onClick={() => handleOpenModal(null, true)}
              style={{ background: FB_BLUE, borderColor: FB_BLUE, borderRadius: 10, height: 42, fontWeight: 600 }}
            >
              Kết nối Trang Facebook
            </Button>
          )}
        </div>
      ) : (
        <Row justify="space-between" align="middle" gutter={[16, 16]} style={{ marginBottom: 24 }}>
          <Col xs={24} md={14}>
            <Title level={4} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ color: FB_BLUE, fontWeight: 900, fontSize: 22 }}>𝐟</span>
              <span>Cấu hình Facebook Multi-Page Inbox</span>
            </Title>
            <Text type="secondary" style={{ display: 'block', marginTop: 4 }}>Kết nối Fanpage Facebook để nhận tin nhắn và quản lý khách hàng trực tiếp trong CRM</Text>
          </Col>
          <Col xs={24} md={10} style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Space wrap>
              {pages.length > 0 && (
                <Button onClick={() => handleOpenModal(null, true)} style={{ borderRadius: 16 }}>
                  + Thêm Trang mới
                </Button>
              )}
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => handleOpenModal(null, true)}
                style={{ background: FB_BLUE, borderColor: FB_BLUE, borderRadius: 20 }}
                disabled={pages.length > 0}
              >
                Kết nối Trang Facebook
              </Button>
            </Space>
          </Col>
        </Row>
      )}

      {/* Webhook Guide */}
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 20, borderRadius: 10, padding: isMobile ? '8px 12px' : '8px 15px', overflow: 'hidden' }}
        message="Hướng dẫn cấu hình Webhook trên Meta Developers"
        description={
          <div style={{ marginTop: 6 }}>
            <p style={{ margin: '2px 0' }}>
              Vào <b>Meta Developers → App → Messenger → Webhooks</b>, điền:
            </p>
            <p style={{ margin: '2px 0', wordBreak: 'break-all' }}>
              • <b>Callback URL:</b>{' '}
              <code style={{ background: '#e8f4fd', padding: '1px 6px', borderRadius: 4, wordBreak: 'break-all' }}>
                {window.location.origin}/api/facebook/webhook/
              </code>
            </p>
            <p style={{ margin: '2px 0' }}>
              • <b>Verify Token:</b> Chuỗi bí mật bạn tự đặt (giống trường Webhook Verify Token bên dưới)
            </p>
            <p style={{ margin: '2px 0' }}>
              • <b>Subscribe Events:</b> <code>messages</code>, <code>messaging_postbacks</code>
            </p>
            <Divider style={{ margin: '12px 0' }} />
            <p style={{ margin: '2px 0', fontWeight: 'bold' }}>
              Cấu hình Đăng nhập Facebook (Facebook Login → Cài đặt)
            </p>
            <p style={{ margin: '2px 0', wordBreak: 'break-word' }}>
              • <b>Miền ứng dụng (App Domains) [Cài đặt cơ bản]:</b>{' '}
              <code style={{ background: '#e8f4fd', padding: '1px 6px', borderRadius: 4, wordBreak: 'break-all' }}>
                {window.location.hostname}
              </code>
            </p>
            <p style={{ margin: '2px 0', wordBreak: 'break-word' }}>
              • <b>URI chuyển hướng OAuth hợp lệ (Valid OAuth Redirect URIs):</b>{' '}
              <code style={{ background: '#e8f4fd', padding: '1px 6px', borderRadius: 4, wordBreak: 'break-all' }}>
                {window.location.origin + window.location.pathname}
              </code>
            </p>
            <p style={{ margin: '8px 0 0', color: '#1877f2', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <BulbOutlined style={{ color: '#f59e0b' }} />
              <span>Bấm <b>"Đăng nhập Facebook"</b> sau khi lưu cấu hình App ID/Secret để tự động lấy Page Access Token.</span>
            </p>
          </div>
        }
      />

      {/* No pages state */}
      {pages.length === 0 && !loading ? (
        <Card style={{ textAlign: 'center', padding: '40px 20px', borderRadius: 12 }}>
          <span style={{ fontSize: 56, display: 'block', marginBottom: 16 }}>𝐟</span>
          <Title level={5} style={{ color: '#6b7280' }}>Chưa kết nối Trang Facebook nào</Title>
          <Paragraph type="secondary">Thêm cấu hình trang Facebook, sau đó bấm "Đăng nhập Facebook" để lấy Page Access Token tự động.</Paragraph>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => handleOpenModal(null, true)}
            style={{ background: FB_BLUE, borderColor: FB_BLUE, borderRadius: 20 }}>
            Tạo cấu hình đầu tiên
          </Button>
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 12 : 16 }}>
          {pages.map(page => (
            <Card
              key={page.id}
              style={{
                borderRadius: isMobile ? 14 : 12,
                border: page.is_active
                  ? (page.is_token_near_expiry ? '2px solid #fde68a' : '1px solid #bbf7d0')
                  : '1px solid #e5e7eb',
              }}
              styles={{ body: { padding: isMobile ? 14 : '20px 24px' } }}
            >
              <Row align="middle" gutter={isMobile ? [12, 12] : [16, 16]}>
                <Col xs={24} md={12} lg={14}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                    <div style={{
                      width: isMobile ? 46 : 52, height: isMobile ? 46 : 52, borderRadius: 12, background: '#dbeafe',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: isMobile ? 22 : 26, color: FB_BLUE, fontWeight: 900, flexShrink: 0,
                    }}>𝐟</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Text strong style={{ fontSize: isMobile ? 15.5 : 16, wordBreak: 'break-word' }}>{page.page_name}</Text>
                      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                        <TokenStatusBadge config={page} />
                        <Tag
                          color={(page.active_backup_count || 0) > 0 ? 'cyan' : 'default'}
                          icon={<SafetyCertificateOutlined />}
                          style={{ margin: 0, borderRadius: 6 }}
                        >
                          {page.active_backup_count || 0} Token dự phòng
                        </Tag>
                        <Tag color={page.is_active ? 'success' : 'error'} icon={page.is_active ? <CheckCircleOutlined /> : <WarningOutlined />} style={{ margin: 0, borderRadius: 6 }}>
                          {page.is_active ? 'Đang hoạt động' : 'Đã ngắt kết nối'}
                        </Tag>
                        {page.page_id && <Tag color="blue" style={{ margin: 0, borderRadius: 6 }}>ID: {page.page_id}</Tag>}
                        {page.use_system_config
                          ? <Tag color="purple" icon={<SettingOutlined />} style={{ margin: 0, borderRadius: 6 }}>App hệ thống</Tag>
                          : <Tag color="orange" icon={<SettingOutlined />} style={{ margin: 0, borderRadius: 6 }}>App riêng</Tag>}
                      </div>
                      {page.token_account_name && (
                        <Text type="secondary" style={{ fontSize: 12, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <KeyOutlined style={{ color: '#64748b' }} />
                          Token chính: <b>{page.token_account_name}</b> {page.primary_token_preview && `(${page.primary_token_preview})`}
                        </Text>
                      )}
                      <Text type="secondary" style={{ fontSize: 12, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                        {page.auto_create_customer_from_phone
                          ? <><RobotOutlined style={{ color: '#2563eb' }} /> Tự động tạo KH khi phát hiện SĐT</>
                          : <><UserOutlined /> Thêm KH thủ công</>}
                      </Text>
                    </div>
                  </div>
                </Col>
                <Col xs={24} md={12} lg={10}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: isMobile ? 'flex-start' : 'flex-end', borderTop: isMobile ? '1px dashed #e2e8f0' : 'none', paddingTop: isMobile ? 12 : 0 }}>
                    {page.is_active ? (
                      <>
                        <Tooltip title="Đăng nhập Facebook và tự động lấy Page Access Token">
                          <Button
                            type="primary"
                            icon={<LoginOutlined />}
                            onClick={() => handleFacebookLogin(page, 'primary')}
                            style={{ background: FB_BLUE, borderColor: FB_BLUE, borderRadius: 8 }}
                          >
                            Đăng nhập Facebook
                          </Button>
                        </Tooltip>
                        <Tooltip title="Nhập System User Token trực tiếp & quản lý danh sách Token dự phòng tự xoay">
                          <Button
                            icon={<KeyOutlined />}
                            onClick={() => openTokenManager(page)}
                            style={{
                              borderRadius: 8,
                              borderColor: page.token_status === 'invalid' ? '#ef4444' : '#0284c7',
                              color: page.token_status === 'invalid' ? '#dc2626' : '#0369a1',
                              fontWeight: 600,
                            }}
                          >
                            Token & Dự phòng ({page.active_backup_count || 0})
                          </Button>
                        </Tooltip>
                        {page.is_token_valid && (
                          <Tooltip title="Kiểm tra thời hạn & quyền của Token qua Meta API">
                            <Button
                              icon={<SafetyCertificateOutlined />}
                              loading={debuggingId === page.id}
                              onClick={() => handleDebugToken(page)}
                              style={{ borderRadius: 8 }}
                            >
                              Kiểm tra Token
                            </Button>
                          </Tooltip>
                        )}
                        <Button icon={<SettingOutlined />} onClick={() => handleOpenModal(page)} style={{ borderRadius: 8 }}>
                          Chỉnh sửa
                        </Button>
                        <Popconfirm
                          title={
                            <div style={{ maxWidth: 280 }}>
                              <div style={{ fontWeight: 700, marginBottom: 4 }}>Xác nhận ngắt kết nối?</div>
                              <div style={{ fontSize: 13, color: '#555' }}>
                                Trang sẽ bị <b>tạm dừng nhận tin nhắn mới</b>, nhưng <b style={{ color: '#10b981' }}>toàn bộ lịch sử hội thoại và tin nhắn được giữ nguyên hoàn toàn</b>. Bạn có thể khôi phục lại bất cứ lúc nào.
                              </div>
                            </div>
                          }
                          onConfirm={() => handleDisconnect(page.id)}
                          okText="Ngắt kết nối" cancelText="Hủy" okType="warning"
                          icon={<WarningOutlined style={{ color: '#f59e0b' }} />}
                        >
                          <Tooltip title="Tạm ngắt kết nối — lịch sử tin nhắn được bảo toàn, khôi phục được">
                            <Button danger icon={<DisconnectOutlined />} style={{ borderRadius: 8 }}>Ngắt kết nối</Button>
                          </Tooltip>
                        </Popconfirm>
                      </>
                    ) : (
                      <>
                        <Button
                          type="primary"
                          icon={<ReloadOutlined />}
                          onClick={() => handleReconnect(page.id)}
                          style={{ background: '#10b981', borderColor: '#10b981', borderRadius: 8 }}
                        >
                          Khôi phục kết nối
                        </Button>
                        <Button icon={<SettingOutlined />} onClick={() => handleOpenModal(page)} style={{ borderRadius: 8 }}>
                          Chỉnh sửa
                        </Button>
                        <Tooltip title="Xóa vĩnh viễn — mất toàn bộ lịch sử hội thoại, KHÔNG khôi phục được">
                          <Button danger icon={<DeleteOutlined />} onClick={() => openDeleteModal(page)} style={{ borderRadius: 8 }}>
                            Xóa vĩnh viễn
                          </Button>
                        </Tooltip>
                      </>
                    )}
                  </div>
                </Col>
              </Row>
              {page.is_active && page.token_status === 'invalid' && (
                <Alert
                  type="error"
                  showIcon
                  icon={<WarningOutlined />}
                  style={{ marginTop: 12, borderRadius: 8 }}
                  message="Token chính đang không hợp lệ hoặc đã bị thu hồi"
                  description={page.token_last_error || 'Vui lòng nhập System User Token hoặc thêm Token dự phòng mới để AI hoạt động trở lại.'}
                  action={
                    <Button size="small" type="primary" danger onClick={() => openTokenManager(page)}>
                      Xử lý ngay
                    </Button>
                  }
                />
              )}
            </Card>
          ))}
        </div>
      )}

      {/* ── Config Modal ─────────────────────────────────────────────────── */}
      <Modal
        open={modalVisible}
        title={editingPage && !isCreatingNew
          ? `Chỉnh sửa: ${editingPage.page_name}`
          : 'Thêm cấu hình Trang Facebook'}
        onCancel={() => setModalVisible(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText={editingPage && !isCreatingNew ? 'Lưu thay đổi' : 'Tạo cấu hình'}
        okButtonProps={{ style: { background: FB_BLUE } }}
        width={isMobile ? '96vw' : 600}
        styles={{ body: { maxHeight: '76vh', overflowY: 'auto' } }}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="page_name" label="Tên Trang Facebook" rules={[{ required: true, message: 'Vui lòng nhập tên' }]}>
            <Input placeholder="VD: Fanpage Nội Thất ABC" />
          </Form.Item>

          <Divider><Space size={6}><SettingOutlined /><span>Cấu hình Ứng dụng Facebook</span></Space></Divider>

          <Form.Item name="use_system_config" label="Sử dụng ứng dụng Facebook của Hệ thống" valuePropName="checked">
            <Switch
              checkedChildren="Dùng App hệ thống"
              unCheckedChildren="App riêng"
            />
          </Form.Item>

          {useSystemConfig === false && (
            <>
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12, borderRadius: 8 }}
                message="Bạn cần tự tạo App tại Meta Developers và nhập thông tin bên dưới."
              />
              <Form.Item name="app_id" label="Facebook App ID" rules={[{ required: true, message: 'Vui lòng nhập App ID' }]}>
                <Input placeholder="VD: 123456789012345" />
              </Form.Item>
              <Form.Item
                name="app_secret"
                label="Facebook App Secret"
                rules={[{ required: !editingPage || isCreatingNew, message: 'Vui lòng nhập App Secret' }]}
              >
                <Input.Password placeholder={editingPage && !isCreatingNew ? 'Để trống nếu không thay đổi' : 'Nhập App Secret...'} />
              </Form.Item>
              <Form.Item
                name="webhook_verify_token"
                label="Webhook Verify Token"
                tooltip="Chuỗi bí mật tự đặt, khai báo trùng trên Meta Developers"
              >
                <Input placeholder="VD: mysecret_2025" />
              </Form.Item>
            </>
          )}

          {useSystemConfig && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12, borderRadius: 8 }}
              message="Sẽ dùng App ID, App Secret và Webhook Verify Token do SuperAdmin cấu hình trong Cài đặt Hệ thống."
            />
          )}
          <Divider><Space size={6}><CheckCircleOutlined style={{ color: '#16a34a' }} /><span>Trạng thái & Tính năng</span></Space></Divider>
          <div style={{ background: '#f8fafc', padding: isMobile ? 12 : '16px 18px', borderRadius: 12, border: '1px solid #e2e8f0', marginBottom: 20 }}>
            <Row gutter={[20, 16]}>
              <Col xs={24} sm={12} md={6}>
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
                  <div style={{ minHeight: isMobile ? 24 : 36, display: 'flex', alignItems: 'center' }}>
                    <Text strong style={{ fontSize: 13, color: '#334155' }}>Trạng thái hoạt động</Text>
                  </div>
                  <Form.Item name="is_active" valuePropName="checked" noStyle>
                    <Switch checkedChildren="Hoạt động" unCheckedChildren="Tạm dừng" />
                  </Form.Item>
                </div>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
                  <div style={{ minHeight: isMobile ? 24 : 36, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Text strong style={{ fontSize: 13, color: '#334155' }}>Tự tạo KH từ SĐT</Text>
                    <Tooltip title="Tự động tạo Khách hàng CRM khi phát hiện SĐT trong hội thoại">
                      <InfoCircleOutlined style={{ color: '#94a3b8', cursor: 'pointer' }} />
                    </Tooltip>
                  </div>
                  <Form.Item name="auto_create_customer_from_phone" valuePropName="checked" noStyle>
                    <Switch checkedChildren="Tự động" unCheckedChildren="Thủ công" />
                  </Form.Item>
                </div>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
                  <div style={{ minHeight: isMobile ? 24 : 36, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Text strong style={{ fontSize: 13, color: '#334155' }}>Tự động gán hội thoại</Text>
                    <Tooltip title="Tự động gán hội thoại cho nhân viên phụ trách Khách hàng đó">
                      <InfoCircleOutlined style={{ color: '#94a3b8', cursor: 'pointer' }} />
                    </Tooltip>
                  </div>
                  <Form.Item name="auto_assign_lead_to_customer_assignee" valuePropName="checked" noStyle>
                    <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
                  </Form.Item>
                </div>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
                  <div style={{ minHeight: 36, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Text strong style={{ fontSize: 13, color: '#334155' }}>Dọn dẹp Lead rác</Text>
                    <Tooltip title="Hội thoại không có SĐT và không tương tác sau số ngày này sẽ tự động bị ẩn vào kho lưu trữ (3:00 sáng hàng ngày)">
                      <InfoCircleOutlined style={{ color: '#94a3b8', cursor: 'pointer' }} />
                    </Tooltip>
                  </div>
                  <Form.Item name="lead_cleanup_days" noStyle>
                    <InputNumber min={1} max={365} addonAfter="ngày" style={{ width: '100%' }} />
                  </Form.Item>
                </div>
              </Col>
            </Row>
          </div>

          <Divider><Space size={6}><RobotOutlined style={{ color: '#2563eb' }} /><span>Trợ lý AI (Giao việc tự động)</span></Space></Divider>
          <Form.Item name="ai_agent" label="Chọn Trợ lý AI" help="Khi chọn một AI Agent, nó sẽ tự động nhận và trả lời tin nhắn mới của khách hàng trên trang này.">
            <Select allowClear placeholder="-- Không sử dụng Trợ lý AI --">
              {aiAgents.map(agent => (
                <Select.Option key={agent.id} value={agent.id}>{agent.name} ({agent.model_name})</Select.Option>
              ))}
            </Select>
          </Form.Item>

          <Divider><Space size={6}><MessageOutlined style={{ color: '#1877f2' }} /><span>Mẫu tin nhắn xin thông tin (Quick Reply)</span></Space></Divider>
          <Form.Item
            name="request_phone_template"
            label="Lời nhắn xin SĐT (Mặc định)"
            tooltip="Mẫu tin nhắn sẽ gửi kèm nút 1 chạm xin SĐT từ Facebook Graph API"
          >
            <Input.TextArea rows={2} placeholder="Nhập lời nhắn xin số điện thoại..." />
          </Form.Item>
          <Form.Item
            name="request_email_template"
            label="Lời nhắn xin Email (Mặc định)"
            tooltip="Mẫu tin nhắn sẽ gửi kèm nút 1 chạm xin Email từ Facebook Graph API"
          >
            <Input.TextArea rows={2} placeholder="Nhập lời nhắn xin địa chỉ email..." />
          </Form.Item>

          {(editingPage && !isCreatingNew) && (
            <>
              <Divider><Space size={6}><KeyOutlined /><span>Cập nhật Token thủ công (nếu cần)</span></Space></Divider>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12, borderRadius: 8 }}
                message='Khuyến nghị: Dùng nút "Đăng nhập Facebook" để lấy token tự động thay vì nhập tay.'
              />
              <Form.Item
                name="page_access_token"
                label="Page Access Token (thủ công)"
              >
                <Input.Password placeholder="Để trống nếu không cập nhật token" />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>

      {/* ── Token & Multi-Backup Manager Modal ───────────────────────────── */}
      <Modal
        open={Boolean(tokenModalPage)}
        title={
          tokenModalPage ? (
            <Space>
              <KeyOutlined style={{ color: FB_BLUE }} />
              <span>Quản lý Token & Dự phòng: {tokenModalPage.page_name}</span>
            </Space>
          ) : 'Quản lý Token & Dự phòng'
        }
        onCancel={() => setTokenModalPageId(null)}
        footer={[
          <Button key="check" icon={<SafetyCertificateOutlined />} loading={checkingAllTokens}
            onClick={() => tokenModalPage && handleCheckAllTokens(tokenModalPage)}>
            Kiểm tra toàn bộ Token
          </Button>,
          <Button key="close" type="primary" onClick={() => setTokenModalPageId(null)}>
            Đóng
          </Button>,
        ]}
        width={isMobile ? '96vw' : 720}
        styles={{ body: { maxHeight: '76vh', overflowY: 'auto' } }}
      >
        {tokenModalPage && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 8 }}>
            {/* 1. Token chính hiện tại */}
            <Card
              size="small"
              style={{
                borderRadius: 10,
                borderColor: tokenModalPage.token_status === 'invalid' ? '#fca5a5' : '#bfdbfe',
                background: tokenModalPage.token_status === 'invalid' ? '#fef2f2' : '#f8fafc',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <Text strong style={{ fontSize: 14 }}>Token chính đang dùng</Text>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                    <TokenStatusBadge config={tokenModalPage} />
                    {tokenModalPage.primary_token_preview && (
                      <Tag color="geekblue" style={{ margin: 0 }}>{tokenModalPage.primary_token_preview}</Tag>
                    )}
                    {tokenModalPage.token_account_name && (
                      <Tag icon={<UserOutlined />} style={{ margin: 0 }}>{tokenModalPage.token_account_name}</Tag>
                    )}
                  </div>
                  {tokenModalPage.token_last_error && (
                    <Text type="danger" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
                      Lỗi gần nhất: {tokenModalPage.token_last_error}
                    </Text>
                  )}
                </div>
                <Button
                  size="small"
                  icon={<LoginOutlined />}
                  onClick={() => handleFacebookLogin(tokenModalPage, 'primary')}
                >
                  Đổi qua Facebook Login
                </Button>
              </div>
            </Card>

            {/* 2. Nhập System User Token trực tiếp */}
            <Card
              size="small"
              title={
                <Space>
                  <CloudServerOutlined style={{ color: '#0284c7' }} />
                  <span>Nhập System User Token trực tiếp (Khuyên dùng)</span>
                </Space>
              }
              style={{ borderRadius: 10 }}
            >
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12, borderRadius: 8 }}
                message="System User Token từ Meta Business Manager không gắn với tài khoản Facebook cá nhân nên không bị mất hiệu lực khi đổi mật khẩu."
              />
              <Row gutter={[12, 10]}>
                <Col xs={24} md={10}>
                  <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Nhãn nhận diện (tùy chọn)</Text>
                  <Input
                    placeholder="VD: System User Meta BM / FB Giám đốc"
                    value={sysTokenLabel}
                    onChange={e => setSysTokenLabel(e.target.value)}
                  />
                </Col>
                <Col xs={24} md={14}>
                  <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Chuỗi System User Token / Page Access Token</Text>
                  <Input.Password
                    placeholder="Dán chuỗi EAA... lấy từ Meta Business Settings"
                    value={sysTokenInput}
                    onChange={e => setSysTokenInput(e.target.value)}
                  />
                </Col>
                <Col xs={24}>
                  <Checkbox
                    checked={demoteOldToBackup}
                    onChange={e => setDemoteOldToBackup(e.target.checked)}
                  >
                    Tự động giữ lại Token chính cũ (nếu còn hoạt động) đưa xuống danh sách dự phòng khi thay Token chính mới
                  </Checkbox>
                </Col>
                <Col xs={24}>
                  <Space wrap>
                    <Button
                      type="primary"
                      icon={<KeyOutlined />}
                      loading={submittingToken}
                      onClick={() => handleSubmitDirectToken('primary')}
                      style={{ background: FB_BLUE, borderColor: FB_BLUE }}
                    >
                      Đặt làm Token chính
                    </Button>
                    <Button
                      icon={<PlusOutlined />}
                      loading={submittingToken}
                      onClick={() => handleSubmitDirectToken('backup')}
                    >
                      Thêm làm Token dự phòng
                    </Button>
                  </Space>
                </Col>
              </Row>

              <Collapse
                ghost
                size="small"
                style={{ marginTop: 8 }}
                items={[
                  {
                    key: 'guide',
                    label: <Text style={{ fontSize: 12, color: '#0369a1' }}>Hướng dẫn 4 bước lấy System User Token trên Meta Business Manager</Text>,
                    children: (
                      <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.7, color: '#475569' }}>
                        <li>Truy cập <b>business.facebook.com</b> → <b>Cài đặt doanh nghiệp (Business Settings)</b> → <b>Người dùng hệ thống (System Users)</b>.</li>
                        <li>Tạo System User vai trò <b>Quản trị viên (Admin)</b>, sau đó bấm <b>Chỉ định tài sản (Assign Assets)</b> và cấp full quyền cho <b>Trang Facebook</b> + <b>Ứng dụng CRM</b>.</li>
                        <li>Bấm <b>Tạo mã truy cập (Generate Token)</b> → chọn App CRM → chọn thời hạn <b>Không bao giờ hết hạn (Never)</b>.</li>
                        <li>Tích đủ quyền <code>pages_messaging</code>, <code>pages_manage_metadata</code>, <code>pages_read_engagement</code>, <code>pages_show_list</code> → Copy Token và dán vào ô trên.</li>
                      </ol>
                    ),
                  },
                ]}
              />
            </Card>

            {/* 3. Danh sách Token dự phòng tự xoay & nút lấy thêm qua Facebook Login */}
            <Card
              size="small"
              title={
                <Space>
                  <SafetyCertificateOutlined style={{ color: '#059669' }} />
                  <span>Token dự phòng tự xoay ({(tokenModalPage.backup_tokens_info || []).length})</span>
                </Space>
              }
              extra={
                <Button
                  type="primary"
                  size="small"
                  icon={<LoginOutlined />}
                  onClick={() => handleFacebookLogin(tokenModalPage, 'backup')}
                  style={{ background: '#059669', borderColor: '#059669' }}
                >
                  Thêm qua Đăng nhập Facebook
                </Button>
              }
              style={{ borderRadius: 10 }}
            >
              <Paragraph type="secondary" style={{ fontSize: 12.5, marginBottom: 12 }}>
                Khi Token chính bị lỗi (đổi mật khẩu Facebook, thu hồi phiên...), hệ thống sẽ tự động xoay sang Token dự phòng bên dưới để AI và CSKH tiếp tục trả lời ngay lập tức, đồng thời gửi cảnh báo tới Admin.
              </Paragraph>

              {(!tokenModalPage.backup_tokens_info || tokenModalPage.backup_tokens_info.length === 0) ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="Chưa có Token dự phòng nào. Hãy bấm 'Thêm qua Đăng nhập Facebook' bằng tài khoản Admin khác của Trang hoặc dán System User Token ở trên."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {tokenModalPage.backup_tokens_info.map((bk) => (
                    <div
                      key={bk.id}
                      style={{
                        border: `1px solid ${bk.status === 'invalid' ? '#fecaca' : '#d1fae5'}`,
                        background: bk.status === 'invalid' ? '#fef2f2' : '#f0fdf4',
                        borderRadius: 8,
                        padding: '10px 12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <Text strong>{bk.label}</Text>
                          <Tag color={bk.status === 'invalid' ? 'error' : 'success'} style={{ margin: 0 }}>
                            {bk.status === 'invalid' ? 'Đã lỗi' : 'Sẵn sàng'}
                          </Tag>
                          <Tag color="blue" style={{ margin: 0 }}>{bk.source_display}</Tag>
                          <Tag style={{ margin: 0 }}>{bk.token_preview}</Tag>
                        </div>
                        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                          Thời hạn: {bk.expires_at_display}
                          {bk.added_by ? ` • Thêm bởi: ${bk.added_by}` : ''}
                        </Text>
                        {bk.last_error && (
                          <Text type="danger" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
                            Lỗi: {bk.last_error}
                          </Text>
                        )}
                      </div>
                      <Space wrap>
                        <Button
                          size="small"
                          icon={<SwapOutlined />}
                          loading={actionBackupId === bk.id}
                          onClick={() => handlePromoteBackupToken(tokenModalPage, bk.id)}
                        >
                          Đặt làm chính
                        </Button>
                        <Popconfirm
                          title="Xóa Token dự phòng này?"
                          okText="Xóa"
                          cancelText="Hủy"
                          onConfirm={() => handleRemoveBackupToken(tokenModalPage, bk.id)}
                        >
                          <Button
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            loading={actionBackupId === bk.id}
                          >
                            Xóa
                          </Button>
                        </Popconfirm>
                      </Space>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}
      </Modal>

      {/* ── Chọn Trang sau OAuth ─────────────────────────────────────────── */}
      <Modal
        open={selectPageModal}
        title={
          oauthMode === 'backup'
            ? 'Đăng nhập thành công! Chọn Trang để thêm làm Token Dự Phòng'
            : 'Đăng nhập thành công! Chọn Trang Facebook để kết nối'
        }
        onCancel={() => setSelectPageModal(false)}
        footer={null}
        width={isMobile ? '96vw' : 560}
      >
        {oauthUserName && (
          <Alert
            type="success"
            showIcon
            style={{ marginBottom: 12, borderRadius: 8 }}
            message={
              <span>
                Đang lấy quyền từ tài khoản Facebook: <b>{oauthUserName}</b>
                {oauthMode === 'backup' ? ' (Lưu vào danh sách Token dự phòng tự xoay)' : ' (Đặt làm Token chính)'}
              </span>
            }
          />
        )}
        <Paragraph type="secondary" style={{ marginBottom: 16 }}>
          {oauthMode === 'backup'
            ? 'Chọn đúng Fanpage cần bổ sung lớp Token dự phòng từ tài khoản Facebook này.'
            : 'Bên dưới là danh sách các Trang Facebook mà tài khoản của bạn đang quản lý. Chọn trang muốn kết nối vào CRM.'}
        </Paragraph>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {oauthPages.map(pg => (
            <Card
              key={pg.id}
              hoverable
              style={{ borderRadius: 10, cursor: 'pointer' }}
              bodyStyle={{ padding: '14px 16px' }}
              onClick={() => handleSelectPage(pg)}
            >
              <Row align="middle" gutter={12}>
                <Col>
                  {pg.picture?.data?.url
                    ? <img src={pg.picture.data.url} style={{ width: 40, height: 40, borderRadius: 8 }} alt={pg.name} />
                    : <div style={{ width: 40, height: 40, borderRadius: 8, background: '#dbeafe', display: 'flex', alignItems: 'center', justifyContent: 'center', color: FB_BLUE, fontWeight: 900 }}>𝐟</div>
                  }
                </Col>
                <Col flex="auto">
                  <Text strong>{pg.name}</Text>
                  <div style={{ fontSize: 12, color: '#6b7280' }}>
                    {pg.category} · ID: {pg.id}
                    {pg.fan_count != null && ` · ${pg.fan_count.toLocaleString()} người theo dõi`}
                  </div>
                </Col>
                <Col>
                  <Button type="primary" size="small" style={{ background: FB_BLUE, borderRadius: 14 }}>
                    Kết nối
                  </Button>
                </Col>
              </Row>
            </Card>
          ))}
        </div>
      </Modal>

      {/* ── Safe Delete Modal ─────────────────────────────────────────────────── */}
      <Modal
        open={deleteModal.open}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#dc2626' }}>
            <DeleteOutlined style={{ fontSize: 20 }} />
            <span>Xóa vĩnh viễn Trang Facebook</span>
          </div>
        }
        onCancel={() => setDeleteModal({ open: false, page: null })}
        footer={[
          <Button key="cancel" onClick={() => setDeleteModal({ open: false, page: null })}>
            Hủy bỏ
          </Button>,
          <Button
            key="confirm"
            danger
            type="primary"
            icon={<DeleteOutlined />}
            disabled={deleteConfirmText !== 'DELETE'}
            loading={deleting}
            onClick={handlePermanentDelete}
          >
            Xác nhận xóa vĩnh viễn
          </Button>,
        ]}
        width={isMobile ? '96vw' : 500}
      >
        {deleteModal.page && (
          <div>
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 16, borderRadius: 8 }}
              message="Hành động này KHÔNG THỂ hoàn tác!"
              description={
                <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 2 }}>
                  <li>Toàn bộ <b>lịch sử hội thoại</b> với khách hàng từ trang này sẽ <b style={{ color: '#dc2626' }}>bị xóa sạch</b></li>
                  <li>Toàn bộ <b>tin nhắn, file đính kèm, ghi chú nội bộ</b> sẽ bị xóa</li>
                  <li>Các <b>khách hàng CRM được tạo từ trang này</b> sẽ không bị ảnh hưởng</li>
                </ul>
              }
            />

            <div style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: 8,
              padding: '12px 16px',
              marginBottom: 16,
            }}>
              <Text strong style={{ color: '#dc2626' }}>Trang sẽ bị xóa:</Text>
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 8, background: '#1877f2',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: '#fff', fontWeight: 900, fontSize: 18, flexShrink: 0,
                }}>𝐟</div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{deleteModal.page.page_name}</div>
                  {deleteModal.page.page_id && (
                    <div style={{ fontSize: 12, color: '#6b7280' }}>ID: {deleteModal.page.page_id}</div>
                  )}
                </div>
              </div>
            </div>

            <div style={{ marginBottom: 8 }}>
              <Text>Để xác nhận, hãy nhập chính xác <Text strong style={{ color: '#dc2626', fontSize: 15 }}>DELETE</Text> vào ô bên dưới:</Text>
            </div>
            <Input
              size="large"
              placeholder="Nhập DELETE để xác nhận"
              value={deleteConfirmText}
              onChange={e => setDeleteConfirmText(e.target.value.toUpperCase())}
              style={{
                borderColor: deleteConfirmText === 'DELETE' ? '#10b981' : '#d1d5db',
                fontWeight: 700,
                letterSpacing: 2,
                textAlign: 'center',
              }}
              onPressEnter={() => deleteConfirmText === 'DELETE' && handlePermanentDelete()}
            />
            {deleteConfirmText.length > 0 && deleteConfirmText !== 'DELETE' && (
              <Text type="danger" style={{ fontSize: 12, marginTop: 4, display: 'block' }}>
                <CloseCircleOutlined style={{ marginRight: 4 }} />
                Vui lòng nhập đúng: <b>DELETE</b>
              </Text>
            )}
            {deleteConfirmText === 'DELETE' && (
              <Text style={{ fontSize: 12, marginTop: 4, display: 'block', color: '#10b981' }}>
                <CheckCircleOutlined style={{ marginRight: 4 }} />
                Đã xác nhận — nhấn nút đỏ bên dưới để tiến hành xóa
              </Text>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
