import React, { useState, useEffect, useCallback } from 'react'
import {
  Table,
  Card,
  Typography,
  Space,
  Button,
  Tag,
  Row,
  Col,
  Input,
  Select,
  Modal,
  Form,
  DatePicker,
  Drawer,
  List,
  message,
  Checkbox,
  Popover,
  Tooltip,
  AutoComplete,
} from 'antd'
import { CarOutlined, SearchOutlined, EditOutlined, EyeOutlined, PlusOutlined, DeleteOutlined, UserAddOutlined, FileTextOutlined, PrinterOutlined, CheckCircleOutlined, CloseCircleOutlined, SyncOutlined, TableOutlined, ExportOutlined, FilePdfOutlined, EnvironmentOutlined, SettingOutlined, WarningOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { useResponsive } from '../hooks/useResponsive'
import { DndContext, closestCenter } from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import SortableColumnOption from '../components/SortableColumnOption';

import api from '../utils/api'
import { useAuth } from '../contexts/AuthContext'
import { useLocation } from 'react-router-dom'
import useDebounce from '../hooks/useDebounce'
import QuotationPrintView from '../components/QuotationPrintView'
import TransactionPrintView from '../components/TransactionPrintView'

const { Title, Text } = Typography
const { Option } = Select

const statusConfig = {
  pending: { label: 'Chờ giao hàng', color: 'orange' },
  in_transit: { label: 'Đang giao', color: 'blue' },
  delivered: { label: 'Giao thành công', color: 'green' },
  failed: { label: 'Giao thất bại', color: 'red' },
}

export default function DeliveryList() {
  const { checkMaintenance, hasPermission, companySettings, isCompanyAdmin, refreshSettings, user } = useAuth()
  const [deliveries, setDeliveries] = useState([])
  const [loading, setLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [totalCount, setTotalCount] = useState(0)
  const location = useLocation()
  const initSearch = new URLSearchParams(location.search).get('search') || ''
  const [searchInput, searchQuery, handleSearchChange] = useDebounce(initSearch, 400)
  const [statusFilter, setStatusFilter] = useState(null)

  useEffect(() => {
    const s = new URLSearchParams(location.search).get('search')
    if (s !== null && s !== undefined && s !== searchInput) {
      handleSearchChange({ target: { value: s } })
    }
  }, [location.search])

  const allColumnsOptions = [
    { label: 'Mã GH', value: 'delivery_code' },
    { label: 'Đơn hàng', value: 'order_number' },
    { label: 'Khách hàng', value: 'customer' },
    { label: 'Phụ trách (Sale)', value: 'sales' },
    { label: 'Địa chỉ giao hàng', value: 'shipping_address' },
    { label: 'Nhà máy', value: 'factory' },
    { label: 'Công nợ', value: 'debt' },
    { label: 'Thanh toán tiếp theo', value: 'next_payment' },
    { label: 'Trạng thái', value: 'status' },
    { label: 'Người giao', value: 'shipper' },
    { label: 'Thời gian', value: 'dates' },
    { label: 'Hành động', value: 'actions' },
  ];

  const DEFAULT_COLUMNS = [
    'delivery_code', 'order_number', 'customer', 'sales', 'shipping_address', 
    'factory', 'debt', 'next_payment', 'status', 'shipper', 'dates', 'actions'
  ];

  const [columnOrder, setColumnOrder] = useState(() => {
    const saved = localStorage.getItem('deliveryListColumnOrder_v4');
    if (saved) return JSON.parse(saved);
    return DEFAULT_COLUMNS;
  });

  const [visibleColumns, setVisibleColumns] = useState(() => {
    const saved = localStorage.getItem('deliveryListVisibleColumns_v6')
    return saved ? JSON.parse(saved) : DEFAULT_COLUMNS
  })

  useEffect(() => {
    localStorage.setItem('deliveryListVisibleColumns_v6', JSON.stringify(visibleColumns))
  }, [visibleColumns])

  const [globalColumnModalVisible, setGlobalColumnModalVisible] = useState(false);
  const [globalColumnOrder, setGlobalColumnOrder] = useState(DEFAULT_COLUMNS);
  const [globalVisibleColumns, setGlobalVisibleColumns] = useState(DEFAULT_COLUMNS);
  const [savingGlobalColumns, setSavingGlobalColumns] = useState(false);

  useEffect(() => {
    if (globalColumnModalVisible && companySettings) {
      const allowed = companySettings.delivery_table_columns;
      if (allowed && allowed.length > 0) {
        setGlobalVisibleColumns(allowed);
        const missing = DEFAULT_COLUMNS.filter(c => !allowed.includes(c));
        setGlobalColumnOrder([...allowed, ...missing]);
      } else {
        setGlobalVisibleColumns(DEFAULT_COLUMNS);
        setGlobalColumnOrder(DEFAULT_COLUMNS);
      }
    }
  }, [globalColumnModalVisible, companySettings]);

  const handleSaveGlobalColumns = async () => {
    if (typeof checkMaintenance === 'function' && checkMaintenance()) return;
    try {
      setSavingGlobalColumns(true);
      const columnsToSave = globalColumnOrder.filter(k => globalVisibleColumns.includes(k));
      await api.patch('users/company-settings/', { delivery_table_columns: columnsToSave });
      message.success('Đã lưu cấu hình cột cho toàn công ty');
      setGlobalColumnModalVisible(false);
      refreshSettings();
    } catch (err) {
      message.error('Lỗi khi lưu cấu hình cột.');
    } finally {
      setSavingGlobalColumns(false);
    }
  };

  const handleGlobalColumnToggle = (id, checked) => {
    if (checked) {
      setGlobalVisibleColumns(prev => [...prev, id]);
    } else {
      setGlobalVisibleColumns(prev => prev.filter(c => c !== id));
    }
  };

  const handleGlobalColumnDragEnd = (event) => {
    const { active, over } = event;
    if (active.id !== over?.id) {
      setGlobalColumnOrder((items) => {
        const oldIndex = items.indexOf(active.id);
        const newIndex = items.indexOf(over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const allowedColsSetting = companySettings?.delivery_table_columns;
  const globalAllowedColumns = (allowedColsSetting && allowedColsSetting.length > 0)
    ? allowedColsSetting
    : DEFAULT_COLUMNS;

  const availableOptionsOrder = columnOrder.filter(k => globalAllowedColumns.includes(k));
  const missingOptions = globalAllowedColumns.filter(k => !columnOrder.includes(k));
  const effectiveAvailableOptionsOrder = [...availableOptionsOrder, ...missingOptions];

  const effectiveVisibleColumns = visibleColumns.filter(c => globalAllowedColumns.includes(c));


  const handleColumnToggle = (id, checked) => {
    if (checked) {
      setVisibleColumns(prev => [...prev, id]);
    } else {
      setVisibleColumns(prev => prev.filter(c => c !== id));
    }
  };

  const handleColumnDragEnd = (event) => {
    const { active, over } = event;
    if (active.id !== over?.id) {
      setColumnOrder((items) => {
        const oldIndex = items.indexOf(active.id);
        const newIndex = items.indexOf(over.id);
        const newOrder = arrayMove(items, oldIndex, newIndex);
        localStorage.setItem('deliveryListColumnOrder_v1', JSON.stringify(newOrder));
        return newOrder;
      });
    }
  };

  const [modalVisible, setModalVisible] = useState(false)
  const [editingDelivery, setEditingDelivery] = useState(null)
  const [showMapLink, setShowMapLink] = useState(false)
  const [form] = Form.useForm()
  const [submitting, setSubmitting] = useState(false)
  const [availableOrders, setAvailableOrders] = useState([])

  const canEdit = hasPermission('delivery.edit')
  const canCreate = hasPermission('delivery.edit') // Reuse edit permission for simplicity or use delivery.create if exists
  const canDelete = hasPermission('delivery.delete')
  
  const [shippers, setShippers] = useState([])
  const [assignModalVisible, setAssignModalVisible] = useState(false)
  const [assigningDelivery, setAssigningDelivery] = useState(null)
  const [selectedShipperId, setSelectedShipperId] = useState(null)
  
  const [drawerVisible, setDrawerVisible] = useState(false)
  const [viewingOrder, setViewingOrder] = useState(null)
  const [activeTemplates, setActiveTemplates] = useState([])
  const [isPrinting, setIsPrinting] = useState(false)
  
  const [viewExportVisible, setViewExportVisible] = useState(false)
  const [viewExportData, setViewExportData] = useState(null)

  const fetchShippers = async (factoryId) => {
    try {
      const params = { role: 'shipper', limit: 100 }
      if (factoryId) params.factory_id = factoryId
      const res = await api.get('/users/users/', { params })
      setShippers(Array.isArray(res.data) ? res.data : res.data?.results ?? [])
    } catch (err) {
      console.error(err)
      setShippers([])
    }
  }

  const fetchDataForForm = async () => {
    try {
      const resOrders = await api.get('/orders/orders/', { params: { page_size: companySettings?.list_page_size || 1000, ready_for_delivery: 'true' } })
      setAvailableOrders(Array.isArray(resOrders.data) ? resOrders.data : resOrders.data?.results ?? [])

      const resTmpl = await api.get('/sales/quotation-templates/active/')
      setActiveTemplates(Array.isArray(resTmpl.data) ? resTmpl.data : resTmpl.data?.results ?? [])
    } catch {}
  }

  const getEffectiveTemplate = (order) => {
    if (order?.custom_data?.template_snapshot?.code) {
      return order.custom_data.template_snapshot
    }
    if (order?.quotation_detail?.custom_data?.template_snapshot?.code) {
      return order.quotation_detail.custom_data.template_snapshot
    }
    if (activeTemplates && activeTemplates.length > 0) {
      return activeTemplates.find(t => t.is_default) || activeTemplates[0]
    }
    return null
  }

  const fetchDeliveries = useCallback(async (page = 1) => {
    setLoading(true)
    try {
      const params = {
        page: page,
        page_size: pageSize
      }
      if (statusFilter) params.status = statusFilter
      if (searchQuery) params.search = searchQuery
      
      const res = await api.get('/delivery/deliveries/', { params })
      const data = res.data?.results ?? (Array.isArray(res.data) ? res.data : [])
      
      setTotalCount(res.data.count || data.length || 0)
      setDeliveries(data)
      setCurrentPage(page)
    } catch {
      message.error('Lỗi khi tải danh sách giao hàng.')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, searchQuery, pageSize])

  useEffect(() => {
    fetchDeliveries()
    fetchDataForForm()
  }, [fetchDeliveries])

  const openModal = (record = null) => {
    if (checkMaintenance()) return
    setEditingDelivery(record)
    fetchShippers(record ? record.factory_id : null)
    if (record) {
      form.setFieldsValue({
        order: record.order,
        status: record.status,
        shipper_name: record.shipper_name,
        shipper_phone: record.shipper_phone,
        shipper_user: record.shipper_user,
        shipping_address: record.shipping_address,
        delivery_map_link: record.delivery_map_link || '',
        expected_date: record.expected_date ? dayjs(record.expected_date) : null,
        actual_date: record.actual_date ? dayjs(record.actual_date) : null,
        notes: record.notes,
      })
      setShowMapLink(!!record.delivery_map_link)
    } else {
      form.resetFields()
      form.setFieldsValue({ status: 'pending', delivery_map_link: '' })
      setShowMapLink(false)
    }
    setModalVisible(true)
  }

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields()
      setSubmitting(true)
      const payload = {
        order: values.order,
        status: values.status,
        shipper_name: values.shipper_name,
        shipper_phone: values.shipper_phone,
        shipper_user: values.shipper_user,
        shipping_address: values.shipping_address,
        delivery_map_link: values.delivery_map_link || '',
        expected_date: values.expected_date ? values.expected_date.format('YYYY-MM-DD') : null,
        actual_date: values.actual_date ? values.actual_date.format('YYYY-MM-DD') : null,
        notes: values.notes,
      }
      if (editingDelivery) {
        await api.patch(`/delivery/deliveries/${editingDelivery.id}/`, payload)
        message.success('Cập nhật trạng thái giao hàng thành công!')
      } else {
        await api.post(`/delivery/deliveries/`, payload)
        message.success('Tạo Lệnh giao hàng thành công!')
      }
      setModalVisible(false)
      fetchDeliveries()
    } catch (error) {
      const data = error.response?.data
      let errorMsg = 'Có lỗi xảy ra khi lưu.'
      if (data) {
        if (Array.isArray(data.status)) errorMsg = data.status[0]
        else if (typeof data.status === 'string') errorMsg = data.status
        else if (data.detail) errorMsg = data.detail
        else if (Array.isArray(data.non_field_errors)) errorMsg = data.non_field_errors[0]
        else if (Array.isArray(data.order)) errorMsg = data.order[0]
        else if (Object.values(data).length > 0 && Array.isArray(Object.values(data)[0])) errorMsg = Object.values(data)[0][0]
        else if (typeof data === 'string') errorMsg = data
      }
      message.error(errorMsg)
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = (record) => {
    if (checkMaintenance()) return
    Modal.confirm({
      title: 'Xóa lệnh giao hàng',
      content: `Bạn có chắc chắn muốn xóa lệnh giao hàng ${record.delivery_code || `GH-${record.id}`} không?`,
      okText: 'Xóa',
      okType: 'danger',
      cancelText: 'Hủy',
      onOk: async () => {
        try {
          await api.delete(`/delivery/deliveries/${record.id}/`)
          message.success('Đã xóa lệnh giao hàng!')
          fetchDeliveries()
        } catch {
          message.error('Lỗi khi xóa lệnh giao hàng.')
        }
      }
    })
  }

  const handleUpdateStatus = async (record, newStatus) => {
    if (checkMaintenance()) return
    
    // Lưu lại trạng thái cũ để revert nếu lỗi
    const previousStatus = record.status
    
    // TRUE Optimistic UI: Cập nhật giao diện NGAY LẬP TỨC
    setDeliveries(prev => prev.map(item => String(item.id) === String(record.id) ? { ...item, status: newStatus } : item))

    try {
      const payload = { status: newStatus }
      if (newStatus === 'delivered' && !record.actual_date) {
        payload.actual_date = dayjs().format('YYYY-MM-DD')
      }
      
      const res = await api.patch(`/delivery/deliveries/${record.id}/`, payload)
      message.success('Cập nhật trạng thái thành công!')
      // Đồng bộ lại dữ liệu chuẩn từ server (vd: actual_date)
      setDeliveries(prev => prev.map(item => String(item.id) === String(record.id) ? { ...item, ...res.data } : item))
    } catch (error) {
      // Nếu lỗi thì hoàn tác giao diện về trạng thái cũ
      setDeliveries(prev => prev.map(item => String(item.id) === String(record.id) ? { ...item, status: previousStatus } : item))
      
      const data = error.response?.data
      let errorMsg = 'Có lỗi xảy ra khi cập nhật.'
      if (data) {
        if (Array.isArray(data.status)) errorMsg = data.status[0]
        else if (typeof data.status === 'string') errorMsg = data.status
        else if (data.detail) errorMsg = data.detail
        else if (Array.isArray(data.non_field_errors)) errorMsg = data.non_field_errors[0]
      }
      message.error(errorMsg)
    }
  }

  const handleRecreateWarranty = async (id) => {
    if (checkMaintenance()) return
    Modal.confirm({
      title: 'Tạo lại Phiếu bảo hành',
      content: 'Đơn hàng này chưa có Phiếu bảo hành. Bạn có muốn tự động tạo mới Phiếu bảo hành ngay bây giờ không?',
      okText: 'Tạo mới',
      cancelText: 'Hủy',
      onOk: async () => {
        try {
          await api.post(`/delivery/deliveries/${id}/recreate_warranty/`)
          message.success('Đã tạo phiếu bảo hành thành công!')
          fetchDeliveries()
        } catch (error) {
          message.error(error.response?.data?.detail || 'Lỗi khi tạo phiếu bảo hành.')
        }
      }
    })
  }

  const handleViewOrder = async (record) => {
    if (checkMaintenance()) return
    try {
      const res = await api.get(`/delivery/deliveries/${record.id}/order_details/`)
      setViewingOrder(res.data)
      setDrawerVisible(true)
    } catch {
      message.error('Không thể tải thông tin đơn hàng.')
    }
  }

  const handleViewExport = async (record) => {
    if (checkMaintenance()) return
    try {
      const res = await api.get(`/delivery/deliveries/${record.id}/export_details/`)
      setViewExportData(res.data)
      setViewExportVisible(true)
    } catch (err) {
      message.error(err.response?.data?.detail || 'Không thể lấy thông tin phiếu xuất kho')
    }
  }

  const handlePrintOrPDF = () => {
    setIsPrinting(true)
    setTimeout(() => {
      window.print()
      setIsPrinting(false)
    }, 500)
  }

  const handleAssignShipper = async () => {
    if (!selectedShipperId) {
      message.error("Vui lòng chọn nhân viên giao hàng.")
      return
    }
    setSubmitting(true)
    try {
      const res = await api.post(`/delivery/deliveries/${assigningDelivery.id}/assign_shipper/`, {
        shipper_user_id: selectedShipperId
      })
      message.success('Gán nhân viên giao hàng thành công!')
      setAssignModalVisible(false)
      setDeliveries(prev => prev.map(item => String(item.id) === String(assigningDelivery.id) ? { ...item, ...res.data } : item))
    } catch (error) {
      const data = error.response?.data
      let errorMsg = 'Lỗi khi gán nhân viên giao hàng.'
      if (data?.detail) errorMsg = data.detail
      else if (data && Object.values(data).length > 0 && Array.isArray(Object.values(data)[0])) errorMsg = Object.values(data)[0][0]
      message.error(errorMsg)
    } finally {
      setSubmitting(false)
    }
  }

  const handlePrintExportPDF = () => {
    if (!viewExportData) return
    const contentEl = document.querySelector('.printable-transaction-content')
    const dNum = viewExportData.transaction_code || viewExportData.code || 'Phieu_Xuat_Kho'

    if (!contentEl) {
      const oldTitle = document.title
      document.title = dNum
      window.print()
      document.title = oldTitle
      return
    }

    const styleTags = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((el) => el.outerHTML)
      .join('\n')

    const printWin = window.open('', '_blank', 'width=1000,height=800')
    if (!printWin) {
      const oldTitle = document.title
      document.title = dNum
      window.print()
      document.title = oldTitle
      return
    }

    printWin.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>${dNum}</title>
        ${styleTags}
        <style>
          @page { size: A4 portrait; margin: 10mm; }
          * { box-sizing: border-box; }
          html, body {
            margin: 0 !important; padding: 0 !important;
            background: #ffffff !important;
            font-family: "Times New Roman", Times, serif !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .printable-transaction-content { width: 100% !important; margin: 0 auto !important; }
        </style>
      </head>
      <body>
        ${contentEl.outerHTML}
        <script>
          setTimeout(() => { window.print(); window.close(); }, 400);
        </script>
      </body>
      </html>
    `)
    printWin.document.close()
  }

  const renderDeliveryActions = (r) => (
    <Space wrap size={8}>
      <Tooltip title="Xem đơn hàng">
        <Button
          type="text"
          shape="circle"
          icon={<EyeOutlined style={{ color: '#2563eb' }} />}
          onClick={() => handleViewOrder(r)}
        />
      </Tooltip>

      <Tooltip title="Xem phiếu xuất kho">
        <Button
          type="text"
          shape="circle"
          icon={<ExportOutlined style={{ color: '#8b5cf6' }} />}
          onClick={() => handleViewExport(r)}
        />
      </Tooltip>

      {canEdit && r.status === 'pending' && (
        <Button
          size="small"
          type="primary"
          ghost
          icon={<CarOutlined />}
          onClick={() => handleUpdateStatus(r, 'in_transit')}
        >
          Giao hàng
        </Button>
      )}
      {canEdit && r.status === 'in_transit' && (
        <>
          <Button
            size="small"
            style={{ color: '#16a34a', borderColor: '#16a34a' }}
            icon={<CheckCircleOutlined />}
            onClick={() => handleUpdateStatus(r, 'delivered')}
          >
            Thành công
          </Button>
          <Button
            size="small"
            danger
            icon={<CloseCircleOutlined />}
            onClick={() => handleUpdateStatus(r, 'failed')}
          >
            Thất bại
          </Button>
        </>
      )}
      {canEdit && r.status === 'failed' && (
        <Button
          size="small"
          type="primary"
          icon={<SyncOutlined />}
          onClick={() => handleUpdateStatus(r, 'pending')}
        >
          Giao lại
        </Button>
      )}
      {!r.shipper_name && r.status === 'pending' && (
        <Button
          type="text"
          style={{ color: '#10b981' }}
          icon={<UserAddOutlined />}
          title="Gán nhân viên giao hàng"
          onClick={() => {
            setAssigningDelivery(r)
            setSelectedShipperId(r.shipper_user)
            fetchShippers(r.factory_id)
            setAssignModalVisible(true)
          }}
        />
      )}

      <Button
        type="text"
        icon={canEdit ? <EditOutlined /> : <EyeOutlined />}
        onClick={() => openModal(r)}
      />
      {canDelete && (
        <Button
          type="text"
          danger
          icon={<DeleteOutlined />}
          onClick={() => handleDelete(r)}
        />
      )}
    </Space>
  )

  const columns = [
    {
      title: 'Mã GH',
      dataIndex: 'delivery_code',
      key: 'delivery_code',
      fixed: 'left',
      render: (v, r) => <Text strong style={{ color: '#0284c7' }}>{v || `GH-${r.id}`}</Text>,
    },
    {
      title: 'Đơn hàng',
      dataIndex: 'order_number',
      key: 'order_number',
      render: (v) => <Tag color="blue">{v}</Tag>,
    },
    {
      title: 'Khách hàng',
      key: 'customer',
      render: (_, r) => (
        <div>
          <Text strong>{r.customer_name}</Text>
          <br />
          <Text type="secondary" style={{ fontSize: 12 }}>{r.customer_phone}</Text>
        </div>
      ),
    },
    {
      title: 'Phụ trách (Sale)',
      key: 'sales',
      render: (_, r) => (
        <div>
          {r.order_sales_name ? (
            <>
              <Text strong style={{ color: '#0369a1' }}>{r.order_sales_name}</Text>
              <br />
              <Text type="secondary" style={{ fontSize: 12 }}>{r.order_sales_phone}</Text>
            </>
          ) : (
            <Text type="secondary">Không có</Text>
          )}
        </div>
      ),
    },
    {
      title: 'Địa chỉ giao hàng',
      key: 'shipping_address',
      render: (_, r) => {
        const addr = r.shipping_address || r.order_shipping_address;
        const mapLink = r.delivery_map_link || r.order_delivery_map_link;
        return (
          <div style={{ maxWidth: 200, whiteSpace: 'normal', fontSize: 13 }}>
            {addr || <Text type="secondary">Chưa có</Text>}
            {mapLink && (
              <div style={{ marginTop: 4 }}>
                <a href={mapLink} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>
                  <EnvironmentOutlined /> Xem bản đồ
                </a>
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Nhà máy',
      key: 'factory',
      render: (_, r) => (
        <Text>{r.factory_name || <Text type="secondary">Chưa rõ</Text>}</Text>
      ),
    },
    {
      title: 'Công nợ',
      key: 'debt',
      render: (_, r) => (
        <div style={{ fontSize: 13 }}>
          {r.order_remaining_debt > 0 ? (
            <Text type="danger" strong>
              {Number(r.order_remaining_debt).toLocaleString('vi-VN')} đ
            </Text>
          ) : (
            <Text type="success" strong>Đã thu đủ</Text>
          )}
        </div>
      ),
    },
    {
      title: 'Thanh toán tiếp theo',
      key: 'next_payment',
      render: (_, r) => {
        const hasOverdue = r.next_payment_overdue_amount != null && r.next_payment_overdue_amount > 0
        const hasNext = r.next_payment_amount != null && r.next_payment_amount > 0
        if (!hasOverdue && !hasNext) {
          return <Text type="success" strong>Đã thu đủ</Text>
        }
        return (
          <div style={{ fontSize: 13 }}>
            {hasOverdue && (
              <div style={{ marginBottom: hasNext ? 4 : 0 }}>
                <Text type="danger" strong style={{ display: 'block' }}>
                  <WarningOutlined /> Còn thiếu: {Number(r.next_payment_overdue_amount).toLocaleString('vi-VN')} đ
                </Text>
                <Text type="secondary" style={{ fontSize: 11 }}>Kỳ trước chưa thu đủ</Text>
              </div>
            )}
            {hasNext && (
              <div>
                <Text type="warning" strong style={{ display: 'block' }}>
                  {Number(r.next_payment_amount).toLocaleString('vi-VN')} đ
                </Text>
                {r.next_payment_title && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {r.next_payment_title}
                  </Text>
                )}
              </div>
            )}
          </div>
        )
      },
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (st, r) => {
        const c = statusConfig[st] || { label: st, color: 'default' }
        return (
          <Space direction="vertical" size={2}>
            <Tag color={c.color}>{c.label}</Tag>
            {st === 'delivered' && r.has_warranty === false && (
              (isCompanyAdmin || hasPermission('warranty.create')) ? (
                <Button type="primary" danger size="small" style={{ fontSize: 11, padding: '0 8px', marginTop: 4 }} onClick={() => handleRecreateWarranty(r.id)}>
                  Tạo phiếu BH
                </Button>
              ) : (
                <Text type="danger" style={{ fontSize: 11, display: 'block', lineHeight: 1.2, textAlign: 'center', marginTop: 4 }}>Chưa có phiếu BH</Text>
              )
            )}
          </Space>
        )
      },
    },
    {
      title: 'Giao hàng',
      key: 'shipper',
      render: (_, r) => (
        <div style={{ fontSize: 12 }}>
          {r.shipper_name ? (
            <>
              <div><Text strong>{r.shipper_name}</Text></div>
              <div>{r.shipper_phone}</div>
            </>
          ) : (
            <Text type="secondary">Chưa gán</Text>
          )}
        </div>
      ),
    },
    {
      title: 'Thời gian',
      key: 'dates',
      render: (_, r) => (
        <div style={{ fontSize: 12 }}>
          {r.expected_date && <div>Giao hàng: {dayjs(r.expected_date).format('DD/MM/YYYY')}</div>}
          {r.actual_date && <div style={{ color: '#16a34a' }}>Thực tế: {dayjs(r.actual_date).format('DD/MM/YYYY')}</div>}
        </div>
      ),
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, r) => renderDeliveryActions(r),
    },
  ]

  const { isMobile, padding } = useResponsive()

  return (
    <section>
      <Row justify="space-between" align="middle" style={{ marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <Title level={isMobile ? 4 : 3} style={{ margin: 0 }}>
          <CarOutlined style={{ marginRight: 8, color: '#f59e0b' }} />
          Quản lý Giao hàng
        </Title>
        <Space>
          <Popover 
            placement="bottomRight" 
            title="Tùy chỉnh cột hiển thị" 
            content={
              <DndContext
                collisionDetection={closestCenter}
                onDragEnd={handleColumnDragEnd}
                modifiers={[restrictToVerticalAxis]}
              >
                <SortableContext items={columnOrder} strategy={verticalListSortingStrategy}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {effectiveAvailableOptionsOrder.map((colKey) => {
                       const opt = allColumnsOptions.find(o => o.value === colKey);
                       if (!opt) return null;
                       return (
                         <SortableColumnOption 
                           key={colKey} 
                           id={colKey} 
                           label={opt.label} 
                           checked={effectiveVisibleColumns.includes(colKey)}
                           onChange={handleColumnToggle}
                         />
                       );
                    })}
                  </div>
                </SortableContext>
              </DndContext>
            }
            trigger="click"
          >
            <Button icon={<TableOutlined />} size={isMobile ? 'middle' : 'large'} style={{ borderRadius: 8 }} />
          </Popover>
            {isCompanyAdmin && (
              <Button 
                onClick={() => setGlobalColumnModalVisible(true)} 
                icon={<SettingOutlined />} 
                style={{ borderRadius: 10, height: 40, marginLeft: 8 }} 
                title="Cấu hình cột hiển thị (Toàn Công ty)"
              />
            )}
          {canCreate && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openModal()} size={isMobile ? 'middle' : 'large'} style={{ borderRadius: 8 }}>
              {isMobile ? 'Tạo GH' : 'Tạo Giao Hàng Mới'}
            </Button>
          )}
        </Space>
      </Row>

      <Card style={{ marginBottom: 16, borderRadius: 12 }} bodyStyle={{ padding: 16 }}>
        <Row gutter={[16, 16]}>
          <Col xs={24} sm={12} md={8}>
            <Input
              placeholder="Tìm kiếm mã GH, đơn hàng, người giao..."
              prefix={<SearchOutlined />}
              value={searchInput}
              onChange={handleSearchChange}
              allowClear
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Select
              style={{ width: '100%' }}
              placeholder="Lọc trạng thái"
              allowClear
              value={statusFilter}
              onChange={setStatusFilter}
            >
              {Object.entries(statusConfig).map(([key, c]) => (
                <Option key={key} value={key}>{c.label}</Option>
              ))}
            </Select>
          </Col>
        </Row>
      </Card>

      {isMobile ? (
        <List
          rowKey="id"
          dataSource={deliveries}
          loading={loading}
          pagination={{
            current: currentPage,
            pageSize: pageSize,
            total: totalCount,
            showSizeChanger: false,
            size: 'small',
            showTotal: (total) => `Tổng cộng ${total} lệnh`,
            onChange: (page) => fetchDeliveries(page)
          }}
          renderItem={(r) => {
            const cfg = statusConfig[r.status] || { label: r.status, color: 'default' }
            return (
              <List.Item style={{ padding: '16px', borderBottom: '1px solid #f0f0f0', display: 'block', background: '#fff' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, alignItems: 'center' }}>
                  <Text strong style={{ color: '#2563eb' }}>{r.delivery_code}</Text>
                  <Tag color={cfg.color} style={{ margin: 0 }}>{cfg.label}</Tag>
                </div>
                <div style={{ marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 13 }}>Đơn hàng: </Text>
                  <Text strong>{r.order_number}</Text>
                </div>
                <div style={{ marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 13 }}>Khách hàng: </Text>
                  <Text>{r.customer_name}</Text>
                </div>
                <div style={{ marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 13 }}>Nhà máy: </Text>
                  <Text>{r.factory_name || 'Chưa rõ'}</Text>
                </div>
                <div style={{ marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 13 }}>Người giao: </Text>
                  {r.shipper_name ? <Text>{r.shipper_name} ({r.shipper_phone})</Text> : <Text type="secondary">Chưa gán</Text>}
                </div>
                <div style={{ marginBottom: 12 }}>
                  <Text type="secondary" style={{ fontSize: 13 }}>Dự kiến giao: </Text>
                  {r.expected_date ? <Text>{dayjs(r.expected_date).format('DD/MM/YYYY')}</Text> : <Text>—</Text>}
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {renderDeliveryActions(r)}
                </div>
              </List.Item>
            )
          }}
        />
      ) : (
        <Table scroll={{ x: 'max-content' }}
            sticky={{ offsetHeader: 0, getContainer: () => document.getElementById('main-content-scroll') }}
          dataSource={deliveries}
          columns={effectiveAvailableOptionsOrder.filter(k => effectiveVisibleColumns.includes(k)).map(k => columns.find(c => c.key === k)).filter(Boolean)}
          rowKey="id"
          loading={loading}
          onChange={(pagination) => {
            if (pagination.current !== currentPage) {
              fetchDeliveries(pagination.current)
            }
          }}
          pagination={{
            current: currentPage,
            pageSize: pageSize,
            total: totalCount,
            showSizeChanger: false,
            showTotal: (total, range) => `${range[0]}-${range[1]} của ${total} lệnh`,
          }}
        />
      )}

      <Modal
        title={editingDelivery ? (canEdit ? "Cập nhật Lệnh Giao hàng" : "Chi tiết Lệnh Giao hàng") : "Tạo Lệnh Giao Hàng Mới"}
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okButtonProps={{ disabled: !canEdit }}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="shipper_user" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="order" label="Đơn hàng liên kết" rules={[{ required: !editingDelivery, message: 'Vui lòng chọn đơn hàng' }]}>
            <Select 
              disabled={!!editingDelivery || !canEdit} 
              placeholder="Chọn đơn hàng" 
              showSearch 
              optionFilterProp="children"
              onChange={(orderId) => {
                const order = availableOrders.find(o => o.id === orderId);
                if (order && order.customer_address) {
                  form.setFieldsValue({ shipping_address: order.customer_address });
                }
              }}
            >
              {availableOrders.map(o => (
                <Option key={o.id} value={o.id}>{o.order_number} - {o.customer_name}</Option>
              ))}
              {editingDelivery && !availableOrders.find(o => o.id === editingDelivery.order) && (
                <Option key={editingDelivery.order} value={editingDelivery.order}>{editingDelivery.order_number}</Option>
              )}
            </Select>
          </Form.Item>
          <Form.Item name="status" label="Trạng thái">
            <Select disabled={!canEdit}>
              <Option value="pending">{statusConfig['pending'].label}</Option>
              <Option value="in_transit">{statusConfig['in_transit'].label}</Option>
              {editingDelivery && editingDelivery.status === 'delivered' && (
                 <Option value="delivered">{statusConfig['delivered'].label}</Option>
              )}
              {editingDelivery && editingDelivery.status === 'failed' && (
                 <Option value="failed">{statusConfig['failed'].label}</Option>
              )}
            </Select>
          </Form.Item>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item name="shipper_name" label="Người giao hàng (Shipper)">
                <AutoComplete
                  disabled={!canEdit}
                  options={shippers.map(s => ({ value: s.full_name || s.username, label: s.full_name || s.username, shipper: s }))}
                  onSelect={(val, option) => {
                    form.setFieldsValue({ 
                      shipper_phone: option.shipper.phone,
                      shipper_user: option.shipper.id
                    })
                  }}
                  onChange={(val) => {
                    const selected = shippers.find(s => (s.full_name || s.username) === val)
                    if (!selected) {
                      form.setFieldsValue({ shipper_user: null })
                    } else {
                      form.setFieldsValue({ shipper_user: selected.id, shipper_phone: selected.phone })
                    }
                  }}
                  filterOption={(inputValue, option) =>
                    option.value.toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
                  }
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="shipper_phone" label="SĐT Shipper">
                <Input disabled={!canEdit} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="shipping_address" label="Địa chỉ giao hàng" style={{ marginBottom: showMapLink ? 8 : 24 }}>
            <Input.TextArea rows={2} disabled={!canEdit} />
          </Form.Item>
          {!showMapLink ? (
            <div style={{ marginTop: -16, marginBottom: 24 }}>
              <Button type="dashed" size="small" icon={<PlusOutlined />} onClick={() => setShowMapLink(true)} disabled={!canEdit}>
                Thêm định vị giao hàng
              </Button>
            </div>
          ) : (
            <Form.Item 
              name="delivery_map_link" 
              rules={[{ type: 'url', message: 'Vui lòng nhập đường dẫn hợp lệ' }]}
            >
              <Input placeholder="Dán link Google Maps (tuỳ chọn)" allowClear disabled={!canEdit} />
            </Form.Item>
          )}
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item name="expected_date" label="Ngày giao hàng">
                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} disabled={!canEdit} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="actual_date" label="Ngày thực tế">
                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} disabled={!canEdit} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="Ghi chú">
            <Input.TextArea rows={2} disabled={!canEdit} />
          </Form.Item>
        </Form>
      </Modal>

      {/* ── Drawer View Order Details ──────────────────────────────────── */}
      <Drawer
        title={
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', flexWrap: 'wrap', gap: isMobile ? 10 : 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, width: isMobile ? '100%' : 'auto' }}>
              <PrinterOutlined style={{ color: '#10b981', flexShrink: 0 }} />
              <Text strong style={{ fontSize: isMobile ? 15 : 16 }}>Chi tiết Đơn Hàng {viewingOrder?.order_number}</Text>
            </div>
            <Button type="primary" size={isMobile ? 'small' : 'middle'} icon={<PrinterOutlined />} onClick={handlePrintOrPDF} style={{ background: '#10b981', borderColor: '#10b981', alignSelf: isMobile ? 'flex-start' : 'auto' }}>
              In Đơn Hàng
            </Button>
          </div>
        }
        width={(() => {
          const et = getEffectiveTemplate(viewingOrder)
          return (et?.layout_config?.paper_orientation === 'landscape' || et?.code === 'production_landscape_a4') ? 1080 : 920
        })()}
        open={drawerVisible}
        onClose={() => setDrawerVisible(false)}
      >
        {viewingOrder && (
          <div>
            <div style={{ marginBottom: isMobile ? 16 : 24, border: '1px solid #e2e8f0', borderRadius: isMobile ? 12 : 8, padding: isMobile ? 8 : 16, background: '#fff', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)' }}>
              <QuotationPrintView
                quotation={viewingOrder}
                type="order"
                effectiveTemplate={getEffectiveTemplate(viewingOrder)}
                isCompanyAdmin={isCompanyAdmin}
                products={[]}
                hidePricing={true}
                hideCustomerInfo={true}
              />
            </div>
            {isPrinting && (
              <style>{`
                @media print {
                  body * { visibility: hidden; }
                  .ant-drawer-body * { visibility: visible; }
                  .ant-drawer-body { 
                    position: absolute; 
                    left: 0; 
                    top: 0; 
                    width: 100%;
                    padding: 0;
                  }
                  .ant-drawer-body > div > div:first-child {
                    border: none !important;
                    box-shadow: none !important;
                    padding: 0 !important;
                    margin: 0 !important;
                  }
                }
              `}</style>
            )}
          </div>
        )}
      </Drawer>

      <Modal
        title="Gán nhân viên giao hàng"
        open={assignModalVisible}
        onCancel={() => setAssignModalVisible(false)}
        onOk={handleAssignShipper}
        confirmLoading={submitting}
      >
        <p>Lệnh giao hàng: <strong>{assigningDelivery?.delivery_code}</strong></p>
        <div style={{ marginBottom: 8 }}>Chọn nhân viên:</div>
        <Select
          style={{ width: '100%' }}
          placeholder="Chọn nhân viên"
          value={selectedShipperId}
          onChange={setSelectedShipperId}
          showSearch
          optionFilterProp="children"
        >
          {shippers.map(u => (
            <Option key={u.id} value={u.id}>{u.full_name} ({u.email})</Option>
          ))}
        </Select>
      </Modal>

      {/* Modal: View Export Details */}
      <Modal
        title="Chi tiết phiếu xuất kho"
        open={viewExportVisible}
        onCancel={() => setViewExportVisible(false)}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setViewExportVisible(false)}>Đóng</Button>
            <Button
              type="primary"
              icon={<FilePdfOutlined />}
              onClick={handlePrintExportPDF}
              style={{ background: '#dc2626', borderColor: '#dc2626' }}
            >
              Tải PDF / In
            </Button>
          </div>
        }
        width={Math.min(900, window.innerWidth < 768 ? window.innerWidth - 16 : window.innerWidth * 0.78)}
        style={{ top: 20 }}
      >
        <div style={{ maxHeight: '80vh', overflowY: 'auto', paddingRight: 8 }}>
          <TransactionPrintView transaction={viewExportData} company={companySettings} />
        </div>
      </Modal>
    
      {/* Modal cấu hình cột (Global) */}
      <Modal
        title="Cấu hình Cột hiển thị (Toàn Công ty)"
        open={globalColumnModalVisible}
        onCancel={() => setGlobalColumnModalVisible(false)}
        footer={null}
        centered
        width={400}
      >
        <div style={{ marginBottom: 16 }}>
          <Text type="secondary">
            Kéo thả để sắp xếp vị trí cột. Bật/tắt để cho phép hiển thị cột đối với toàn bộ tài khoản trong công ty.
          </Text>
        </div>
        <DndContext
          collisionDetection={closestCenter}
          onDragEnd={handleGlobalColumnDragEnd}
          modifiers={[restrictToVerticalAxis]}
        >
          <SortableContext items={globalColumnOrder} strategy={verticalListSortingStrategy}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '50vh', overflowY: 'auto', paddingRight: '8px' }}>
              {globalColumnOrder.map((colKey) => {
                 const opt = allColumnsOptions.find(o => o.value === colKey);
                 if (!opt) return null;
                 return (
                   <SortableColumnOption 
                     key={colKey} 
                     id={colKey} 
                     label={opt.label} 
                     checked={globalVisibleColumns.includes(colKey)}
                     onChange={handleGlobalColumnToggle}
                   />
                 );
              })}
            </div>
          </SortableContext>
        </DndContext>
        <div style={{ marginTop: 24, textAlign: 'right' }}>
          <Space>
            <Button onClick={() => setGlobalColumnModalVisible(false)}>Hủy</Button>
            <Button type="primary" onClick={handleSaveGlobalColumns} loading={savingGlobalColumns}>
              Lưu cấu hình
            </Button>
          </Space>
        </div>
      </Modal>

</section>
  )
}
