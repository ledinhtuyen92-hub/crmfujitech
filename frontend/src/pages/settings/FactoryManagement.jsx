import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ToolOutlined,
} from '@ant-design/icons'
import {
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
import api from '../../utils/api'
import { useAuth } from '../../contexts/AuthContext'
import { useResponsive } from '../../hooks/useResponsive'

const { Title, Text } = Typography

export default function FactoryManagement() {
  const { token } = theme.useToken()
  const { checkMaintenance } = useAuth()
  const { isMobile } = useResponsive()
  const [messageApi, contextHolder] = message.useMessage()

  const [factories, setFactories] = useState([])
  const [warehouses, setWarehouses] = useState([])
  const [loading, setLoading] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingFactory, setEditingFactory] = useState(null)
  
  // State xoá
  const [deletingFactory, setDeletingFactory] = useState(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

  const [form] = Form.useForm()

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const [factoriesRes, warehousesRes] = await Promise.all([
        api.get('production/factories/'),
        api.get('inventory/warehouses/'),
      ])
      const factoriesData = Array.isArray(factoriesRes.data) ? factoriesRes.data : factoriesRes.data?.results ?? []
      const warehousesData = Array.isArray(warehousesRes.data) ? warehousesRes.data : warehousesRes.data?.results ?? []
      setFactories(factoriesData)
      setWarehouses(warehousesData)
    } catch {
      messageApi.error('Không thể tải dữ liệu nhà máy.')
    } finally {
      setLoading(false)
    }
  }, [messageApi])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // ── Modal Tạo / Sửa ───────────────────────────────────────────────
  const openModal = (factory = null) => {
    if (checkMaintenance()) return
    setEditingFactory(factory)
    form.setFieldsValue({
      name: factory?.name ?? '',
      location: factory?.location ?? '',
      linked_warehouse: factory?.linked_warehouse ?? null,
      is_active: factory?.is_active ?? true,
    })
    setModalOpen(true)
  }

  const handleSubmit = async (values) => {
    try {
      const payload = { ...values }
      if (payload.linked_warehouse === undefined) {
        payload.linked_warehouse = null
      }

      if (editingFactory) {
        await api.patch(`production/factories/${editingFactory.id}/`, payload)
        messageApi.success('Cập nhật nhà máy thành công.')
      } else {
        await api.post('production/factories/', payload)
        messageApi.success('Tạo nhà máy thành công.')
      }
      setModalOpen(false)
      fetchData()
    } catch (err) {
      const errors = err.response?.data
      if (errors && typeof errors === 'object') {
        messageApi.error(Object.values(errors).flat().join(' '))
      } else {
        messageApi.error('Có lỗi xảy ra, vui lòng thử lại sau.')
      }
    }
  }

  // ── Xóa Nhà máy ──────────────────────────────────────────────────
  const openDeleteModal = (factory) => {
    if (checkMaintenance()) return
    setDeletingFactory(factory)
    setDeleteConfirmText('')
  }

  const handleDelete = async () => {
    if (deleteConfirmText !== deletingFactory.name) {
      messageApi.error('Vui lòng nhập đúng tên nhà máy để xác nhận.')
      return
    }
    try {
      await api.delete(`production/factories/${deletingFactory.id}/`)
      messageApi.success('Đã xoá nhà máy.')
      setDeletingFactory(null)
      fetchData()
    } catch (err) {
      const detail = err.response?.data?.detail || 'Không thể xóa nhà máy (có thể do nhà máy đã được gán vào lệnh sản xuất).'
      messageApi.error(detail)
    }
  }

  // ── Table Columns ────────────────────────────────────────────────
  const columns = [
    {
      title: 'Tên nhà máy',
      dataIndex: 'name',
      key: 'name',
      render: (text) => <Text strong>{text}</Text>,
    },
    {
      title: 'Địa chỉ',
      dataIndex: 'location',
      key: 'location',
    },
    {
      title: 'Kho liên kết',
      dataIndex: 'linked_warehouse_name',
      key: 'linked_warehouse_name',
      render: (text) => text || <Text type="secondary">Chưa liên kết</Text>,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'is_active',
      key: 'is_active',
      render: (isActive) => (
        <Tag color={isActive ? 'success' : 'default'}>
          {isActive ? 'Hoạt động' : 'Tạm ngưng'}
        </Tag>
      ),
    },
    {
      title: 'Hành động',
      key: 'actions',
      width: 120,
      render: (_, record) => (
        <Space>
          <Tooltip title="Chỉnh sửa">
            <Button
              type="text"
              icon={<EditOutlined style={{ color: token.colorPrimary }} />}
              onClick={() => openModal(record)}
            />
          </Tooltip>
          <Tooltip title="Xoá">
            <Button
              type="text"
              danger
              icon={<DeleteOutlined />}
              onClick={() => openDeleteModal(record)}
            />
          </Tooltip>
        </Space>
      ),
    },
  ]

  if (isMobile) {
    return (
      <div>
        {contextHolder}
        <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Text type="secondary" style={{ fontSize: 13, lineHeight: 1.45 }}>
            Thiết lập các xưởng / nhà máy sản xuất và liên kết Kho vật tư mặc định để hệ thống tự động gợi ý khi xuất kho.
          </Text>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            size="large"
            block
            onClick={() => openModal()}
            style={{ background: '#1649c9', borderRadius: 10, height: 42, fontWeight: 600 }}
          >
            Thêm nhà máy
          </Button>
        </div>

        <List
          split={false}
          dataSource={factories}
          loading={loading}
          pagination={{ pageSize: 25, size: 'small' }}
          renderItem={(item) => (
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <Text strong style={{ fontSize: 15.5, color: '#4f46e5', wordBreak: 'break-word' }}>{item.name}</Text>
                <Tag color={item.is_active ? 'success' : 'default'} style={{ margin: 0, borderRadius: 6, flexShrink: 0 }}>
                  {item.is_active ? 'Hoạt động' : 'Tạm ngưng'}
                </Tag>
              </div>
              <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: 10, border: '1px solid #f1f5f9', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div>
                  <Text type="secondary" style={{ fontSize: 12.5 }}>Địa chỉ: </Text>
                  <Text style={{ fontSize: 13 }}>{item.location || 'Chưa cập nhật'}</Text>
                </div>
                <div>
                  <Text type="secondary" style={{ fontSize: 12.5 }}>Kho liên kết: </Text>
                  {item.linked_warehouse_name ? <Text style={{ fontSize: 13 }}>{item.linked_warehouse_name}</Text> : <Text type="secondary" style={{ fontSize: 13 }}>Chưa liên kết</Text>}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', borderTop: '1px dashed #e2e8f0', paddingTop: 10 }}>
                <Button size="small" icon={<EditOutlined />} onClick={() => openModal(item)} style={{ borderRadius: 8 }}>
                  Sửa
                </Button>
                <Button size="small" danger icon={<DeleteOutlined />} onClick={() => openDeleteModal(item)} style={{ borderRadius: 8 }}>
                  Xóa
                </Button>
              </div>
            </List.Item>
          )}
        />

        <Modal
          title={editingFactory ? 'Chỉnh sửa nhà máy' : 'Thêm nhà máy mới'}
          open={modalOpen}
          onCancel={() => setModalOpen(false)}
          footer={null}
          destroyOnClose
          width="96vw"
        >
          <Form
            form={form}
            layout="vertical"
            onFinish={handleSubmit}
            initialValues={{ is_active: true }}
            style={{ marginTop: 16 }}
          >
            <Form.Item
              name="name"
              label="Tên nhà máy"
              rules={[{ required: true, message: 'Vui lòng nhập tên nhà máy!' }]}
            >
              <Input placeholder="VD: Nhà máy mộc số 1" />
            </Form.Item>
            <Form.Item name="location" label="Địa chỉ">
              <Input placeholder="VD: Lô 12 Khu Công Nghiệp..." />
            </Form.Item>
            <Form.Item
              name="linked_warehouse"
              label="Kho liên kết mặc định"
              tooltip="Hệ thống sẽ ưu tiên chọn Nhà máy này nếu vật tư được xuất từ kho liên kết."
            >
              <Select
                placeholder="Chọn kho vật tư"
                allowClear
                options={warehouses.map((w) => ({ label: w.name, value: w.id }))}
              />
            </Form.Item>
            <Form.Item name="is_active" valuePropName="checked" label="Trạng thái hoạt động">
              <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
            </Form.Item>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <Button onClick={() => setModalOpen(false)} style={{ flex: 1, height: 40, borderRadius: 8 }}>Hủy</Button>
              <Button type="primary" htmlType="submit" style={{ flex: 1, height: 40, borderRadius: 8 }}>Lưu lại</Button>
            </div>
          </Form>
        </Modal>

        <Modal
          title={
            <Space>
              <DeleteOutlined style={{ color: token.colorError }} />
              <Text strong>Xác nhận xóa nhà máy</Text>
            </Space>
          }
          open={!!deletingFactory}
          onCancel={() => setDeletingFactory(null)}
          footer={null}
          width="96vw"
        >
          <Typography.Paragraph style={{ marginTop: 12 }}>
            Bạn sắp xoá nhà máy <Text strong>{deletingFactory?.name}</Text>. Hành động này không thể hoàn tác và chỉ thực hiện được nếu nhà máy chưa có lệnh sản xuất nào.
          </Typography.Paragraph>
          <Typography.Paragraph>
            Vui lòng nhập lại tên <Text strong>{deletingFactory?.name}</Text> để xác nhận:
          </Typography.Paragraph>
          <Input
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder={`Nhập "${deletingFactory?.name}"`}
            style={{ marginBottom: 16 }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <Button onClick={() => setDeletingFactory(null)} style={{ flex: 1, height: 40, borderRadius: 8 }}>Hủy</Button>
            <Button
              danger
              type="primary"
              disabled={deleteConfirmText !== deletingFactory?.name}
              onClick={handleDelete}
              style={{ flex: 1, height: 40, borderRadius: 8 }}
            >
              Đồng ý xóa
            </Button>
          </div>
        </Modal>
      </div>
    )
  }

  return (
    <Card
      title={
        <Space>
          <ToolOutlined style={{ color: token.colorPrimary }} />
          <Title level={4} style={{ margin: 0 }}>
            Cấu hình Nhà máy Sản xuất
          </Title>
        </Space>
      }
      extra={
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => openModal()}
        >
          Thêm nhà máy
        </Button>
      }
      styles={{ body: { padding: '16px 24px' } }}
      bordered={false}
    >
      {contextHolder}
      <Typography.Paragraph type="secondary" style={{ marginBottom: 24 }}>
        Thiết lập các xưởng / nhà máy sản xuất của công ty và liên kết với Kho vật tư mặc định.
        Hệ thống sẽ dựa vào liên kết này để tự động gợi ý nhà máy tương ứng khi xuất kho.
      </Typography.Paragraph>

      <Table
        scroll={{ x: 'max-content' }}
        columns={columns}
        dataSource={factories}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 25 }}
      />

      <Modal
        title={editingFactory ? 'Chỉnh sửa nhà máy' : 'Thêm nhà máy mới'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        footer={null}
        destroyOnClose
        width={isMobile ? '95vw' : 520}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSubmit}
          initialValues={{ is_active: true }}
          style={{ marginTop: 24 }}
        >
          <Form.Item
            name="name"
            label="Tên nhà máy"
            rules={[{ required: true, message: 'Vui lòng nhập tên nhà máy!' }]}
          >
            <Input placeholder="VD: Nhà máy mộc số 1" />
          </Form.Item>

          <Form.Item
            name="location"
            label="Địa chỉ"
          >
            <Input placeholder="VD: Lô 12 Khu Công Nghiệp..." />
          </Form.Item>

          <Form.Item
            name="linked_warehouse"
            label="Kho liên kết mặc định"
            tooltip="Hệ thống sẽ ưu tiên chọn Nhà máy này nếu vật tư được xuất từ kho liên kết."
          >
            <Select
              placeholder="Chọn kho vật tư"
              allowClear
              options={warehouses.map((w) => ({
                label: w.name,
                value: w.id,
              }))}
            />
          </Form.Item>

          <Form.Item
            name="is_active"
            valuePropName="checked"
            label="Trạng thái hoạt động"
          >
            <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
          </Form.Item>

          <Divider />
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setModalOpen(false)}>Hủy</Button>
            <Button type="primary" htmlType="submit">
              Lưu lại
            </Button>
          </Space>
        </Form>
      </Modal>

      <Modal
        title={
          <Space>
            <DeleteOutlined style={{ color: token.colorError }} />
            <Text strong>Xác nhận xóa nhà máy</Text>
          </Space>
        }
        open={!!deletingFactory}
        onCancel={() => setDeletingFactory(null)}
        footer={null}
      >
        <Typography.Paragraph style={{ marginTop: 16 }}>
          Bạn sắp xoá nhà máy <Text strong>{deletingFactory?.name}</Text>. Hành động này không thể hoàn tác và chỉ thực hiện được nếu nhà máy chưa có lệnh sản xuất nào.
        </Typography.Paragraph>
        <Typography.Paragraph>
          Vui lòng nhập lại tên <Text strong>{deletingFactory?.name}</Text> để xác nhận:
        </Typography.Paragraph>
        <Input
          value={deleteConfirmText}
          onChange={(e) => setDeleteConfirmText(e.target.value)}
          placeholder={`Nhập "${deletingFactory?.name}"`}
          style={{ marginBottom: 24 }}
        />
        <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button onClick={() => setDeletingFactory(null)}>Hủy</Button>
          <Button
            danger
            type="primary"
            disabled={deleteConfirmText !== deletingFactory?.name}
            onClick={handleDelete}
          >
            Đồng ý xóa
          </Button>
        </Space>
      </Modal>
    </Card>
  )
}
