import { CheckCircleOutlined, CloseCircleOutlined, ClockCircleOutlined, EyeOutlined, CheckOutlined, CloseOutlined, DeleteOutlined, AuditOutlined, EditOutlined, BarChartOutlined, WarningOutlined } from '@ant-design/icons'
import { Alert, Badge, Button, Card, Col, Divider, Form, Input, Modal, Radio, Row, Select, Space, Table, Tag, Tooltip, Typography, message, Tabs, Steps, List, Collapse } from 'antd'
import dayjs from 'dayjs'
import React, { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import api from '../utils/api'
import { useResponsive } from '../hooks/useResponsive'

const { Title, Text, Paragraph } = Typography
const { TextArea } = Input

const statusConfig = {
  pending: { label: 'Chờ duyệt', color: 'warning', icon: <ClockCircleOutlined /> },
  approved: { label: 'Đã duyệt', color: 'success', icon: <CheckCircleOutlined /> },
  rejected: { label: 'Từ chối', color: 'error', icon: <CloseCircleOutlined /> },
  canceled: { label: 'Đã hủy', color: 'default', icon: <CloseCircleOutlined /> },
}

export default function ApprovalList() {
  const { user, hasPermission } = useAuth()
  const canDelete = user?.is_superuser || hasPermission('approvals.delete')
  const canReleaseFulfillment = hasPermission('orders.release_fulfillment')

  const [activeTab, setActiveTab] = useState('to_approve')
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(false)
  const [selectedReq, setSelectedReq] = useState(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [totalCount, setTotalCount] = useState(0)
  
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const [modalVisible, setModalVisible] = useState(false)
  const [actionType, setActionType] = useState('') // 'approve' | 'reject'
  const [comment, setComment] = useState('')
  const [processing, setProcessing] = useState(false)
  const [selectedStepId, setSelectedStepId] = useState(null)

  const [deleteModalVisible, setDeleteModalVisible] = useState(false)
  const [targetDeleteMode, setTargetDeleteMode] = useState('single') // 'single' | 'all'
  const [selectedDeleteReq, setSelectedDeleteReq] = useState(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)

  // Factory selection & fulfillment release for order approvals
  const [factories, setFactories] = useState([])
  const [selectedFactoryId, setSelectedFactoryId] = useState(null)
  const [needsFactory, setNeedsFactory] = useState(false)
  const [isOrderApproval, setIsOrderApproval] = useState(false)
  const [releaseFulfillment, setReleaseFulfillment] = useState(true)
  const [missingDimItems, setMissingDimItems] = useState([])

  const fetchRequests = useCallback(async (page = currentPage, size = pageSize) => {
    setLoading(true)
    try {
      const { data } = await api.get('/approvals/requests/', {
        params: {
          mode: activeTab,
          search,
          status: statusFilter,
          page,
          page_size: size,
        },
      })
      const list = Array.isArray(data) ? data : (data?.results || [])
      setRequests(list)
      setTotalCount(data?.count ?? list.length)
      setCurrentPage(page)
    } catch (err) {
      message.error('Lỗi tải danh sách phê duyệt')
    } finally {
      setLoading(false)
    }
  }, [activeTab, search, statusFilter, currentPage, pageSize])

  useEffect(() => {
    fetchRequests(1, pageSize)
  }, [activeTab, search, statusFilter, pageSize])

  const openActionModal = async (req, step, type) => {
    setSelectedReq(req)
    setSelectedStepId(step.id)
    setActionType(type)
    setComment('')
    setSelectedFactoryId(null)
    setNeedsFactory(false)
    setIsOrderApproval(false)
    setReleaseFulfillment(true)
    setMissingDimItems([])

    // Kiểm tra nếu là duyệt đơn hàng chưa có nhà máy hoặc thiếu kích thước
    if (type === 'approve' && (req.content_type === 'order' || req.title?.toLowerCase().includes('đơn hàng')) && !req.title?.startsWith('Duyệt xuất kho nợ')) {
      try {
        const orderRes = await api.get(`/orders/orders/${req.object_id}/`)
        const order = orderRes.data
        setIsOrderApproval(true)
        const missing = order.missing_dimensions_items || []
        setMissingDimItems(missing)
        if (!canReleaseFulfillment || missing.length > 0) {
          setReleaseFulfillment(false)
        }
        if (!order.factory) {
          setNeedsFactory(true)
          if (factories.length === 0) {
            const facRes = await api.get('/production/factories/')
            setFactories(Array.isArray(facRes.data) ? facRes.data : (facRes.data?.results || []))
          }
        }
      } catch (e) {
        // ignore - không block flow duyệt
      }
    }

    setModalVisible(true)
  }

  const handleAction = async () => {
    const requireFactoryNow = needsFactory && actionType === 'approve' && (!isOrderApproval || releaseFulfillment)
    if (requireFactoryNow && !selectedFactoryId) {
      message.error('Vui lòng chọn nhà máy sản xuất cho đơn hàng này.')
      return
    }
    setProcessing(true)
    try {
      const endpoint = actionType === 'approve' ? 'approve-step' : 'reject-step'
      await api.post(`/approvals/requests/${selectedReq.id}/${endpoint}/`, {
        step_id: selectedStepId,
        comment,
        ...(isOrderApproval && actionType === 'approve' ? { release_fulfillment: releaseFulfillment } : {}),
        ...(requireFactoryNow && selectedFactoryId ? { factory_id: selectedFactoryId } : {})
      })
      message.success(`Đã ${actionType === 'approve' ? 'duyệt' : 'từ chối'} thành công.`)
      setModalVisible(false)
      fetchRequests()
      window.dispatchEvent(new Event('refresh-notifications'))
    } catch (err) {
      message.error(err.response?.data?.detail || 'Lỗi xử lý phê duyệt')
    } finally {
      setProcessing(false)
    }
  }

  const openDeleteModal = (mode, req = null) => {
    setTargetDeleteMode(mode)
    setSelectedDeleteReq(req)
    setDeleteConfirmText('')
    setDeleteModalVisible(true)
  }

  const handleConfirmDelete = async () => {
    setDeleting(true)
    try {
      if (targetDeleteMode === 'single') {
        await api.delete(`/approvals/requests/${selectedDeleteReq.id}/`)
        message.success('Đã xóa yêu cầu phê duyệt thành công.')
      } else {
        const res = await api.post(`/approvals/requests/bulk-delete/`, { delete_all: true })
        message.success(res.data?.detail || 'Đã xóa toàn bộ yêu cầu phê duyệt thành công.')
      }
      setDeleteModalVisible(false)
      fetchRequests()
      window.dispatchEvent(new Event('refresh-notifications'))
    } catch (err) {
      message.error(err.response?.data?.detail || 'Lỗi khi xóa yêu cầu phê duyệt')
    } finally {
      setDeleting(false)
    }
  }

  const columns = [
    {
      title: 'Tiêu đề',
      dataIndex: 'title',
      key: 'title',
      render: (text, record) => (
        <div>
          <Text strong style={{ color: '#1649c9', fontSize: 15 }}>{text}</Text>
          <div style={{ color: '#64748b', fontSize: 13, marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span>Loại:</span> <Tag color="blue">{record.content_type}</Tag>
            <span>ID:</span> <Tag>{record.object_id}</Tag>
            {record.description && record.description.includes('Lý do sửa:') && (
              <Tag color="orange" icon={<EditOutlined />}>Đã chỉnh sửa</Tag>
            )}
          </div>
          {record.description && record.description.includes('Lý do sửa:') && (
            <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ fontSize: 12, color: '#b45309', background: '#fffbeb', padding: '2px 8px', borderRadius: 4, display: 'inline-block', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <EditOutlined style={{ marginRight: 4 }} />
                {record.description.split('\n').find(l => l.startsWith('Lý do sửa:'))}
              </div>
              {record.description.includes('Biến động:') && (
                <div style={{ fontSize: 11, color: '#0369a1', background: '#f0f9ff', padding: '2px 8px', borderRadius: 4, display: 'inline-block', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <BarChartOutlined style={{ marginRight: 4 }} />
                  {record.description.split('\n').find(l => l.startsWith('Biến động:'))}
                </div>
              )}
            </div>
          )}
        </div>
      )
    },
    {
      title: 'Người gửi',
      dataIndex: 'requester_name',
      key: 'requester',
      render: (val) => <Text strong>{val}</Text>
    },
    {
      title: 'Ngày tạo',
      dataIndex: 'created_at',
      key: 'created_at',
      render: (val) => dayjs(val).format('DD/MM/YYYY HH:mm')
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (st) => {
        const cfg = statusConfig[st] || { label: st, color: 'default' }
        return <Tag color={cfg.color} icon={cfg.icon} style={{ fontSize: 13, padding: '4px 8px' }}>{cfg.label}</Tag>
      }
    },
    {
      title: 'Hành động',
      key: 'action',
      align: 'right',
      render: (_, record) => {
        // Tìm bước duyệt mà user này có thể thao tác
        const pendingStep = (record.steps || []).find(s => s.status === 'pending')
        let canAct = false
        if (activeTab === 'to_approve' && pendingStep && record.status === 'pending') {
          if (pendingStep.approver_user === user.id) canAct = true
          if (!pendingStep.approver_user && pendingStep.approver_role === user.role) canAct = true
          if (!pendingStep.approver_user && !pendingStep.approver_role) {
            if (hasPermission('orders.approve') && record.title?.toLowerCase().includes('đơn hàng')) canAct = true
            if (hasPermission('sales.approve') && record.title?.toLowerCase().includes('báo giá')) canAct = true
            if (hasPermission('approvals.approve') && !record.title?.toLowerCase().includes('đơn hàng') && !record.title?.toLowerCase().includes('báo giá')) canAct = true
          }
          if (user.is_superuser) canAct = true
        }

        return (
          <Space>
            {canAct && (
              <>
                <Button type="primary" icon={<CheckOutlined />} style={{ background: '#16a34a' }} onClick={() => openActionModal(record, pendingStep, 'approve')}>
                  Duyệt
                </Button>
                <Button danger icon={<CloseOutlined />} onClick={() => openActionModal(record, pendingStep, 'reject')}>
                  Từ chối
                </Button>
              </>
            )}
            <Button type="text" icon={<EyeOutlined style={{ color: '#2563eb' }} />} onClick={() => setSelectedReq(record)} />
            {canDelete && (
              <Tooltip title={record.status === 'pending' ? 'Không thể xóa yêu cầu đang ở trạng thái chờ duyệt' : 'Xóa yêu cầu'}>
                <Button 
                  type="text" 
                  danger 
                  icon={<DeleteOutlined />} 
                  disabled={record.status === 'pending'}
                  onClick={() => openDeleteModal('single', record)} 
                />
              </Tooltip>
            )}
          </Space>
        )
      }
    }
  ]

  const { isMobile, padding } = useResponsive()

  const paginationConfig = {
    current: currentPage,
    pageSize: pageSize,
    total: totalCount,
    showSizeChanger: !isMobile,
    pageSizeOptions: ['25', '50', '100'],
    showTotal: (total, range) => `${range[0]}-${range[1]} / ${total} yêu cầu`,
    size: isMobile ? 'small' : 'default',
    style: isMobile ? undefined : { padding: '12px 84px 12px 16px', margin: 0 },
    onChange: (page, nextSize) => {
      if (nextSize && nextSize !== pageSize) {
        setPageSize(nextSize)
        return
      }
      fetchRequests(page, pageSize)
    },
  }

  const renderMobileList = () => (
    <List
      dataSource={requests}
      loading={loading}
      pagination={paginationConfig}
      renderItem={(record) => {
        const cfg = statusConfig[record.status] || { label: record.status, color: 'default' }
        const pendingStep = (record.steps || []).find(s => s.status === 'pending')
        let canAct = false
        if (activeTab === 'to_approve' && pendingStep && record.status === 'pending') {
          if (pendingStep.approver_user === user.id) canAct = true
          if (!pendingStep.approver_user && pendingStep.approver_role === user.role) canAct = true
          if (!pendingStep.approver_user && !pendingStep.approver_role) {
            if (hasPermission('orders.approve') && record.title?.toLowerCase().includes('đơn hàng')) canAct = true
            if (hasPermission('sales.approve') && record.title?.toLowerCase().includes('báo giá')) canAct = true
            if (hasPermission('approvals.approve') && !record.title?.toLowerCase().includes('đơn hàng') && !record.title?.toLowerCase().includes('báo giá')) canAct = true
          }
          if (user.is_superuser) canAct = true
        }

        return (
          <List.Item
            style={{ background: '#fff', borderRadius: 8, padding: 12, marginBottom: 8, border: '1px solid #f0f0f0' }}
          >
            <List.Item.Meta
              title={
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%' }}>
                  <div style={{ flex: 1, paddingRight: 8 }}>
                    <Text strong style={{ fontSize: 14, color: '#1649c9' }}>{record.title}</Text>
                    <div style={{ marginTop: 4 }}>
                      <Tag color="blue">{record.content_type}</Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>ID: {record.object_id}</Text>
                    </div>
                  </div>
                  <Tag color={cfg.color} icon={cfg.icon} style={{ fontSize: 12 }}>{cfg.label}</Tag>
                </div>
              }
              description={
                <div style={{ marginTop: 8 }}>
                  <Space direction="vertical" size={2}>
                    <Text type="secondary">Gửi bởi: <Text strong>{record.requester_name}</Text></Text>
                    <Text type="secondary">Ngày tạo: {dayjs(record.created_at).format('DD/MM/YYYY HH:mm')}</Text>
                  </Space>
                  <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <Button type="default" size="small" icon={<EyeOutlined style={{ color: '#2563eb' }} />} onClick={() => setSelectedReq(record)}>Chi tiết</Button>
                    {canAct && (
                      <>
                        <Button type="primary" size="small" icon={<CheckOutlined />} style={{ background: '#16a34a' }} onClick={() => openActionModal(record, pendingStep, 'approve')}>
                          Duyệt
                        </Button>
                        <Button danger size="small" icon={<CloseOutlined />} onClick={() => openActionModal(record, pendingStep, 'reject')}>
                          Từ chối
                        </Button>
                      </>
                    )}
                    {canDelete && (
                      <Button danger size="small" icon={<DeleteOutlined />} disabled={record.status === 'pending'} onClick={() => openDeleteModal('single', record)}>Xóa</Button>
                    )}
                  </div>
                </div>
              }
            />
          </List.Item>
        )
      }}
    />
  )


  return (
    <section style={{ width: '100%', minWidth: 0 }}>
      <Row justify="space-between" align="middle" style={{ marginBottom: isMobile ? 14 : 24 }} gutter={[12, 12]}>
        <Col xs={24} md={12}>
          <Title level={isMobile ? 4 : 3} style={{ margin: 0 }}>
            <AuditOutlined style={{ color: '#0284c7', marginRight: 10 }} />
            Luồng Phê Duyệt
          </Title>
          <Text type="secondary">Quản lý và xét duyệt các yêu cầu tập trung</Text>
        </Col>
        <Col xs={24} md={12} style={{ textAlign: isMobile ? 'left' : 'right' }}>
          <Space wrap>
            <Input.Search
              placeholder="Tìm theo tiêu đề..."
              allowClear
              onSearch={(val) => setSearch(val)}
              style={{ width: isMobile ? '100%' : 220 }}
            />
            <Select
              placeholder="Lọc trạng thái"
              allowClear
              value={statusFilter || undefined}
              onChange={(val) => setStatusFilter(val || '')}
              style={{ width: isMobile ? '100%' : 150 }}
            >
              <Select.Option value="pending">Chờ duyệt</Select.Option>
              <Select.Option value="approved">Đã duyệt</Select.Option>
              <Select.Option value="rejected">Từ chối</Select.Option>
              <Select.Option value="canceled">Đã hủy</Select.Option>
            </Select>
            {canDelete && (
              <Button 
                danger 
                icon={<DeleteOutlined />} 
                onClick={() => openDeleteModal('all')}
              >
                Xóa toàn bộ
              </Button>
            )}
          </Space>
        </Col>
      </Row>

      <Card 
        bodyStyle={{ padding: 0 }} 
        style={{ borderRadius: 12, boxShadow: '0 4px 16px rgba(0,0,0,0.05)' }}
      >
        {isMobile ? (
          <Collapse
            accordion
            activeKey={activeTab}
            onChange={(key) => setActiveTab(key || 'to_approve')}
            items={[
              {
                label: <Text strong>Cần tôi duyệt</Text>,
                key: 'to_approve',
                children: renderMobileList()
              },
              {
                label: <Text strong>Yêu cầu của tôi</Text>,
                key: 'my_requests',
                children: renderMobileList()
              },
              {
                label: <Text strong>Tất cả</Text>,
                key: 'all',
                children: renderMobileList()
              },
            ]}
          />
        ) : (
          <>
            <Tabs 
              activeKey={activeTab} 
              onChange={setActiveTab}
              style={{ padding: '0 24px' }}
              tabBarStyle={{ marginBottom: 0 }}
              items={[
                { label: 'Cần tôi duyệt', key: 'to_approve' },
                { label: 'Yêu cầu của tôi', key: 'my_requests' },
                { label: 'Tất cả', key: 'all' },
              ]}
            />
            <Table scroll={{ x: 'max-content' }} 
              columns={columns} 
              dataSource={requests} 
              rowKey="id" 
              loading={loading}
              pagination={paginationConfig}
            />
          </>
        )}
      </Card>

      {/* Modal Detail & Action */}
      <Modal
        title={`Chi tiết phê duyệt: ${selectedReq?.title}`}
        open={!!selectedReq && !modalVisible}
        onCancel={() => setSelectedReq(null)}
        footer={null}
        width={700}
      >
        {selectedReq && (
          <div style={{ marginTop: 16 }}>
            <div style={{ background: '#f8fafc', padding: 16, borderRadius: 8, marginBottom: 24, border: '1px solid #e2e8f0' }}>
              <Paragraph style={{ margin: 0, fontSize: 13 }}>
                <strong>Thông tin chi tiết:</strong>
                <div style={{ marginTop: 8 }}>
                  {selectedReq.description ? selectedReq.description.split('\n').map((line, idx) => {
                    if (line.startsWith('Lý do sửa:')) {
                      return (
                        <div key={idx} style={{ marginTop: 8, padding: '10px 14px', background: '#fffbeb', borderLeft: '4px solid #f59e0b', borderRadius: 6, color: '#92400e', fontWeight: 600 }}>
                          <EditOutlined style={{ marginRight: 6 }} /> {line}
                        </div>
                      )
                    }
                    if (line.startsWith('Biến động:')) {
                      return (
                        <div key={idx} style={{ marginTop: 8, padding: '10px 14px', background: '#eff6ff', borderLeft: '4px solid #3b82f6', borderRadius: 6, color: '#1e40af', fontWeight: 600 }}>
                          <BarChartOutlined style={{ marginRight: 6 }} /> {line}
                        </div>
                      )
                    }
                    return <div key={idx} style={{ color: '#334155' }}>{line}</div>
                  }) : 'Không có mô tả'}
                </div>
              </Paragraph>
              <div style={{ marginTop: 12, color: '#64748b', fontSize: 12, borderTop: '1px solid #e2e8f0', paddingTop: 8 }}>
                Gửi bởi: <strong>{selectedReq.requester_name}</strong> lúc {dayjs(selectedReq.created_at).format('DD/MM/YYYY HH:mm')}
              </div>
            </div>

            <Title level={5} style={{ marginBottom: 16 }}>Tiến trình phê duyệt</Title>
            <Steps
              direction="vertical"
              current={(selectedReq.steps || []).findIndex(s => s.status === 'pending')}
              status={selectedReq.status === 'rejected' ? 'error' : 'process'}
              items={(selectedReq.steps || []).map(step => ({
                title: `Cấp ${step.step_order}: ${step.approver_user_name || step.approver_role_name || 'Admin'}`,
                description: (
                  <div>
                    <div style={{ marginBottom: 4 }}>
                      <Tag color={statusConfig[step.status]?.color}>{statusConfig[step.status]?.label || step.status}</Tag>
                      {step.acted_by_name && <span style={{ marginLeft: 8, fontSize: 12, color: '#64748b' }}>Bởi {step.acted_by_name} ({dayjs(step.acted_at).format('DD/MM/YYYY HH:mm')})</span>}
                    </div>
                    {step.comment && <div style={{ fontStyle: 'italic', color: '#475569', background: '#f1f5f9', padding: '4px 8px', borderRadius: 4, display: 'inline-block' }}>"{step.comment}"</div>}
                  </div>
                )
              }))}
            />
          </div>
        )}
      </Modal>

      <Modal
        title={actionType === 'approve' ? 'Xác nhận duyệt' : 'Xác nhận từ chối'}
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        onOk={handleAction}
        confirmLoading={processing}
        okText={actionType === 'approve' ? (isOrderApproval && !releaseFulfillment ? 'Duyệt xác nhận & Tính doanh số' : 'Duyệt') : 'Từ chối'}
        okButtonProps={{
          danger: actionType === 'reject',
          style: actionType === 'approve'
            ? {
                background: isOrderApproval && !releaseFulfillment ? '#d97706' : '#16a34a',
                borderColor: isOrderApproval && !releaseFulfillment ? '#d97706' : '#16a34a',
              }
            : {},
        }}
        width={isOrderApproval && actionType === 'approve' ? 560 : 480}
      >
        {isOrderApproval && actionType === 'approve' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
            {missingDimItems.length > 0 && (
              <Alert
                type="warning"
                showIcon
                icon={<WarningOutlined />}
                message="Phát hiện sản phẩm chưa đủ kích thước Cao / Rộng"
                description={
                  <div>
                    <ul style={{ margin: '4px 0 4px', paddingLeft: 18 }}>
                      {missingDimItems.map((it, idx) => <li key={it.id || idx}><b>{it.label}</b></li>)}
                    </ul>
                    <span>Mặc định chọn giữ đơn ở chế độ Chỉ xác nhận & Tính doanh số (chưa phát lệnh SX/Kho).</span>
                  </div>
                }
                style={{ borderRadius: 8 }}
              />
            )}
            <Radio.Group
              value={releaseFulfillment}
              onChange={e => setReleaseFulfillment(e.target.value)}
              style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}
            >
              <div
                onClick={() => { if (canReleaseFulfillment) setReleaseFulfillment(true) }}
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  cursor: canReleaseFulfillment ? 'pointer' : 'not-allowed',
                  opacity: canReleaseFulfillment ? 1 : 0.6,
                  border: `1.5px solid ${releaseFulfillment ? '#16a34a' : '#e2e8f0'}`,
                  background: releaseFulfillment ? '#f0fdf4' : '#f8fafc',
                }}
              >
                <Radio value={true} disabled={!canReleaseFulfillment}><Text strong>Duyệt đơn & Phát lệnh SX / Xuất kho luôn</Text></Radio>
                {!canReleaseFulfillment && (
                  <div style={{ marginLeft: 24, fontSize: 12, color: '#64748b' }}>
                    Cần có quyền "Phát lệnh Sản xuất & Xuất kho đơn hàng" để phát lệnh ngay.
                  </div>
                )}
              </div>
              <div
                onClick={() => setReleaseFulfillment(false)}
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  border: `1.5px solid ${!releaseFulfillment ? '#d97706' : '#e2e8f0'}`,
                  background: !releaseFulfillment ? '#fffbeb' : '#fff',
                }}
              >
                <Radio value={false}><Text strong>Chỉ duyệt xác nhận & Tính doanh số (Chưa SX / Xuất kho)</Text></Radio>
              </div>
            </Radio.Group>
          </div>
        )}
        {needsFactory && actionType === 'approve' && (!isOrderApproval || releaseFulfillment) && (
          <div style={{ marginBottom: 16, padding: '12px 16px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8 }}>
            <Text strong style={{ color: '#b45309', display: 'block', marginBottom: 8 }}>
              <WarningOutlined style={{ marginRight: 6 }} />
              Đơn hàng này chưa được chọn nhà máy sản xuất
            </Text>
            <Text type="secondary" style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>
              Vui lòng chọn nhà máy để hệ thống tự động tạo lệnh sản xuất sau khi duyệt.
            </Text>
            <Select
              style={{ width: '100%' }}
              placeholder="--- Chọn nhà máy sản xuất ---"
              value={selectedFactoryId}
              onChange={setSelectedFactoryId}
              options={factories.map(f => ({ label: f.name, value: f.id }))}
            />
          </div>
        )}
        <div style={{ marginTop: needsFactory ? 0 : 16 }}>
          <Text strong>Nhập ghi chú (không bắt buộc):</Text>
          <TextArea 
            rows={4} 
            value={comment} 
            onChange={e => setComment(e.target.value)} 
            placeholder="Lý do từ chối hoặc ghi chú duyệt..." 
            style={{ marginTop: 8 }}
          />
        </div>
      </Modal>

      {/* Modal Confirm Delete with Keyword */}
      <Modal
        title={targetDeleteMode === 'single' ? 'Xác nhận xóa yêu cầu phê duyệt' : 'Xác nhận xóa toàn bộ phê duyệt'}
        open={deleteModalVisible}
        onCancel={() => setDeleteModalVisible(false)}
        onOk={handleConfirmDelete}
        confirmLoading={deleting}
        okText="Xác nhận xóa"
        cancelText="Hủy"
        okButtonProps={{ 
          danger: true, 
          disabled: !['XÓA', 'XOÁ', 'XOA', 'DELETE'].includes(deleteConfirmText.trim().toUpperCase()) 
        }}
      >
        <div style={{ marginTop: 16 }}>
          <Alert
            type="warning"
            showIcon
            message="Cảnh báo an toàn dữ liệu"
            description={
              targetDeleteMode === 'single'
                ? `Bạn có chắc chắn muốn xóa vĩnh viễn yêu cầu phê duyệt "${selectedDeleteReq?.title}" không? Hành động này không thể khôi phục.`
                : `Bạn có chắc chắn muốn xóa TOÀN BỘ lịch sử yêu cầu phê duyệt của công ty không? (Lưu ý: Các yêu cầu đang ở trạng thái "Chờ duyệt" sẽ được hệ thống tự động giữ lại theo quy định an toàn). Hành động này không thể khôi phục!`
            }
            style={{ marginBottom: 16 }}
          />
          <Text strong>Vui lòng gõ chữ <Tag color="error">Xóa</Tag> (hoặc <Tag color="error">XÓA</Tag> / <Tag color="error">XOA</Tag>) vào ô bên dưới để xác nhận hành động:</Text>
          <Input 
            value={deleteConfirmText} 
            onChange={e => setDeleteConfirmText(e.target.value)} 
            placeholder="Nhập chữ Xóa..." 
            style={{ marginTop: 8 }}
            onPressEnter={() => {
              if (['XÓA', 'XOÁ', 'XOA', 'DELETE'].includes(deleteConfirmText.trim().toUpperCase())) {
                handleConfirmDelete()
              }
            }}
          />
        </div>
      </Modal>

    </section>
  )
}
