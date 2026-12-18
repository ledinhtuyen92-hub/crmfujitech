import {
  DeleteOutlined,
  EditOutlined,
  InfoCircleOutlined,
  LockOutlined,
  MailOutlined,
  PhoneOutlined,
  PlusOutlined,
  UnlockOutlined,
  UserOutlined,
} from '@ant-design/icons'
import {
  Avatar,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
  List,
} from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useResponsive } from '../../hooks/useResponsive'
import api from '../../utils/api'

const { Title, Text } = Typography

// Màu avatar ngẫu nhiên theo tên
const avatarColors = ['#2563eb', '#7c3aed', '#dc2626', '#d97706', '#059669', '#0891b2']
function getAvatarColor(name) {
  const idx = (name?.charCodeAt(0) ?? 0) % avatarColors.length
  return avatarColors[idx]
}
function getInitials(name) {
  if (!name) return '?'
  const parts = name.trim().split(' ')
  return parts.length > 1
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : name.slice(0, 2).toUpperCase()
}

export default function UserManagement() {
  const { token } = theme.useToken()
  const { user: currentUser, checkMaintenance } = useAuth()
  const { isMobile } = useResponsive()
  const [messageApi, contextHolder] = message.useMessage()

  const [users, setUsers] = useState([])
  const [roles, setRoles] = useState([])
  const [departments, setDepartments] = useState([])
  const [loading, setLoading] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState(null)
  
  // State xoá nhân viên
  const [deletingUser, setDeletingUser] = useState(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

  // State tìm kiếm & lọc
  const [searchText, setSearchText] = useState('')
  const [selectedDepId, setSelectedDepId] = useState(undefined)

  const [form] = Form.useForm()

  const fetchData = useCallback(async () => {
    await Promise.resolve()
    setLoading(true)
    try {
      const [usersRes, rolesRes, depsRes] = await Promise.all([
        api.get('users/users/'),
        api.get('users/roles/'),
        api.get('users/departments/'),
      ])
      const usersData = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.results ?? []
      const rolesData = Array.isArray(rolesRes.data) ? rolesRes.data : rolesRes.data?.results ?? []
      const depsData = Array.isArray(depsRes.data) ? depsRes.data : depsRes.data?.results ?? []
      setUsers(usersData)
      setRoles(rolesData)
      setDepartments(depsData)
    } catch {
      messageApi.error('Không thể tải dữ liệu nhân viên.')
    } finally {
      setLoading(false)
    }
  }, [messageApi])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // ── Modal ─────────────────────────────────────────────────────────
  const openModal = (user = null) => {
    if (checkMaintenance()) return
    setEditingUser(user)
    form.setFieldsValue(
      user
        ? {
            full_name: user.full_name,
            email: user.email,
            username: user.username,
            phone: user.phone,
            job_title: user.job_title,
            role: user.role,
            department: user.department,
            extra_departments: user.extra_departments || [],
            is_active: user.is_active,
            is_company_admin: user.is_company_admin,
            is_auto_assign_target: user.is_auto_assign_target,
            password: '',
          }
        : {
            full_name: '',
            email: '',
            username: '',
            phone: '',
            job_title: '',
            role: undefined,
            department: undefined,
            extra_departments: [],
            is_active: true,
            is_company_admin: false,
            is_auto_assign_target: false,
            password: '',
          },
    )
    setModalOpen(true)
  }

  const handleSubmit = async (values) => {
    const payload = { ...values }
    // Xóa password nếu để trống khi sửa
    if (!payload.password) delete payload.password
    
    // Ant Design clears select as undefined, which PATCH ignores. Explicitly set to null to clear.
    if (payload.department === undefined) payload.department = null;
    if (payload.role === undefined) payload.role = null;
    if (payload.extra_departments === undefined) payload.extra_departments = [];

    try {
      if (editingUser) {
        await api.patch(`users/users/${editingUser.id}/`, payload)
        messageApi.success('Cập nhật nhân viên thành công.')
      } else {
        await api.post('users/users/', payload)
        messageApi.success('Tạo tài khoản nhân viên thành công.')
      }
      setModalOpen(false)
      fetchData()
    } catch (err) {
      const errors = err.response?.data
      if (errors && typeof errors === 'object') {
        messageApi.error(Object.values(errors).flat().join(' '))
      } else {
        messageApi.error('Có lỗi xảy ra.')
      }
    }
  }

  const toggleActive = async (user) => {
    if (checkMaintenance()) return
    try {
      await api.patch(`users/users/${user.id}/`, { is_active: !user.is_active })
      messageApi.success(user.is_active ? 'Đã khóa tài khoản.' : 'Đã kích hoạt tài khoản.')
      fetchData()
    } catch {
      messageApi.error('Không thể thay đổi trạng thái.')
    }
  }

  const handleDelete = async () => {
    if (!deletingUser) return
    if (deleteConfirmText !== deletingUser.username) {
      messageApi.error('Tên đăng nhập không khớp. Vui lòng nhập lại.')
      return
    }
    try {
      await api.delete(`users/users/${deletingUser.id}/`)
      messageApi.success(`Đã xóa tài khoản ${deletingUser.username} và tự động chuyển giao dữ liệu cho Admin công ty.`)
      setDeletingUser(null)
      setDeleteConfirmText('')
      fetchData()
    } catch {
      messageApi.error('Không thể xóa tài khoản này.')
    }
  }

  // ── Columns ───────────────────────────────────────────────────────
  const columns = [
    {
      title: 'Nhân viên',
      key: 'user',
      render: (_, record) => (
        <Space>
          <Avatar
            size={40}
            style={{
              background: `linear-gradient(135deg, ${getAvatarColor(record.full_name)} 0%, #1e3a8a 100%)`,
              fontWeight: 700,
              fontSize: 14,
              flexShrink: 0,
            }}
          >
            {getInitials(record.full_name)}
          </Avatar>
          <div>
            <div style={{ fontWeight: 600, color: token.colorText }}>{record.full_name}</div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              @{record.username}
            </Text>
          </div>
        </Space>
      ),
    },
    {
      title: 'Liên hệ',
      key: 'contact',
      render: (_, record) => (
        <div>
          <div style={{ fontSize: 13 }}>
            <MailOutlined style={{ marginRight: 4, color: token.colorTextSecondary }} />
            {record.email}
          </div>
          {record.phone && (
            <div style={{ fontSize: 12, color: token.colorTextSecondary, marginTop: 2 }}>
              <PhoneOutlined style={{ marginRight: 4 }} />
              {record.phone}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Vị trí / Vai trò',
      key: 'role',
      render: (_, record) => (
        <div>
          <Space direction="vertical" size={2}>
            {record.department_name ? (
              <Tag color="geekblue" style={{ fontWeight: 600 }}>
                {record.department_name}
              </Tag>
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>Chưa gán phòng</Text>
            )}
            {record.extra_department_names?.length > 0 && (
              <Space wrap size={2}>
                {record.extra_department_names.map((name) => (
                  <Tag key={name} color="cyan" style={{ fontSize: 11, margin: 0 }}>
                    {name} (Kiêm nhiệm)
                  </Tag>
                ))}
              </Space>
            )}
            {record.role_name ? (
              <Tag color="purple" style={{ fontWeight: 600 }}>
                {record.role_name}
              </Tag>
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>Chưa gán quyền</Text>
            )}
          </Space>
          {record.job_title && (
            <div style={{ fontSize: 12, color: token.colorTextSecondary, marginTop: 4 }}>
              {record.job_title}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Phân quyền',
      key: 'admin',
      align: 'center',
      render: (_, record) => (
        <div>
          {record.is_company_admin && (
            <Tag color="gold" style={{ fontWeight: 600 }}>
              Admin công ty
            </Tag>
          )}
          {!record.is_company_admin && (
            <Tag color="default">Nhân viên</Tag>
          )}
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_, record) =>
        record.is_active ? (
          <Tag color="success">Đang làm việc</Tag>
        ) : (
          <Tag color="error">Đã khóa</Tag>
        ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      render: (_, record) => {
        const isSelf = record.id === currentUser?.id
        return (
          <Space>
            <Tooltip title="Chỉnh sửa">
              <Button type="text" icon={<EditOutlined />} onClick={() => openModal(record)} />
            </Tooltip>
            <Tooltip title={record.is_active ? 'Khóa tài khoản' : 'Mở khóa'}>
              <Button
                type="text"
                danger={record.is_active}
                icon={record.is_active ? <LockOutlined /> : <UnlockOutlined />}
                disabled={isSelf}
                onClick={() => toggleActive(record)}
              />
            </Tooltip>
            {!isSelf && (
              <Tooltip title="Xóa">
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => { if (!checkMaintenance()) setDeletingUser(record) }}
                />
              </Tooltip>
            )}
          </Space>
        )
      },
    },
  ]

  const filteredUsers = users.filter((u) => {
    if (selectedDepId && u.department !== selectedDepId && !(u.extra_departments || []).includes(selectedDepId)) return false
    if (!searchText) return true
    const searchLower = searchText.toLowerCase()
    return (
      (u.username || '').toLowerCase().includes(searchLower) ||
      (u.full_name || '').toLowerCase().includes(searchLower) ||
      (u.email || '').toLowerCase().includes(searchLower) ||
      (u.phone || '').toLowerCase().includes(searchLower) ||
      (u.job_title || '').toLowerCase().includes(searchLower)
    )
  })

  return (
    <div id="user-management-page">
      {contextHolder}

      {isMobile ? (
        <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Text type="secondary" style={{ fontSize: 13, lineHeight: 1.45 }}>
            Tạo tài khoản, gán chức danh và phân quyền cho nhân viên trong công ty
          </Text>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            size="large"
            block
            onClick={() => openModal()}
            style={{ background: '#1649c9', borderRadius: 10, height: 42, fontWeight: 600 }}
            id="btn-add-user"
          >
            Thêm nhân viên
          </Button>
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            marginBottom: 28,
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <Title level={2} style={{ margin: 0 }}>
              Quản lý Nhân viên
            </Title>
            <Text type="secondary">
              Tạo tài khoản, gán chức danh và phân quyền cho nhân viên trong công ty
            </Text>
          </div>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            size="large"
            onClick={() => openModal()}
            style={{ background: '#1649c9' }}
            id="btn-add-user"
          >
            Thêm nhân viên
          </Button>
        </div>
      )}

      {isMobile ? (
        <>
          <Card
            style={{ borderRadius: 14, marginBottom: 12, boxShadow: '0 2px 8px rgba(15,23,42,0.04)' }}
            styles={{ body: { padding: 12 } }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Input.Search
                placeholder="Tìm theo tên, tài khoản, email, SĐT..."
                allowClear
                style={{ width: '100%' }}
                onChange={(e) => setSearchText(e.target.value)}
              />
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="Lọc theo Phòng ban"
                allowClear
                style={{ width: '100%' }}
                value={selectedDepId}
                onChange={setSelectedDepId}
                options={departments.map((d) => ({ value: d.id, label: d.name }))}
              />
            </div>
          </Card>

          <List
            split={false}
            dataSource={filteredUsers}
            loading={loading}
            pagination={{ pageSize: 25, size: 'small' }}
            renderItem={(record) => {
              const isSelf = record.id === currentUser?.id
              return (
                <List.Item
                  style={{
                    padding: 14,
                    marginBottom: 10,
                    borderRadius: 14,
                    background: '#fff',
                    border: '1px solid #eef2f6',
                    boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
                    display: 'block',
                  }}
                >
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10 }}>
                    <Avatar
                      size={46}
                      style={{
                        background: `linear-gradient(135deg, ${getAvatarColor(record.full_name)} 0%, #1e3a8a 100%)`,
                        fontWeight: 700,
                        fontSize: 15,
                        flexShrink: 0,
                      }}
                    >
                      {getInitials(record.full_name)}
                    </Avatar>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ fontWeight: 700, color: token.colorText, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {record.full_name}
                        </div>
                        {record.is_company_admin ? (
                          <Tag color="gold" style={{ fontWeight: 600, margin: 0, borderRadius: 6, flexShrink: 0 }}>Admin</Tag>
                        ) : (
                          <Tag color="default" style={{ margin: 0, borderRadius: 6, flexShrink: 0 }}>Nhân viên</Tag>
                        )}
                      </div>
                      <Text type="secondary" style={{ fontSize: 12.5, display: 'block' }}>@{record.username}</Text>
                    </div>
                  </div>

                  <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: 10, border: '1px solid #f1f5f9', marginBottom: 10 }}>
                    <div style={{ fontSize: 13, marginBottom: record.phone ? 4 : 0, wordBreak: 'break-word', color: '#334155' }}>
                      <MailOutlined style={{ marginRight: 6, color: token.colorTextSecondary }} />
                      {record.email}
                    </div>
                    {record.phone && (
                      <div style={{ fontSize: 13, color: '#334155' }}>
                        <PhoneOutlined style={{ marginRight: 6, color: token.colorTextSecondary }} />
                        {record.phone}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                    {record.department_name ? (
                      <Tag color="geekblue" style={{ fontWeight: 600, margin: 0, borderRadius: 6 }}>{record.department_name}</Tag>
                    ) : (
                      <Tag style={{ margin: 0, borderRadius: 6 }}>Chưa gán phòng</Tag>
                    )}
                    {record.extra_department_names?.map((name) => (
                      <Tag key={name} color="cyan" style={{ fontSize: 11, margin: 0, borderRadius: 6 }}>{name} (Kiêm nhiệm)</Tag>
                    ))}
                    {record.role_name ? (
                      <Tag color="purple" style={{ fontWeight: 600, margin: 0, borderRadius: 6 }}>{record.role_name}</Tag>
                    ) : (
                      <Tag style={{ margin: 0, borderRadius: 6 }}>Chưa gán quyền</Tag>
                    )}
                    {record.job_title && (
                      <Text type="secondary" style={{ fontSize: 12, width: '100%', marginTop: 2 }}>
                        Chức danh: {record.job_title}
                      </Text>
                    )}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px dashed #e2e8f0', paddingTop: 10, gap: 8, flexWrap: 'wrap' }}>
                    {record.is_active ? (
                      <Tag color="success" style={{ margin: 0, borderRadius: 6 }}>Đang làm việc</Tag>
                    ) : (
                      <Tag color="error" style={{ margin: 0, borderRadius: 6 }}>Đã khóa</Tag>
                    )}
                    <Space size={6}>
                      <Button size="small" icon={<EditOutlined />} onClick={() => openModal(record)} style={{ borderRadius: 8 }}>
                        Sửa
                      </Button>
                      <Button
                        size="small"
                        danger={record.is_active}
                        icon={record.is_active ? <LockOutlined /> : <UnlockOutlined />}
                        disabled={isSelf}
                        onClick={() => toggleActive(record)}
                        style={{ borderRadius: 8 }}
                      >
                        {record.is_active ? 'Khóa' : 'Mở'}
                      </Button>
                      {!isSelf && (
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => { if (!checkMaintenance()) setDeletingUser(record) }}
                          style={{ borderRadius: 8 }}
                        />
                      )}
                    </Space>
                  </div>
                </List.Item>
              )
            }}
          />
        </>
      ) : (
        <Card style={{ borderRadius: 12, boxShadow: '0 2px 12px rgba(15,23,42,0.08)' }}>
          <div style={{ display: 'flex', gap: 16, marginBottom: 16, flexWrap: 'wrap' }}>
            <Input.Search
              placeholder="Tìm kiếm theo tên, tài khoản, email, SĐT..."
              allowClear
              style={{ width: 320 }}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Lọc theo Phòng ban"
              allowClear
              style={{ width: 250 }}
              value={selectedDepId}
              onChange={setSelectedDepId}
              options={departments.map((d) => ({ value: d.id, label: d.name }))}
            />
          </div>
          <Table scroll={{ x: 'max-content' }}
            id="user-table"
            columns={columns}
            dataSource={filteredUsers}
            rowKey="id"
            loading={loading}
            pagination={{ pageSize: 25, showTotal: (total) => `${total} nhân viên` }}
          />
        </Card>
      )}

      {/* ── Modal ──────────────────────────────────────────────── */}
      <Modal
        title={
          <Space>
            <UserOutlined />
            <span>
              {editingUser ? `Sửa: ${editingUser.full_name}` : 'Thêm nhân viên mới'}
            </span>
          </Space>
        }
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        footer={null}
        destroyOnClose
        width={isMobile ? '96vw' : 580}
        styles={{ body: { maxHeight: '75vh', overflowY: 'auto' } }}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSubmit}
          requiredMark={false}
          style={{ marginTop: 16 }}
        >
          <Row gutter={12}>
            <Col xs={24} md={14}>
              <Form.Item
                name="full_name"
                label="Họ và tên"
                rules={[{ required: true, message: 'Vui lòng nhập họ tên' }]}
              >
                <Input size="large" placeholder="Nguyễn Văn An" />
              </Form.Item>
            </Col>
            <Col xs={24} md={10}>
              <Form.Item name="phone" label="Số điện thoại">
                <Input size="large" placeholder="0901234567" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item
                name="email"
                label="Email"
                rules={[
                  { required: true, message: 'Vui lòng nhập email' },
                  { type: 'email', message: 'Email không hợp lệ' },
                ]}
              >
                <Input size="large" placeholder="nhanvien@congty.vn" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="username"
                label="Tên đăng nhập"
                rules={[{ required: true, message: 'Vui lòng nhập tên đăng nhập' }]}
              >
                <Input size="large" placeholder="nguyenvanan" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={24}>
              <Form.Item name="job_title" label="Chức danh">
                <Input size="large" placeholder="Vd: Giám đốc Kinh doanh" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item name="department" label="Phòng ban chính">
                <Select
                  size="large"
                  placeholder="Chọn phòng ban chính..."
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                  onChange={(deptId) => {
                    const primaryDept = departments.find((d) => d.id === deptId)
                    const currentExtras = form.getFieldValue('extra_departments') || []
                    const hasAutoInExtras = currentExtras.some((extraId) => {
                      const d = departments.find((item) => item.id === extraId)
                      return !!d?.is_auto_assign_target
                    })
                    if (primaryDept?.is_auto_assign_target || hasAutoInExtras) {
                      form.setFieldsValue({ is_auto_assign_target: true })
                    } else {
                      form.setFieldsValue({ is_auto_assign_target: false })
                    }
                  }}
                  allowClear
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="role" label="Vai trò (nhóm quyền)">
                <Select
                  size="large"
                  placeholder="Chọn vai trò..."
                  options={roles.map((r) => ({ value: r.id, label: r.name }))}
                  allowClear
                />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} md={24}>
              <Form.Item
                name="extra_departments"
                label="Phòng ban kiêm nhiệm (nhiều phòng ban)"
                tooltip="Chọn thêm các phòng ban mà nhân viên này kiêm nhiệm, hỗ trợ hoặc tham gia nhóm chat nội bộ"
              >
                <Select
                  mode="multiple"
                  size="large"
                  placeholder="Chọn thêm các phòng ban kiêm nhiệm..."
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                  onChange={(extraVals) => {
                    const currentPrimaryId = form.getFieldValue('department')
                    const primaryDept = departments.find((d) => d.id === currentPrimaryId)
                    const hasAutoInExtras = (extraVals || []).some((extraId) => {
                      const d = departments.find((item) => item.id === extraId)
                      return !!d?.is_auto_assign_target
                    })
                    if (primaryDept?.is_auto_assign_target || hasAutoInExtras) {
                      form.setFieldsValue({ is_auto_assign_target: true })
                    } else {
                      form.setFieldsValue({ is_auto_assign_target: false })
                    }
                  }}
                  allowClear
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="password"
            label={editingUser ? 'Mật khẩu mới (để trống nếu không đổi)' : 'Mật khẩu'}
            rules={
              editingUser
                ? []
                : [
                    { required: true, message: 'Vui lòng nhập mật khẩu' },
                    { min: 8, message: 'Tối thiểu 8 ký tự' },
                  ]
            }
          >
            <Input.Password
              size="large"
              prefix={<LockOutlined />}
              placeholder={editingUser ? '••••••••' : 'Tối thiểu 8 ký tự'}
            />
          </Form.Item>

          <Divider style={{ margin: '8px 0 16px' }} />

          <Row gutter={12}>
            <Col xs={24} md={12}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  marginBottom: 10,
                }}
              >
                <span style={{ fontWeight: 500, fontSize: 13.5, color: '#0f172a' }}>Tình trạng làm việc</span>
                <Form.Item name="is_active" valuePropName="checked" noStyle>
                  <Switch checkedChildren="Đang làm việc" unCheckedChildren="Đã nghỉ việc" />
                </Form.Item>
              </div>
            </Col>
            <Col xs={24} md={12}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  marginBottom: 10,
                }}
              >
                <span style={{ fontWeight: 500, fontSize: 13.5, color: '#0f172a' }}>Quyền Admin công ty</span>
                <Form.Item name="is_company_admin" valuePropName="checked" noStyle>
                  <Switch checkedChildren="Admin" unCheckedChildren="Nhân viên" />
                </Form.Item>
              </div>
            </Col>
          </Row>

          {/* Hộp cấu hình: Nhận khách tự động (Cá nhân) */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 16,
              padding: '12px 16px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 8,
              marginTop: 4,
              marginBottom: 16,
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 13.5, color: '#0f172a', marginBottom: 2 }}>
                Nhận khách tự động (Cá nhân)
              </div>
              <div style={{ fontSize: 12, color: '#64748b', lineHeight: '1.4' }}>
                Gạt Tắt nếu nhân viên nghỉ phép, nghỉ ốm hoặc tạm dừng nhận khách mới. Gạt Bật khi làm việc trở lại.
              </div>
            </div>
            <Form.Item name="is_auto_assign_target" valuePropName="checked" noStyle>
              <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
            </Form.Item>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <Button onClick={() => setModalOpen(false)} style={{ flex: isMobile ? 1 : 'none', height: isMobile ? 40 : undefined, borderRadius: 8 }}>
              Hủy
            </Button>
            <Button type="primary" htmlType="submit" style={{ background: '#1649c9', flex: isMobile ? 1 : 'none', height: isMobile ? 40 : undefined, borderRadius: 8 }}>
              {editingUser ? 'Lưu thay đổi' : 'Tạo tài khoản'}
            </Button>
          </div>
        </Form>
      </Modal>

      {/* ── Modal Xác Nhận Xóa ───────────────────────────────────── */}
      <Modal
        title={
          <Space>
            <DeleteOutlined style={{ color: token.colorError }} />
            <span style={{ color: token.colorError }}>Xóa tài khoản vĩnh viễn</span>
          </Space>
        }
        open={!!deletingUser}
        onCancel={() => {
          setDeletingUser(null)
          setDeleteConfirmText('')
        }}
        onOk={handleDelete}
        okText="Xóa vĩnh viễn"
        cancelText="Hủy"
        okButtonProps={{ danger: true, disabled: deleteConfirmText !== deletingUser?.username }}
      >
        <div style={{ marginBottom: 16 }}>
          Hành động này <strong>không thể hoàn tác</strong>.
          <div style={{ background: '#fffbe6', border: '1px solid #ffe58f', padding: '8px 12px', borderRadius: 6, margin: '10px 0', color: '#d46b08', fontSize: 13 }}>
            <InfoCircleOutlined style={{ marginRight: 6 }} />
            <strong>Lưu ý:</strong> Toàn bộ dữ liệu (Đơn hàng, Báo giá, Lịch sử chăm sóc, v.v.) sẽ được <strong>tự động chuyển giao cho Admin công ty</strong>. Riêng Khách hàng do nhân viên này phụ trách sẽ được chuyển thành <strong>"Chưa có nhân viên phụ trách"</strong> để thuận tiện phân bổ lại.
          </div>
          Vui lòng nhập tên đăng nhập <Text strong type="danger">{deletingUser?.username}</Text> để xác nhận:
        </div>
        <Input
          placeholder={`Nhập ${deletingUser?.username}`}
          value={deleteConfirmText}
          onChange={(e) => setDeleteConfirmText(e.target.value)}
          onPressEnter={handleDelete}
        />
      </Modal>
    </div>
  )
}
