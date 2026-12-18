import { useState, useEffect } from 'react'
import {
  Alert, Button, Card, Col, Form, Input,
  message, Modal, Row, Select, Space, Switch, Table, Tag, Typography, Tooltip, List
} from 'antd'
import {
  FileTextOutlined, PlusOutlined, EditOutlined, DeleteOutlined, InfoCircleOutlined, CloudSyncOutlined, BookOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import api from '../../utils/api'
import { useAuth } from '../../contexts/AuthContext'
import { useResponsive } from '../../hooks/useResponsive'
import ZnsMappingCheatSheetModal from '../../components/ZnsMappingCheatSheetModal'

const { Title, Text } = Typography
const { Option } = Select

export default function ZaloTemplatePage() {
  const { maintenanceMode, hasPermission } = useAuth()
  const { isMobile } = useResponsive()
  const canManageTemplates = hasPermission('zalo.manage_templates') || hasPermission('zalo.config')
  const [templates, setTemplates] = useState([])
  const [oaList, setOaList] = useState([])
  const [loading, setLoading] = useState(false)
  const [modalVisible, setModalVisible] = useState(false)
  const [cheatSheetOpen, setCheatSheetOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState(null)
  const [form] = Form.useForm()

  const fetchTemplates = async () => {
    setLoading(true)
    try {
      const res = await api.get('/zalo/templates/')
      const data = Array.isArray(res.data) ? res.data : res.data?.results ?? []
      setTemplates(data)
    } catch (e) {
      console.error(e)
      message.error('Lỗi khi tải dữ liệu template.')
    } finally {
      setLoading(false)
    }
  }

  const fetchOaList = async () => {
    try {
      const res = await api.get('/zalo/templates/oa-list/')
      setOaList(Array.isArray(res.data) ? res.data : [])
    } catch (e) {
      console.error('Không thể tải danh sách Zalo OA:', e)
    }
  }

  useEffect(() => {
    fetchTemplates()
    fetchOaList()
  }, [])

  const handleOpenModal = (template = null) => {
    if (maintenanceMode) { message.warning('⚠️ Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    setEditingTemplate(template)
    if (template) {
      form.setFieldsValue({
        name: template.name,
        zalo_template_id: template.zalo_template_id,
        template_type: template.template_type,
        content_preview: template.content_preview,
        params_schema: JSON.stringify(template.params_schema, null, 2),
        oa_config: template.oa_config || null,
        is_active: template.is_active,
      })
    } else {
      form.resetFields()
      form.setFieldsValue({
        is_active: true,
        template_type: 'custom',
        params_schema: '{\n  "ten_khach_hang": "Tên khách hàng",\n  "ma_don_hang": "Mã đơn hàng"\n}',
        oa_config: oaList.length === 1 ? oaList[0].id : null,
      })
    }
    setModalVisible(true)
  }

  const handleDelete = async (id) => {
    if (maintenanceMode) { message.warning('⚠️ Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    try {
      await api.delete(`/zalo/templates/${id}/`)
      message.success('Đã xóa mẫu ZNS!')
      fetchTemplates()
    } catch {
      message.error('Không thể xóa mẫu ZNS.')
    }
  }

  const handleSyncTemplates = async () => {
    if (maintenanceMode) { message.warning('⚠️ Hệ thống đang bảo trì. Chức năng tạm khóa!'); return }
    setSyncing(true)
    try {
      const res = await api.post('/zalo/templates/sync/')
      message.success(res.data?.detail || 'Đồng bộ thành công!')
      fetchTemplates()
    } catch (err) {
      message.error(err.response?.data?.detail || 'Lỗi khi đồng bộ từ Zalo.')
    } finally {
      setSyncing(false)
    }
  }

  const handleInsertParam = (key, label) => {
    try {
      const current = form.getFieldValue('params_schema')
      let obj = {}
      if (current && current.trim()) {
        try { obj = JSON.parse(current) } catch { obj = {} }
      }
      obj[key] = label || key
      form.setFieldsValue({ params_schema: JSON.stringify(obj, null, 2) })
    } catch (e) {
      console.error(e)
    }
  }

  const handleSave = async () => {
    try {
      const values = await form.validateFields()
      // Parse JSON for params_schema
      try {
        values.params_schema = JSON.parse(values.params_schema)
      } catch (e) {
        message.error('Định dạng Cấu trúc tham số (JSON) không hợp lệ!')
        return
      }

      setSaving(true)
      if (editingTemplate) {
        await api.patch(`/zalo/templates/${editingTemplate.id}/`, values)
        message.success('Cập nhật mẫu ZNS thành công!')
      } else {
        await api.post('/zalo/templates/', values)
        message.success('Thêm mẫu ZNS thành công!')
      }
      setModalVisible(false)
      fetchTemplates()
    } catch (err) {
      if (err.response?.data) {
        const errors = err.response.data
        for (const key in errors) {
          message.error(`${key}: ${errors[key]}`)
        }
      } else if (err.errorFields) {
        return
      } else {
        message.error('Lỗi khi lưu mẫu ZNS.')
      }
    } finally {
      setSaving(false)
    }
  }

  const columns = [
    {
      title: 'Tên mẫu',
      dataIndex: 'name',
      key: 'name',
      render: (text) => <Text strong>{text}</Text>,
    },
    {
      title: 'Zalo Template ID',
      dataIndex: 'zalo_template_id',
      key: 'zalo_template_id',
      render: (text) => <Tag color="blue">{text}</Tag>,
    },
    {
      title: 'OA Gửi',
      dataIndex: 'oa_name',
      key: 'oa_name',
      render: (oaName) => oaName
        ? <Tag color="geekblue" style={{ fontWeight: 500 }}>{oaName}</Tag>
        : <Tag color="warning">Chưa gán OA</Tag>,
    },

    {
      title: 'Trạng thái',
      dataIndex: 'is_active',
      key: 'is_active',
      render: (isActive) => (
        <Tag color={isActive ? 'success' : 'default'}>
          {isActive ? 'Hoạt động' : 'Tạm dừng'}
        </Tag>
      ),
    },
    {
      title: 'Ngày tạo',
      dataIndex: 'created_at',
      key: 'created_at',
      render: (text) => dayjs(text).format('DD/MM/YYYY'),
    },
    {
      title: 'Thao tác',
      key: 'action',
      render: (_, record) => (
        <Space size="middle">
          {canManageTemplates && (
            <Button
              type="text"
              icon={<EditOutlined />}
              onClick={() => handleOpenModal(record)}
            />
          )}
          {canManageTemplates && (
            <Button
              type="text"
              danger
              icon={<DeleteOutlined />}
              onClick={() => {
                Modal.confirm({
                  title: 'Xác nhận xóa',
                  content: `Bạn có chắc chắn muốn xóa mẫu ZNS "${record.name}"?`,
                  okText: 'Xóa',
                  okType: 'danger',
                  cancelText: 'Hủy',
                  onOk: () => handleDelete(record.id),
                })
              }}
            />
          )}
        </Space>
      ),
    },
  ]

  return (
    <div>
      {isMobile ? (
        <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Text type="secondary" style={{ fontSize: 13, lineHeight: 1.45 }}>
            Đồng bộ các mẫu tin nhắn ZNS đã được Zalo OA xét duyệt để gửi cho khách hàng
          </Text>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Button
              icon={<BookOutlined />}
              onClick={() => setCheatSheetOpen(true)}
              style={{ flex: '1 1 calc(50% - 4px)', borderRadius: 10, height: 38 }}
            >
              Biến hệ thống
            </Button>
            {canManageTemplates && (
              <Button
                icon={<CloudSyncOutlined />}
                onClick={handleSyncTemplates}
                loading={syncing}
                style={{ flex: '1 1 calc(50% - 4px)', borderRadius: 10, height: 38 }}
              >
                Đồng bộ Zalo
              </Button>
            )}
          </div>
          {canManageTemplates && (
            <Button
              type="primary"
              size="large"
              block
              icon={<PlusOutlined />}
              onClick={() => handleOpenModal()}
              style={{ background: '#0068ff', borderColor: '#0068ff', borderRadius: 10, height: 42, fontWeight: 600 }}
            >
              Thêm Mẫu ZNS
            </Button>
          )}
        </div>
      ) : (
        <div style={{ marginBottom: 24, display: 'flex', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <Title level={4} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileTextOutlined style={{ color: '#0068ff' }} />
              Quản lý Mẫu ZNS
            </Title>
            <Text type="secondary">Đồng bộ các mẫu tin nhắn ZNS đã được Zalo OA xét duyệt để gửi cho khách hàng</Text>
          </div>
          <Space>
            <Button
              icon={<BookOutlined />}
              onClick={() => setCheatSheetOpen(true)}
            >
              Danh mục biến hệ thống
            </Button>
            {canManageTemplates && (
              <>
                <Button
                  icon={<CloudSyncOutlined />}
                  onClick={handleSyncTemplates}
                  loading={syncing}
                >
                  Đồng bộ từ Zalo
                </Button>
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => handleOpenModal()}
                  style={{ background: '#0068ff', borderColor: '#0068ff' }}
                >
                  Thêm Mẫu ZNS
                </Button>
              </>
            )}
          </Space>
        </div>
      )}

      {isMobile ? (
        <List
          split={false}
          dataSource={templates}
          loading={loading}
          renderItem={(record) => {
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
                  <Text strong style={{ fontSize: 15, wordBreak: 'break-word', flex: 1 }}>{record.name}</Text>
                  <Tag color={record.is_active ? 'success' : 'default'} style={{ margin: 0, borderRadius: 6, flexShrink: 0 }}>
                    {record.is_active ? 'Hoạt động' : 'Tạm dừng'}
                  </Tag>
                </div>

                <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: 10, border: '1px solid #f1f5f9', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>Template ID:</Text>
                    <Tag color="blue" style={{ margin: 0, borderRadius: 6 }}>{record.zalo_template_id}</Tag>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>OA Gửi:</Text>
                    {record.oa_name
                      ? <Tag color="geekblue" style={{ margin: 0, borderRadius: 6 }}>{record.oa_name}</Tag>
                      : <Tag color="warning" style={{ margin: 0, borderRadius: 6 }}>Chưa gán OA</Tag>}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px dashed #e2e8f0', paddingTop: 10, gap: 8 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>Ngày tạo: {dayjs(record.created_at).format('DD/MM/YYYY')}</Text>
                  <Space size={6}>
                    {canManageTemplates && (
                      <Button size="small" icon={<EditOutlined />} onClick={() => handleOpenModal(record)} style={{ borderRadius: 8 }}>
                        Sửa
                      </Button>
                    )}
                    {canManageTemplates && (
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        style={{ borderRadius: 8 }}
                        onClick={() => {
                          Modal.confirm({
                            title: 'Xác nhận xóa',
                            content: `Bạn có chắc chắn muốn xóa mẫu ZNS "${record.name}"?`,
                            okText: 'Xóa',
                            okType: 'danger',
                            cancelText: 'Hủy',
                            onOk: () => handleDelete(record.id),
                          })
                        }}
                      >
                        Xóa
                      </Button>
                    )}
                  </Space>
                </div>
              </List.Item>
            )
          }}
        />
      ) : (
        <Card style={{ borderRadius: 12 }} styles={{ body: { padding: 0 } }}>
          <Table scroll={{ x: 'max-content' }}
            columns={columns}
            dataSource={templates}
            rowKey="id"
            loading={loading}
            pagination={false}
          />
        </Card>
      )}

      <Modal
        title={
          <Space>
            <FileTextOutlined style={{ color: '#0068ff' }} />
            {editingTemplate ? 'Chỉnh sửa Mẫu ZNS' : 'Thêm Mẫu ZNS mới'}
          </Space>
        }
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        onOk={handleSave}
        okText="Lưu Mẫu ZNS"
        cancelText="Huỷ"
        confirmLoading={saving}
        width={isMobile ? '96vw' : 600}
        styles={{ body: { maxHeight: '76vh', overflowY: 'auto' } }}
        okButtonProps={{ style: { background: '#0068ff', borderColor: '#0068ff' } }}
      >
        <Alert
          type="info" showIcon style={{ marginBottom: 20 }}
          message="Lưu ý: Mẫu ZNS phải được tạo và xét duyệt trên hệ thống Zalo (ZCA) trước khi thêm vào đây. ID Mẫu ZNS phải trùng khớp chính xác."
        />
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} md={14}>
              <Form.Item name="name" label="Tên gợi nhớ" rules={[{ required: true, message: 'Vui lòng nhập tên mẫu' }]}>
                <Input placeholder="VD: Mẫu Xác nhận Đơn hàng" />
              </Form.Item>
            </Col>
            <Col xs={24} md={10}>
              <Form.Item name="zalo_template_id" label="Zalo Template ID" rules={[{ required: true, message: 'Bắt buộc' }]}>
                <Input placeholder="ID từ Zalo (VD: 123456)" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="oa_config"
            label="Zalo OA Gửi"
            rules={[{ required: true, message: 'Vui lòng chọn Zalo OA sẽ gửi mẫu tin này' }]}
          >
            <Select
              placeholder="Chọn Zalo OA gửi mẫu tin này"
              allowClear
              optionLabelProp="label"
            >
              {oaList.map(oa => (
                <Option key={oa.id} value={oa.id} label={oa.oa_name}>
                  {oa.oa_name}
                  {oa.oa_id && <span style={{ marginLeft: 8, color: '#888', fontSize: 12 }}>({oa.oa_id})</span>}
                </Option>
              ))}
            </Select>
          </Form.Item>



          <Form.Item name="content_preview" label="Nội dung mẫu (Chỉ để xem và dễ nhớ)">
            <Input.TextArea rows={3} placeholder="Ví dụ: Xin chào <ten_khach_hang>, đơn hàng <ma_don_hang> của bạn đã được xác nhận..." />
          </Form.Item>

          <Form.Item 
            name="params_schema" 
            label={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', flexWrap: 'wrap', gap: 6 }}>
                <span>
                  Cấu trúc Tham số (JSON)
                  <Tooltip title="Các tham số (biến) mà Zalo yêu cầu truyền vào mẫu này. Định dạng JSON mapping giữa key tham số và mô tả.">
                    <InfoCircleOutlined style={{ marginLeft: 6, color: '#9ca3af' }} />
                  </Tooltip>
                </span>
                <Button
                  type="link"
                  size="small"
                  icon={<BookOutlined />}
                  onClick={() => setCheatSheetOpen(true)}
                  style={{ padding: 0, fontSize: 12, height: 'auto', fontWeight: 600, color: '#2563eb' }}
                >
                  Tra cứu & Chèn nhanh
                </Button>
              </div>
            }
            rules={[{ required: true, message: 'Vui lòng nhập cấu trúc JSON' }]}
            extra="Nhấn 'Tra cứu & Chèn nhanh' để xem toàn bộ biến CRM hỗ trợ và chèn trực tiếp vào đây."
          >
            <Input.TextArea rows={4} style={{ fontFamily: 'monospace' }} />
          </Form.Item>

          <Form.Item name="is_active" label="Trạng thái" valuePropName="checked">
            <Switch checkedChildren="Hoạt động" unCheckedChildren="Tạm dừng" />
          </Form.Item>
        </Form>
      </Modal>

      <ZnsMappingCheatSheetModal
        open={cheatSheetOpen}
        onCancel={() => setCheatSheetOpen(false)}
        onInsertParam={handleInsertParam}
      />
    </div>
  )
}
