import React, { useState, useEffect, useCallback } from 'react'
import { Modal, Table, Button, Space, Input, ColorPicker, Form, Popconfirm, message, Tag } from 'antd'
import { PlusOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons'
import api from '../utils/api'
import { useAuth } from '../contexts/AuthContext'

function extractApiError(err, fallback) {
  const data = err?.response?.data
  if (typeof data === 'string') {
    const trimmed = data.trim()
    if (trimmed && !trimmed.startsWith('<')) return trimmed
  } else if (data && typeof data === 'object') {
    if (typeof data.detail === 'string' && data.detail) return data.detail
    if (typeof data.message === 'string' && data.message) return data.message
    const parts = []
    Object.values(data).forEach((val) => {
      if (Array.isArray(val)) {
        val.forEach((item) => {
          if (typeof item === 'string' && item) parts.push(item)
        })
      } else if (typeof val === 'string' && val) {
        parts.push(val)
      }
    })
    if (parts.length > 0) return parts.join(' ')
  }
  const status = err?.response?.status
  return status ? `${fallback} (HTTP ${status})` : fallback
}

function TagManagementModal({ open, onCancel, onTagsChanged }) {
  const { checkMaintenance } = useAuth()
  const [tags, setTags] = useState([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form] = Form.useForm()

  const fetchTags = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get('/crm/tags/')
      const data = Array.isArray(res.data) ? res.data : res.data?.results ?? []
      setTags(data)
    } catch (err) {
      message.error(extractApiError(err, 'Không thể tải danh sách thẻ (tags).'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) {
      fetchTags()
    } else {
      form.resetFields()
      setEditingId(null)
    }
  }, [open, fetchTags, form])

  const handleSave = async (values) => {
    if (checkMaintenance()) return
    // values.color from ColorPicker is an object or string
    const colorHex = typeof values.color === 'string'
      ? values.color
      : values.color?.toHexString?.() || '#1649c9'

    const payload = {
      name: (values.name || '').trim(),
      color: colorHex,
    }

    setSaving(true)
    try {
      if (editingId) {
        await api.patch(`/crm/tags/${editingId}/`, payload)
        message.success('Cập nhật tag thành công')
      } else {
        await api.post('/crm/tags/', payload)
        message.success('Thêm tag thành công')
      }
      form.resetFields()
      setEditingId(null)
      await fetchTags()
      onTagsChanged?.()
    } catch (err) {
      message.error(extractApiError(err, 'Có lỗi xảy ra khi lưu tag.'))
    } finally {
      setSaving(false)
    }
  }

  const handleEdit = (record) => {
    if (checkMaintenance()) return
    setEditingId(record.id)
    form.setFieldsValue({
      name: record.name,
      color: record.color,
    })
  }

  const handleCancelEdit = () => {
    setEditingId(null)
    form.resetFields()
  }

  const handleDelete = async (id) => {
    if (checkMaintenance()) return
    try {
      await api.delete(`/crm/tags/${id}/`)
      message.success('Đã xóa tag')
      await fetchTags()
      onTagsChanged?.()
    } catch (err) {
      message.error(extractApiError(err, 'Lỗi khi xóa tag.'))
    }
  }

  const columns = [
    {
      title: 'Tên Tag',
      dataIndex: 'name',
      render: (text, record) => <Tag color={record.color}>{text}</Tag>,
    },
    {
      title: 'Màu',
      dataIndex: 'color',
    },
    {
      title: 'Thao tác',
      align: 'right',
      render: (_, record) => (
        <Space>
          <Button size="small" icon={<EditOutlined />} onClick={() => handleEdit(record)} />
          <Popconfirm title="Xóa tag này?" onConfirm={() => handleDelete(record.id)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      )
    }
  ]

  return (
    <Modal
      title="Quản lý Tags Khách hàng"
      open={open}
      onCancel={onCancel}
      footer={null}
      width={600}
    >
      <Form
        form={form}
        layout="inline"
        onFinish={handleSave}
        style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 8, rowGap: 8 }}
      >
        <Form.Item
          name="name"
          rules={[{ required: true, whitespace: true, message: 'Nhập tên tag' }]}
          style={{ flex: '1 1 200px', marginBottom: 0, marginInlineEnd: 0 }}
        >
          <Input placeholder="Tên tag mới..." maxLength={100} />
        </Form.Item>
        <Form.Item name="color" initialValue="#1649c9" style={{ marginBottom: 0, marginInlineEnd: 0 }}>
          <ColorPicker showText />
        </Form.Item>
        <Form.Item style={{ marginBottom: 0, marginInlineEnd: 0 }}>
          <Space size={8}>
            <Button type="primary" htmlType="submit" loading={saving} icon={<PlusOutlined />}>
              {editingId ? 'Cập nhật' : 'Thêm'}
            </Button>
            {editingId && (
              <Button onClick={handleCancelEdit}>Hủy</Button>
            )}
          </Space>
        </Form.Item>
      </Form>

      <Table
        scroll={{ x: 'max-content' }}
        dataSource={tags}
        columns={columns}
        rowKey="id"
        pagination={{ pageSize: 25 }}
        loading={loading}
        size="small"
      />
    </Modal>
  )
}

export default TagManagementModal
