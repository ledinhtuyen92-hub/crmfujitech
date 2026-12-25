import { AlertOutlined, CheckCircleOutlined, ClockCircleOutlined, CloseCircleOutlined, DeleteOutlined, EditOutlined, FileDoneOutlined, FileExcelOutlined, FileTextOutlined, MessageOutlined, MinusCircleOutlined, PlusOutlined, PrinterOutlined, RocketOutlined, SearchOutlined, UploadOutlined, PictureOutlined, CameraOutlined, TableOutlined, ToolOutlined, EnvironmentOutlined , SettingOutlined, ExclamationCircleOutlined, InfoCircleOutlined, InboxOutlined, CarOutlined, SafetyCertificateOutlined, RightOutlined, LeftOutlined, UnorderedListOutlined, LinkOutlined, ArrowRightOutlined, LockOutlined, HistoryOutlined, WarningOutlined } from '@ant-design/icons'
import {
  Alert,
  AutoComplete,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Divider,
  Drawer,
  Empty,
  Form,
  Image,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Steps,
  Table,
  Tabs,
  Tag,
  Timeline,
  Tooltip,
  Typography,
  message,
  theme,
  Upload,
  Avatar,
  List,
  Radio,
  Checkbox,
  Popover,
} from 'antd' 
import dayjs from 'dayjs'
import React, { useCallback, useEffect, useState, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import useDebounce from '../hooks/useDebounce'
import api from '../utils/api'
import { downloadExcelFile } from '../utils/exportExcel'
import { getSafeMediaUrl } from '../utils/mediaUtils'
import QuotationPrintView from '../components/QuotationPrintView'
import ReceiptPrintView from '../components/ReceiptPrintView'
import ZnsSendModal from '../components/ZnsSendModal'
import { useResponsive } from '../hooks/useResponsive'
import CustomInfoInput from '../components/CustomInfoInput'
import { DebouncedInput, DebouncedInputNumber, DebouncedTextArea } from '../components/DebouncedInput'
import { MenuOutlined } from '@ant-design/icons';
import { DndContext, PointerSensor, useSensor, useSensors, KeyboardSensor, closestCenter } from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
const groupProducts = (items, withUnit = false) => {
  const grouped = {};
  const ungrouped = [];
  items.forEach(p => {
    const text = withUnit ? `${p.name} (${p.unit || 'cái'})` : p.name;
    // Dùng JSX label với title="" để chặn tooltip đen tự động của browser/Ant Design
    const option = { label: <span title="">{text}</span>, value: p.name, title: '' };
    if (p.category_name) {
      if (!grouped[p.category_name]) grouped[p.category_name] = [];
      grouped[p.category_name].push(option);
    } else {
      ungrouped.push(option);
    }
  });
  const res = Object.keys(grouped).map(cat => ({
    label: (
      <span style={{ fontWeight: 'bold', color: '#1677ff' }}>
        {cat}
      </span>
    ),
    options: grouped[cat]
  }));
  if (ungrouped.length > 0) {
    res.push({
      label: (
        <span style={{ fontWeight: 'bold', color: '#1677ff' }}>
          Khác
        </span>
      ),
      options: ungrouped
    });
  }
  return res;
};

const { Title, Text, Paragraph } = Typography
const { Option } = Select
const { TextArea } = Input

const RowContext = React.createContext({});

const DragHandle = () => {
  const { setActivatorNodeRef, listeners } = React.useContext(RowContext);
  return (
    <div
      ref={setActivatorNodeRef}
      {...listeners}
      style={{ cursor: 'grab', display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}
    >
      <MenuOutlined style={{ color: '#94a3b8', fontSize: 16 }} />
    </div>
  );
};

const DraggableBodyRow = (props) => {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: props['data-row-key'],
  });
  const style = {
    ...props.style,
    transform: CSS.Transform.toString(transform && { ...transform, scaleY: 1 }),
    transition,
    ...(isDragging ? { position: 'relative', zIndex: 9999, background: '#f8fafc', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' } : {}),
  };
  return (
    <RowContext.Provider value={{ setActivatorNodeRef, listeners }}>
      <tr {...props} ref={setNodeRef} style={style} {...attributes} />
    </RowContext.Provider>
  );
};

const SortableColumnOption = ({ id, label, checked, onChange }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform && { ...transform, scaleY: 1 }),
    transition,
    opacity: isDragging ? 0.5 : 1,
    padding: '4px 0',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    background: '#fff',
    zIndex: isDragging ? 99 : 1,
  };
  return (
    <div ref={setNodeRef} style={style}>
      <div {...attributes} {...listeners} style={{ cursor: 'grab', display: 'flex', alignItems: 'center' }}>
        <MenuOutlined style={{ color: '#94a3b8' }} />
      </div>
      <Checkbox checked={checked} onChange={(e) => onChange(id, e.target.checked)}>
        {label}
      </Checkbox>
    </div>
  );
};

// Trạng thái đơn hàng
const statusConfig = {
  pending: { label: 'Chờ duyệt', color: 'warning', icon: <ClockCircleOutlined /> },
  approved: { label: 'Đã được duyệt', color: 'processing', icon: <CheckCircleOutlined /> },
  rejected: { label: 'Đã từ chối', color: 'error', icon: <CloseCircleOutlined /> },
  cancelled: { label: 'Đã hủy', color: 'default', icon: <MinusCircleOutlined /> },
  completed: { label: 'Hoàn thành', color: 'success', icon: <CheckCircleOutlined /> },
}

// ── Modal Lịch sử chỉnh sửa đơn hàng (Dòng thời gian Timeline) ─────────────
function OrderEditHistoryModal({ open, onClose, order, history = [], isMobile }) {
  if (!open || !order) return null

  // Sắp xếp ngược: Lần sửa mới nhất lên đầu tiên
  const reversedHistory = [...history].reverse()
  const total = history.length

  return (
    <Modal
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: '#fef3c7',
              color: '#d97706',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 16,
            }}
          >
            <HistoryOutlined />
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
              Lịch sử chỉnh sửa Đơn hàng {order.order_number}
            </div>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 400 }}>
              Ghi nhận toàn bộ {total} lần thay đổi dữ liệu & lý do sửa
            </div>
          </div>
        </div>
      }
      open={open}
      onCancel={onClose}
      footer={[
        <Button key="close" type="primary" onClick={onClose} style={{ background: '#d97706', borderColor: '#d97706' }}>
          Đóng
        </Button>,
      ]}
      width={isMobile ? '95%' : 620}
      centered
      destroyOnClose
    >
      <div style={{ maxHeight: 460, overflowY: 'auto', padding: '16px 8px 8px 8px' }}>
        <Timeline
          items={reversedHistory.map((item, idx) => {
            const versionNum = total - idx
            const isLatest = idx === 0
            return {
              color: isLatest ? '#d97706' : '#94a3b8',
              dot: (
                <div
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    background: isLatest ? '#d97706' : '#cbd5e1',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {versionNum}
                </div>
              ),
              children: (
                <div
                  style={{
                    background: isLatest ? '#fffbeb' : '#f8fafc',
                    border: `1px solid ${isLatest ? '#fde68a' : '#e2e8f0'}`,
                    borderRadius: 8,
                    padding: '12px 14px',
                    marginBottom: 14,
                    boxShadow: isLatest ? '0 2px 4px rgba(217,119,6,0.06)' : 'none',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                    <Space size={6}>
                      <strong style={{ fontSize: 13, color: isLatest ? '#92400e' : '#1e293b' }}>
                        Lần sửa #{versionNum}
                      </strong>
                      {isLatest && (
                        <Tag color="orange" style={{ margin: 0, fontSize: 10, fontWeight: 600 }}>
                          Mới nhất
                        </Tag>
                      )}
                    </Space>
                    <span style={{ fontSize: 11, color: '#64748b' }}>
                      {item.timestamp} • bởi <strong style={{ color: '#334155' }}>{item.user_name}</strong>
                    </span>
                  </div>

                  <div style={{ fontSize: 12.5, marginBottom: 4, lineHeight: 1.5 }}>
                    <span style={{ color: '#64748b', fontWeight: 600 }}>Lý do sửa: </span>
                    <strong style={{ color: isLatest ? '#b45309' : '#0f172a' }}>"{item.reason}"</strong>
                  </div>

                  {item.diff_summary && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: '#334155',
                        background: isLatest ? 'rgba(254, 243, 199, 0.7)' : '#ffffff',
                        border: `1px solid ${isLatest ? '#fcd34d' : '#e2e8f0'}`,
                        borderLeft: `3px solid ${isLatest ? '#d97706' : '#38bdf8'}`,
                        padding: '6px 10px',
                        borderRadius: 6,
                        marginTop: 6,
                        lineHeight: 1.45,
                      }}
                    >
                      <div style={{ color: isLatest ? '#92400e' : '#0284c7', fontWeight: 600, fontSize: 10.5, marginBottom: 2 }}>
                        Biến động dữ liệu:
                      </div>
                      <div>{item.diff_summary}</div>
                    </div>
                  )}
                </div>
              ),
            }
          })}
        />
      </div>
    </Modal>
  )
}

// ── Banner Lịch sử chỉnh sửa tích hợp bộ lật nhanh và nút xem Timeline ───
function OrderEditHistoryBanner({ order, isMobile }) {
  const history = order?.custom_data?.edit_history || []
  const [currentIndex, setCurrentIndex] = useState(history.length > 0 ? history.length - 1 : 0)
  const [modalVisible, setModalVisible] = useState(false)

  // Cập nhật lại lần sửa mới nhất khi đổi đơn hàng hoặc khi lịch sử có thêm bản ghi mới
  useEffect(() => {
    if (history.length > 0) {
      setCurrentIndex(history.length - 1)
    }
  }, [order?.id, history.length])

  if (history.length === 0) return null

  const current = history[currentIndex] || history[history.length - 1]
  const isLatest = currentIndex === history.length - 1
  const isFirst = currentIndex === 0

  return (
    <>
      <div
        style={{
          marginBottom: 16,
          padding: '14px 18px',
          background: '#fffbeb',
          borderRadius: 10,
          border: '1px solid #fde68a',
          boxShadow: '0 2px 6px rgba(217, 119, 6, 0.05)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
          <Space size={8}>
            <div
              style={{
                width: 26,
                height: 26,
                borderRadius: 6,
                background: 'rgba(217, 119, 6, 0.15)',
                color: '#d97706',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 13,
              }}
            >
              <HistoryOutlined />
            </div>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#92400e' }}>
              Lịch sử chỉnh sửa đơn hàng:
            </span>
            <span style={{ fontSize: 12, color: '#78350f' }}>
              {isLatest ? 'Lần sửa gần nhất' : `Lần sửa #${currentIndex + 1}`} lúc <strong>{current.timestamp}</strong> bởi <strong>{current.user_name}</strong>
            </span>
          </Space>

          {/* Bộ điều hướng lật nhanh & Nút xem toàn bộ Timeline */}
          <Space size={6} align="center">
            {history.length > 1 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  background: '#fef3c7',
                  border: '1px solid #fcd34d',
                  borderRadius: 6,
                  padding: '2px 4px',
                  gap: 2,
                }}
              >
                <Button
                  size="small"
                  type="text"
                  icon={<LeftOutlined style={{ fontSize: 10 }} />}
                  disabled={isFirst}
                  onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                  title="Xem lần sửa trước đó"
                  style={{ height: 22, width: 22, padding: 0 }}
                />
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: '#92400e',
                    minWidth: 70,
                    textAlign: 'center',
                    userSelect: 'none',
                  }}
                >
                  Lần {currentIndex + 1}/{history.length} {isLatest && <span style={{ color: '#d97706', fontSize: 10 }}>(Mới)</span>}
                </span>
                <Button
                  size="small"
                  type="text"
                  icon={<RightOutlined style={{ fontSize: 10 }} />}
                  disabled={isLatest}
                  onClick={() => setCurrentIndex((prev) => Math.min(history.length - 1, prev + 1))}
                  title="Xem lần sửa kế tiếp"
                  style={{ height: 22, width: 22, padding: 0 }}
                />
              </div>
            )}

            <Button
              size="small"
              type="primary"
              ghost
              icon={<UnorderedListOutlined />}
              onClick={() => setModalVisible(true)}
              style={{
                borderColor: '#d97706',
                color: '#b45309',
                fontWeight: 600,
                fontSize: 12,
                borderRadius: 6,
                height: 26,
              }}
            >
              {history.length > 1 ? `Xem tất cả (${history.length} lần)` : 'Chi tiết'}
            </Button>
          </Space>
        </div>

        <div style={{ fontSize: 13, color: '#1f2937', marginBottom: 4, paddingLeft: 34 }}>
          <span style={{ color: '#64748b', fontWeight: 600 }}>Lý do sửa: </span>
          <span style={{ color: '#b45309', fontWeight: 600 }}>"{current.reason}"</span>
        </div>
        {current.diff_summary && (
          <div style={{ fontSize: 12, color: '#475569', paddingLeft: 34 }}>
            <span style={{ color: '#64748b', fontWeight: 600 }}>Biến động dữ liệu: </span>
            <span>{current.diff_summary}</span>
          </div>
        )}
      </div>

      <OrderEditHistoryModal
        open={modalVisible}
        onClose={() => setModalVisible(false)}
        order={order}
        history={history}
        isMobile={isMobile}
      />
    </>
  )
}

export default function OrderList() {
  const { isMobile } = useResponsive()
  const { token } = theme.useToken()
  const { user, isCompanyAdmin, hasPermission, checkMaintenance, isModuleActive, companySettings, refreshSettings } = useAuth()
  const [messageApi, contextHolder] = message.useMessage()
  const location = useLocation()
  const navigate = useNavigate()

  // Data states
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [totalCount, setTotalCount] = useState(0)
  const [stats, setStats] = useState({ total_revenue: 0, total_pending: 0, total_approved: 0, total_completed: 0, global_pending: 0 })
  const [customers, setCustomers] = useState([])
  const [fetchingCustomers, setFetchingCustomers] = useState(false)
  const debounceFetcherCustomersRef = useRef(null)
  const injectedCustomerRef = useRef(null)

  const fetchCustomerOptions = useCallback((search = '') => {
    setFetchingCustomers(true)
    api.get('/crm/customers/', { params: { search, page_size: 25 } })
      .then(res => {
        const data = Array.isArray(res.data) ? res.data : res.data?.results ?? []
        if (injectedCustomerRef.current && !data.find(c => c.id === injectedCustomerRef.current.id)) {
          data.unshift(injectedCustomerRef.current);
        }
        setCustomers(data)
      })
      .catch(() => setCustomers([]))
      .finally(() => setFetchingCustomers(false))
  }, [])

  const handleCustomerSearch = useCallback((val) => {
    if (debounceFetcherCustomersRef.current) clearTimeout(debounceFetcherCustomersRef.current)
    debounceFetcherCustomersRef.current = setTimeout(() => {
      fetchCustomerOptions(val)
    }, 400)
  }, [fetchCustomerOptions])
  const [products, setProducts] = useState([])
  const [znsModalVisible, setZnsModalVisible] = useState(false)
  const [printingOrder, setPrintingOrder] = useState(null)
  const [printingReceipt, setPrintingReceipt] = useState(null)
  const [receiptPrintVisible, setReceiptPrintVisible] = useState(false)
  const [updateAttachmentModalVisible, setUpdateAttachmentModalVisible] = useState(false)
  const [updateUploading, setUpdateUploading] = useState(false)
  const [updatingReceipt, setUpdatingReceipt] = useState(null)
  const [updateReceiptFileList, setUpdateReceiptFileList] = useState([])
  const [previewAttachments, setPreviewAttachments] = useState([])
  const [previewVisible, setPreviewVisible] = useState(false)
  const [templates, setTemplates] = useState([])
  const [companyTemplate, setCompanyTemplate] = useState(null)
  const [triggerProductionMode, setTriggerProductionMode] = useState(false)
  const [approveFactoryModalVisible, setApproveFactoryModalVisible] = useState(false)
  const [approveOrderData, setApproveOrderData] = useState(null)
  const [factories, setFactories] = useState([])
  // Smart Approve / Release Fulfillment Modal (Phương án 1 + Phương án 3)
  const [approveModalVisible, setApproveModalVisible] = useState(false)
  const [approveModalMode, setApproveModalMode] = useState('approve') // 'approve' | 'release'
  const [approveTargetOrder, setApproveTargetOrder] = useState(null)
  const [approveReleaseFlag, setApproveReleaseFlag] = useState(true)
  const [approveFactoryId, setApproveFactoryId] = useState(null)
  const [approveSubmitting, setApproveSubmitting] = useState(false)

  // Delete order security modal
  const [deleteSecurityModalVisible, setDeleteSecurityModalVisible] = useState(false)
  const [orderToDelete, setOrderToDelete] = useState(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

  // Column Visibility
  const ALL_COLUMNS_OPTIONS = [
    { label: 'Mã đơn hàng', value: 'order_number' },
    { label: 'Khách hàng', value: 'customer_name' },
    ...(isModuleActive('production') ? [{ label: 'Nhà máy', value: 'factory_name' }] : []),
    { label: 'Địa chỉ giao hàng', value: 'delivery_address' },
    { label: 'Ngày GH dự kiến', value: 'installation_date' },
    { label: 'Số lượng SP', value: 'total_quantity' },
    { label: 'Tổng tiền', value: 'total_amount' },
    { label: 'Thanh toán & Công nợ', value: 'financial_status' },
    { label: 'Trạng thái', value: 'status' },
    { label: 'Đối tượng TT', value: 'payment_target' },
    { label: 'Người tạo / duyệt', value: 'people' },
    { label: 'Hành động', value: 'action' },
  ];

  const DEFAULT_COLUMNS = [
    'order_number',
    'customer_name',
    ...(isModuleActive('production') ? ['factory_name'] : []),
    'delivery_address',
    'installation_date',
    'total_quantity',
    'total_amount',
    'financial_status',
    'status',
    'payment_target',
    'people',
    'action'
  ];

  const [columnOrder, setColumnOrder] = useState(() => {
    const saved = localStorage.getItem('orderListColumnOrder_v4');
    if (saved) return JSON.parse(saved);
    return ALL_COLUMNS_OPTIONS.map(c => c.value);
  });

  const [visibleColumns, setVisibleColumns] = useState(() => {
    const saved = localStorage.getItem('orderListVisibleColumns_v4');
    return saved ? JSON.parse(saved) : DEFAULT_COLUMNS;
  });

  useEffect(() => {
    localStorage.setItem('orderListVisibleColumns_v4', JSON.stringify(visibleColumns));
  }, [visibleColumns])

  const [globalColumnModalVisible, setGlobalColumnModalVisible] = useState(false);
  const [globalColumnOrder, setGlobalColumnOrder] = useState(DEFAULT_COLUMNS);
  const [globalVisibleColumns, setGlobalVisibleColumns] = useState(DEFAULT_COLUMNS);
  const [savingGlobalColumns, setSavingGlobalColumns] = useState(false);

  useEffect(() => {
    if (globalColumnModalVisible && companySettings) {
      const allowed = companySettings.order_table_columns;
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
      await api.patch('users/company-settings/', { order_table_columns: columnsToSave });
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

  const allowedColsSetting = companySettings?.order_table_columns;
  const globalAllowedColumns = (allowedColsSetting && allowedColsSetting.length > 0)
    ? allowedColsSetting
    : DEFAULT_COLUMNS;

  const availableOptionsOrder = columnOrder.filter(k => globalAllowedColumns.includes(k));
  const missingOptions = globalAllowedColumns.filter(k => !columnOrder.includes(k));
  const effectiveAvailableOptionsOrder = [...availableOptionsOrder, ...missingOptions];

  const effectiveVisibleColumns = visibleColumns.filter(c => globalAllowedColumns.includes(c));
;

  useEffect(() => {
    // Ensure columnOrder has all current options if backend adds new modules
    const newKeys = ALL_COLUMNS_OPTIONS.map(c => c.value).filter(k => !columnOrder.includes(k));
    if (newKeys.length > 0) {
      setColumnOrder(prev => [...prev, ...newKeys]);
    }
  }, [isModuleActive('production')]);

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
        localStorage.setItem('orderListColumnOrder_v4', JSON.stringify(newOrder));
        return newOrder;
      });
    }
  };

  // Filters
  // Đọc search param từ URL ngay khi khởi tạo để fetch lần đầu đã đúng
  const _initSearch = new URLSearchParams(location.search).get('search') || ''
  const [searchInput, searchQuery, handleSearchChange] = useDebounce(_initSearch, 400)
  const [statusFilter, setStatusFilter] = useState('')
  const [financialFilter, setFinancialFilter] = useState('')
  const [paymentTargetFilter, setPaymentTargetFilter] = useState('')
  const [exportFilter, setExportFilter] = useState('')
  const [salesFilter, setSalesFilter] = useState('')
  const [salesUsers, setSalesUsers] = useState([])

  // Đọc ?search= hoặc mở trực tiếp từ URL state khi navigate từ trang Khách hàng
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const searchVal = params.get('search')
    if (searchVal) {
      handleSearchChange(searchVal)
    }

    const viewData = location.state?.viewOrderData
    if (viewData) {
      setSelectedOrder(viewData)
      setDrawerVisible(true)
      // Xoá state để không tự mở lại khi refresh, nhưng giữ nguyên URL (có search param)
      navigate(location.pathname + location.search, { replace: true, state: {} })
    }
  }, [location.search, location.state])

  // Modal Add / Edit
  const [modalVisible, setModalVisible] = useState(false)
  const [editingOrder, setEditingOrder] = useState(null)
  const [showMapLink, setShowMapLink] = useState(false)
  const [form] = Form.useForm()
  const [submitting, setSubmitting] = useState(false)

  // Modal Confirm Edit & Lý do sửa (Option 3)
  const [confirmEditModalVisible, setConfirmEditModalVisible] = useState(false)
  const [editReasonForm] = Form.useForm()
  const [pendingOrderPayload, setPendingOrderPayload] = useState(null)
  const [editDiffStats, setEditDiffStats] = useState({
    oldTotal: 0,
    newTotal: 0,
    diffTotal: 0,
    oldQty: 0,
    newQty: 0,
    diffQty: 0,
  })

  // Dynamic products in form
  const [formItems, setFormItems] = useState(() => [
    { key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái' },
  ])
  const [serviceItems, setServiceItems] = useState(() => [])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event, items, setItems) => {
    const { active, over } = event;
    if (active.id !== over?.id) {
      setItems((prev) => {
        const activeIndex = prev.findIndex((i) => i.key === active.id);
        const overIndex = prev.findIndex((i) => i.key === over?.id);
        return arrayMove(prev, activeIndex, overIndex);
      });
    }
  };
  // Drawer details
  const [drawerVisible, setDrawerVisible] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState(null)
  const [selectedRowKeys, setSelectedRowKeys] = useState([])
  const [exportingExcel, setExportingExcel] = useState(false)

  // Finance modal
  const [receiptModalVisible, setReceiptModalVisible] = useState(false)
  const [receiptSubmitting, setReceiptSubmitting] = useState(false)
  const [receiptForm] = Form.useForm()
  const watchReceiptAmount = Form.useWatch('amount', receiptForm)
  const [receiptFileList, setReceiptFileList] = useState([])
  const [receiptUploading, setReceiptUploading] = useState(false)

  const [approvers, setApprovers] = useState([])
  const [approverModalVisible, setApproverModalVisible] = useState(false)
  const [approverForm] = Form.useForm()

  const [resubmitModalVisible, setResubmitModalVisible] = useState(false)
  const [resubmitApprovers, setResubmitApprovers] = useState([])
  const [submittingResubmit, setSubmittingResubmit] = useState(false)
  const [resubmitForm] = Form.useForm()

  const [selectedReceiptForPrint, setSelectedReceiptForPrint] = useState(null)
  const receiptPrintRef = useRef(null)

  const handlePrintReceipt = (receipt) => {
    setSelectedReceiptForPrint(receipt)
    setTimeout(() => {
      const contentEl = document.querySelector('.printable-receipt-content')
      if (!contentEl) {
        window.print()
        return
      }
      
      const printWin = window.open('', '_blank', 'width=900,height=700')
      if (!printWin) {
        window.print() // Fallback if popup blocked
        return
      }

      printWin.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>${receipt.receipt_code || 'Phieu_Thu'}</title>
            <style>
            body { font-family: "Times New Roman", Times, serif; }
            @media print {
              body, html {
                margin: 0 !important;
                padding: 0 !important;
                background: white !important;
              }
              * {
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              .printable-receipt-content {
                width: 100% !important;
                margin: 0 auto !important;
              }
            }
            </style>
          </head>
          <body>
            ${contentEl.outerHTML}
            <script>
              setTimeout(() => {
                window.print();
                window.close();
              }, 300);
            </script>
          </body>
        </html>
      `)
      printWin.document.close()
    }, 100)
  }

  const openReceiptModal = () => {
    if (checkMaintenance()) return
    setReceiptFileList([])
    receiptForm.resetFields()
    setReceiptModalVisible(true)
    
    let defaultMilestoneId = null
    let defaultAmount = selectedOrder?.remaining_debt || selectedOrder?.total_amount || 0
    let note = `Thanh toán cho Đơn hàng ${selectedOrder?.order_number}`

    if (selectedOrder?.payment_milestones?.length > 0) {
      const adjusted = getAdjustedMilestones(selectedOrder.payment_milestones)
      const pendingMilestone = adjusted.find(m => m.status !== 'paid' && m.adjusted_needed > 0)
      if (pendingMilestone) {
        defaultMilestoneId = pendingMilestone.id
        defaultAmount = pendingMilestone.adjusted_needed
        note = `Thanh toán ${pendingMilestone.title} - Đơn hàng ${selectedOrder?.order_number}`
      }
    }

    receiptForm.setFieldsValue({
      milestone: defaultMilestoneId,
      amount: defaultAmount,
      payment_method: 'transfer',
      note: note,
      over_payment_reason: '',
      payment_target: selectedOrder?.payment_target || undefined,
    })
    setReceiptModalVisible(true)
  }

  const getAdjustedMilestones = (milestones) => {
    if (!milestones) return []
    let totalOverpaid = 0
    milestones.forEach(m => {
      const diff = Number(m.paid_amount || 0) - Number(m.amount || 0)
      if (diff > 0) totalOverpaid += diff
    })
    return milestones.map(m => {
      let needed = Number(m.amount || 0) - Number(m.paid_amount || 0)
      if (needed > 0 && totalOverpaid > 0) {
        const deduct = Math.min(needed, totalOverpaid)
        needed -= deduct
        totalOverpaid -= deduct
      }
      return { ...m, adjusted_needed: Math.max(0, needed) }
    })
  }

  const handleMilestoneChange = (milestoneId) => {
    const adjusted = getAdjustedMilestones(selectedOrder?.payment_milestones)
    const milestone = adjusted?.find(m => m.id === milestoneId)
    if (milestone) {
      receiptForm.setFieldsValue({
        amount: milestone.adjusted_needed,
        note: `Thanh toán ${milestone.title} - Đơn hàng ${selectedOrder?.order_number}`
      })
    }
  }


  const handleRemoveReceiptFile = (file) => {
    setReceiptFileList(prev => prev.filter(item => item.uid !== file.uid))
  }

  const handleSubmitUpdateAttachments = async () => {
    setReceiptSubmitting(true)
    messageApi.loading({ content: 'Đang xử lý và tải ảnh...', key: 'uploading' })
    try {
      const finalUrls = [];
      
      // Tải lên các file mới
      for (const f of updateReceiptFileList) {
        if (f.fileObj) {
          const formData = new FormData();
          formData.append('file', f.fileObj);
          const res = await api.postForm('/core/upload/', formData);
          if (res.data && res.data.url) {
            finalUrls.push(res.data.url);
          }
        } else {
          finalUrls.push(f.url); // File cũ đã có URL
        }
      }
      
      await api.patch(`/finance/receipts/${updatingReceipt.id}/`, {
        attachments: finalUrls
      })
      messageApi.success({ content: 'Bổ sung chứng từ thành công!', key: 'uploading', duration: 2 })
      setUpdateAttachmentModalVisible(false)
      setUpdatingReceipt(null)
      setUpdateReceiptFileList([])
      fetchOrders()
      const { data } = await api.get(`/orders/orders/${selectedOrder.id}/`)
      setSelectedOrder(data)
    } catch (err) {
      messageApi.error({ content: 'Lỗi khi cập nhật chứng từ', key: 'uploading', duration: 2 })
    } finally {
      setReceiptSubmitting(false)
    }
  }

  const doSubmitReceipt = async (values) => {
    setReceiptSubmitting(true)
    messageApi.loading({ content: 'Đang xử lý và tải ảnh...', key: 'uploading' })
    try {
      const finalUrls = [];
      for (const f of receiptFileList) {
        if (f.fileObj) {
          const formData = new FormData();
          formData.append('file', f.fileObj);
          const res = await api.postForm('/core/upload/', formData);
          if (res.data && res.data.url) {
            finalUrls.push(res.data.url);
          }
        } else {
          finalUrls.push(f.url);
        }
      }

      await api.post('/finance/receipts/', {
        order: selectedOrder.id,
        payment_target: values.payment_target,
        milestone: values.milestone || null,
        amount: values.amount,
        payment_method: values.payment_method,
        note: values.note,
        over_payment_reason: values.over_payment_reason || '',
        attachments: finalUrls
      })
      messageApi.success({ content: 'Lập phiếu thu thành công! Hệ thống đã tự động cập nhật.', key: 'uploading', duration: 2 })
      setReceiptModalVisible(false)
      fetchOrders()
      const { data } = await api.get(`/orders/orders/${selectedOrder.id}/`)
      setSelectedOrder(data)
    } catch (err) {
      let msg = 'Lỗi khi lập phiếu thu!'
      if (err.response?.data) {
        if (typeof err.response.data === 'string') msg = err.response.data
        else if (err.response.data.over_payment_reason) msg = err.response.data.over_payment_reason[0]
        else if (err.response.data.amount) msg = err.response.data.amount[0]
        else if (err.response.data.milestone) msg = err.response.data.milestone[0]
        else if (err.response.data.detail) msg = err.response.data.detail
        else if (Array.isArray(err.response.data)) msg = err.response.data[0]
        else if (err.response.data.non_field_errors) msg = err.response.data.non_field_errors[0]
        else if (typeof err.response.data === 'object') {
          // If it's another field error
          const firstKey = Object.keys(err.response.data)[0]
          if (firstKey && Array.isArray(err.response.data[firstKey])) {
            msg = err.response.data[firstKey][0]
          }
        }
      }
      messageApi.error(msg)
    } finally {
      setReceiptSubmitting(false)
    }
  }

  const handleCreateReceipt = async (values) => {
    const remaining = Number(selectedOrder?.remaining_debt || 0)
    const amt = Number(values.amount || 0)
    if (amt > remaining) {
      const over = amt - remaining
      Modal.confirm({
        title: 'Xác nhận thu tiền vượt công nợ?',
        icon: <ExclamationCircleOutlined style={{ color: '#d97706', fontSize: 22 }} />,
        content: (
          <div style={{ fontSize: 13, lineHeight: 1.6, marginTop: 8 }}>
            <div>Số tiền thu <b>{amt.toLocaleString('vi-VN')} đ</b> đang vượt quá công nợ còn lại (<b>{remaining.toLocaleString('vi-VN')} đ</b>).</div>
            <div style={{ color: '#b45309', fontWeight: 700, margin: '6px 0' }}>
              Mức thu vượt: +{over.toLocaleString('vi-VN')} đ
            </div>
            {values.over_payment_reason && (
              <div style={{ marginTop: 6, padding: '8px 12px', background: '#fffbeb', borderRadius: 6, border: '1px solid #fde68a' }}>
                <span style={{ color: '#b45309', fontWeight: 600 }}>Lý do thu vượt:</span> {values.over_payment_reason}
              </div>
            )}
            <div style={{ marginTop: 10, color: '#475569' }}>
              Bạn có chắc chắn muốn lập phiếu thu này không?
            </div>
          </div>
        ),
        okText: 'Xác nhận lập phiếu',
        cancelText: 'Kiểm tra lại',
        okButtonProps: { style: { background: '#10b981', borderColor: '#10b981' } },
        onOk: () => doSubmitReceipt(values)
      })
    } else {
      await doSubmitReceipt(values)
    }
  }

  const handleDeleteReceipt = async (receiptId) => {
    if (checkMaintenance()) return
    try {
      await api.delete(`/finance/receipts/${receiptId}/`)
      messageApi.success('Đã xóa phiếu thu thành công. Công nợ đã được cập nhật lại.')
      fetchOrders()
      if (selectedOrder) {
        const { data } = await api.get(`/orders/orders/${selectedOrder.id}/`)
        setSelectedOrder(data)
      }
    } catch (err) {
      messageApi.error('Lỗi khi xóa phiếu thu!')
    }
  }

  const openApproverModal = async () => {
    if (checkMaintenance()) return
    try {
      const res = await api.get('/users/users/')
      const userList = res.data.results || res.data || []
      const validApprovers = userList.filter(u => u.is_superuser || (u.permissions && u.permissions.includes('finance.approve_credit')))
      setApprovers(validApprovers.length > 0 ? validApprovers : userList.filter(u => u.is_superuser))
      approverForm.resetFields()
      setApproverModalVisible(true)
    } catch (err) {
      messageApi.error('Lỗi tải danh sách người duyệt.')
    }
  }

  const handleRequestCreditApproval = async (values) => {
    if (checkMaintenance()) return
    try {
      await api.post(`/orders/orders/${selectedOrder.id}/request_credit_approval/`, {
        approver_id: values.approver_id,
      })
      messageApi.success('Đã gửi yêu cầu phê duyệt xuất kho nợ tới người duyệt!')
      setApproverModalVisible(false)
      setOrders((prev) => prev.map((o) => (o.id === selectedOrder.id ? { ...o, has_pending_credit_request: true } : o)))
      setSelectedOrder((prev) => ({ ...prev, has_pending_credit_request: true }))
    } catch (err) {
      const msg = err.response?.data?.detail || 'Lỗi khi trình duyệt xuất kho nợ!'
      messageApi.error(msg)
    }
  }

  const handleReRequestExport = async (orderId) => {
    if (checkMaintenance()) return
    try {
      await api.post(`/orders/orders/${orderId}/re-request-export/`)
      messageApi.success('Đã gửi lại yêu cầu xuất kho thành công!')
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, needs_export_request: false, has_pending_export: true } : o)))
      if (selectedOrder?.id === orderId) {
        setSelectedOrder((prev) => ({ ...prev, needs_export_request: false, has_pending_export: true }))
      }
    } catch (err) {
      const msg = err.response?.data?.detail || 'Lỗi khi yêu cầu xuất kho lại!'
      messageApi.error(msg)
    }
  }

  // Permissions
  const canCreate = hasPermission('orders.create')
  const canEdit = hasPermission('orders.edit')
  const canDelete = hasPermission('orders.delete')
  const canCancel = hasPermission('orders.cancel')
  const canRequestCredit = hasPermission('finance.request_credit')
  const canApprove = hasPermission('orders.approve')
  const canReleaseFulfillment = hasPermission('orders.release_fulfillment')
  const canExportPdf = hasPermission('orders.export_pdf')
  const canExportSingleExcel = hasPermission('orders.export_single_excel')
  const canExportExcel = hasPermission('orders.export_excel')

  const canActOnPendingOrder = (record) => {
    if (user?.is_superuser) return true
    if (companySettings?.allow_delegate_approval !== false) return true
    if (record.pending_approver_id) return record.pending_approver_id === user?.id
    if (record.pending_approver_role_id) return record.pending_approver_role_id === user?.role
    return true
  }

  const handleExportOrderExcel = async (order) => {
    if (!order?.id) return
    if (!canExportSingleExcel) {
      messageApi.warning('Bạn chưa được cấp quyền "Xuất Excel đơn hàng".')
      return
    }
    setExportingExcel(true)
    const msgKey = `export-order-${order.id}`
    messageApi.open({ key: msgKey, type: 'loading', content: `Đang tạo file Excel đơn ${order.order_number || ''}...`, duration: 0 })
    try {
      await downloadExcelFile(`/orders/orders/${order.id}/export-excel/`, {
        fallbackFilename: `${order.order_number || `DonHang_${order.id}`}.xlsx`,
      })
      messageApi.open({ key: msgKey, type: 'success', content: 'Đã xuất file Excel đơn hàng!', duration: 2.5 })
    } catch (err) {
      messageApi.open({ key: msgKey, type: 'error', content: err.message, duration: 4 })
    } finally {
      setExportingExcel(false)
    }
  }

  const doExportAccountingExcel = async () => {
    setExportingExcel(true)
    const msgKey = 'export-accounting-orders'
    const countLabel = selectedRowKeys.length > 0 ? `${selectedRowKeys.length} đơn đã chọn` : 'theo bộ lọc hiện tại'
    messageApi.open({ key: msgKey, type: 'loading', content: `Đang xuất bảng kê Excel (${countLabel})...`, duration: 0 })
    try {
      const params = { include_details: 1 }
      if (selectedRowKeys.length > 0) {
        params.ids = selectedRowKeys.join(',')
      } else {
        if (statusFilter) params.status = statusFilter
        if (financialFilter) params.financial_status = financialFilter
        if (paymentTargetFilter) params.payment_target = paymentTargetFilter
        if (exportFilter) params.export_status = exportFilter
        if (salesFilter) params.created_by = salesFilter
        if (searchQuery) params.search = searchQuery
      }
      await downloadExcelFile('/orders/orders/export-accounting-excel/', {
        params,
        fallbackFilename: `BangKe_DonHang_${dayjs().format('YYYYMMDD')}.xlsx`,
      })
      messageApi.open({ key: msgKey, type: 'success', content: 'Đã xuất file Excel thành công!', duration: 2.5 })
    } catch (err) {
      messageApi.open({ key: msgKey, type: 'error', content: err.message, duration: 4 })
    } finally {
      setExportingExcel(false)
    }
  }

  const handleExportAccountingExcel = () => {
    if (selectedRowKeys.length > 0) {
      doExportAccountingExcel()
      return
    }
    if (!totalCount) {
      messageApi.warning('Không có đơn hàng nào để xuất Excel.')
      return
    }
    Modal.confirm({
      title: 'Chưa tích chọn đơn hàng nào',
      icon: <ExclamationCircleOutlined style={{ color: '#d97706' }} />,
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.6 }}>
          Bạn chưa tích chọn đơn hàng nào trong danh sách. Bạn muốn đóng hộp thoại để chọn từng đơn, hay xuất toàn bộ{' '}
          <strong>{totalCount} đơn hàng</strong> theo bộ lọc hiện tại?
        </div>
      ),
      okText: `Xuất tất cả (${totalCount} đơn)`,
      cancelText: 'Đóng để chọn đơn',
      onOk: doExportAccountingExcel,
    })
  }

  // ── Fetch data ────────────────────────────────────────────────────────
  const fetchOrders = useCallback(async (page = 1) => {
    setLoading(true)
    try {
      const params = {
        page: page,
        page_size: pageSize
      }
      if (statusFilter) params.status = statusFilter
      if (financialFilter) params.financial_status = financialFilter
      if (paymentTargetFilter) params.payment_target = paymentTargetFilter
      if (exportFilter) params.export_status = exportFilter
      if (salesFilter) params.created_by = salesFilter
      if (searchQuery) params.search = searchQuery
      
      const res = await api.get('/orders/orders/', { params })
      const data = res.data?.results ?? (Array.isArray(res.data) ? res.data : [])
      
      setTotalCount(res.data.count || data.length || 0)
      if (res.data.stats) {
        setStats(res.data.stats)
      }
      
      setOrders(data)
      setCurrentPage(page)
    } catch {
      messageApi.error('Không thể tải danh sách đơn hàng.')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, financialFilter, paymentTargetFilter, exportFilter, salesFilter, searchQuery, pageSize, messageApi])

  const fetchCustomersAndProducts = useCallback(async () => {
    await Promise.resolve()
    try {
      const [custRes, prodRes, tmplRes, myCompTmplRes, factoryRes, usersRes] = await Promise.all([
        api.get('/crm/customers/', { params: { page_size: 25 } }).catch(() => ({ data: [] })),
        api.get('/inventory/products/', { params: { page_size: 10000 } }).catch(() => ({ data: [] })),
        api.get('/sales/quotation-templates/active/').catch(() => ({ data: [] })),
        api.get('/sales/quotation-templates/my-company-template/').catch(() => ({ data: null })),
        api.get('/production/factories/', { params: { page_size: 10000 } }).catch(() => ({ data: [] })),
        api.get('/users/users/', { params: { page_size: 10000, is_sales: true } }).catch(() => ({ data: [] })),
      ])
      const custData = Array.isArray(custRes.data) ? custRes.data : custRes.data?.results ?? []
      if (injectedCustomerRef.current && !custData.find(c => c.id === injectedCustomerRef.current.id)) {
        custData.unshift(injectedCustomerRef.current);
      }
      const prodData = Array.isArray(prodRes.data) ? prodRes.data : prodRes.data?.results ?? []
      const factoryData = Array.isArray(factoryRes.data) ? factoryRes.data : factoryRes.data?.results ?? []
      const usersData = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.results ?? []
      setCustomers(custData)
      setProducts(prodData)
      setFactories(factoryData)
      setSalesUsers(usersData)
      setTemplates(tmplRes.data || [])
      if (myCompTmplRes?.data) {
        setCompanyTemplate(myCompTmplRes.data)
      } else {
        setCompanyTemplate((tmplRes.data || []).find(t => t.is_default) || null)
      }
    } catch {
      // ignore silently
    }
  }, [])

  useEffect(() => {
    fetchOrders()
  }, [fetchOrders])

  const getEffectiveTemplate = (order) => {
    if (order?.custom_data?.template_snapshot?.code) {
      return order.custom_data.template_snapshot
    }
    if (order?.quotation_detail?.custom_data?.template_snapshot?.code) {
      return order.quotation_detail.custom_data.template_snapshot
    }
    if (companyTemplate) {
      return companyTemplate
    }
    const defaultSys = templates.find((t) => t.is_default)
    return defaultSys || null
  }

  const handlePrintOrPDF = () => {
    if (!selectedOrder) return
    if (!canExportPdf) {
      messageApi.warning('Bạn chưa được cấp quyền "Xuất PDF đơn hàng".')
      return
    }
    const contentEl = document.querySelector('.printable-quotation-content')
    const dNum = selectedOrder.order_number || 'Don_Hang'

    if (!contentEl) {
      const oldTitle = document.title
      document.title = dNum
      window.print()
      document.title = oldTitle
      return
    }

    const effectiveTmpl = getEffectiveTemplate(selectedOrder)
    const isLand = effectiveTmpl?.layout_config?.paper_orientation === 'landscape' || effectiveTmpl?.code === 'production_landscape_a4'

    const styleTags = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((el) => el.outerHTML)
      .join('\n')

    const printWin = window.open('', '_blank', 'width=1180,height=850')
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
          @media print {
            body, html, .printable-quotation-content {
              display: block !important;
              visibility: visible !important;
              opacity: 1 !important;
            }
          }
          @page {
            size: ${isLand ? 'landscape' : 'portrait'};
            margin: 8mm;
          }
          * { box-sizing: border-box; }
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            color: #0f172a !important;
            font-family: Inter, ui-sans-serif, system-ui, Arial, sans-serif !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .printable-quotation-content {
            width: 100% !important;
            min-width: 1024px !important;
            max-width: none !important;
            height: auto !important;
            overflow: visible !important;
            margin: 0 auto !important;
            padding: 0 !important;
          }
          @media print {
            .print-row-nowrap {
               flex-wrap: nowrap !important;
            }
            .print-row-nowrap > .ant-col {
               flex: 1 1 50% !important;
               max-width: 50% !important;
            }
          }
        </style>
      </head>
      <body>
        ${contentEl.outerHTML}
        <script>
          setTimeout(() => {
            window.print();
            window.close();
          }, 500);
        </script>
      </body>
      </html>
    `)
    printWin.document.close()
  }



  useEffect(() => {
    fetchCustomersAndProducts()
  }, [fetchCustomersAndProducts])

  // ── Filtered list ─────────────────────────────────────────────────────
  const filteredOrders = orders

  // ── Stats (Server-side) ───────────────────────────────────────────────
  const totalPending = stats.total_pending || 0
  const totalApproved = stats.total_approved || 0
  const totalCompleted = stats.total_completed || 0
  const totalRevenue = stats.total_revenue || 0

  // ── Handlers for modal form items ─────────────────────────────────────
  const handleAddLine = () => {
    setFormItems((prev) => [
      ...prev,
      {
        key: `line-${prev.length + 1}-${Math.random()}`,
        product: null,
        width: 0,
        height: 0,
        quantity: 1,
        unit_price: 0,
        discount_percent: 0,
      },
    ])
  }

  const handleRemoveLine = (index) => {
    if (formItems.length === 1) return
    setFormItems((prev) => prev.filter((_, idx) => idx !== index))
  }

  const handleLineChange = (index, field, value) => {
    setFormItems((prev) => {
      const updated = [...prev]
      const oldItem = prev[index]
      
      const matches = (item1, item2) => {
        if (item1.product && item2.product) return item1.product === item2.product;
        if (!item1.product && !item2.product) return item1.product_name === item2.product_name && (!!item1.product_name || item1.custom_data?.is_custom_size !== undefined || item1.custom_data?.is_child || item2.custom_data?.is_custom_size !== undefined || item2.custom_data?.is_child);
        return false;
      };

      let groupSize = 1;
      const isRoot = index === 0 || !matches(prev[index - 1], oldItem);
      if (isRoot) {
        for (let i = index + 1; i < prev.length; i++) {
          if (matches(prev[i], oldItem)) {
            groupSize++;
          } else {
            break;
          }
        }
      }

      const updateItem = (idx, isChild) => {
        const currentItem = { ...updated[idx], [field]: value }
        if (field === 'product') {
          const prod = products.find((p) => p.id === value)
          if (prod) {
            if (!isChild || !currentItem.custom_data?.is_custom_size) {
              currentItem.unit_price = Number(prod.price || prod.cost_price || 0)
              currentItem.unit = prod.unit || 'cái'
            }
            currentItem.product_name = prod.name || ''
            currentItem.product_image = prod.image_url || prod.image || ''
          }
        }
        if (field === 'symbol') {
          currentItem.symbol = value
          currentItem.custom_data = { ...(currentItem.custom_data || {}), symbol: value }
        }
        updated[idx] = currentItem
      };

      updateItem(index, false);
      
      if (groupSize > 1 && (field === 'product' || field === 'product_name' || field === 'product_image')) {
        for (let i = index + 1; i < index + groupSize; i++) {
          updateItem(i, true);
        }
      }

      return updated
    })
  }



  const computeLineTotal = (item, templateOverride) => {
    if (item.quantity === null || item.quantity === '' || item.quantity === undefined ||
        item.unit_price === null || item.unit_price === '' || item.unit_price === undefined) {
      return null;
    }
    const qty = Number(item.quantity)
    const price = Number(item.unit_price)
    const discount = Number(item.discount_percent || 0)
    const tmpl = templateOverride || companyTemplate
    const tmplCode = tmpl?.code || 'STANDARD'
    const isLandscape = tmplCode === 'production_landscape_a4' || tmpl?.layout_config?.paper_orientation === 'landscape'
    if (isLandscape) {
      return Number((qty * price * (1 - discount / 100)).toFixed(0))
    }
    const unit = (item.unit || item.custom_data?.unit || '').toLowerCase();
    const isAreaUnit = unit === 'm²' || unit === 'm2' || unit === 'mét vuông';
    const area = Number(item.area || 0);

    if (isAreaUnit && area > 0) {
      return Number((area * qty * price * (1 - discount / 100)).toFixed(0));
    }
    
    return Number((qty * price * (1 - discount / 100)).toFixed(0));
  }

  const computeServiceLineTotal = (item) => {
    const qty = Number(item.quantity || 1)
    const price = Number(item.unit_price || 0)
    const discount = Number(item.discount_percent || 0)
    return Number((qty * price * (1 - discount / 100)).toFixed(0))
  }

  const computeRowSpan = (data, index, field = 'product') => {
    const currentItem = data[index];
    if (!currentItem) return 1;

    if (field === 'product') {
      // For custom items (no product ID), walk back to find the "parent" non-accessory row.
      // Accessories (is_custom_size=true) belong to the same group as their parent.
      const getCustomRoot = (idx) => {
        if (data[idx]?.custom_data?.is_custom_size !== true) return data[idx];
        for (let k = idx - 1; k >= 0; k--) {
          if (data[k]?.custom_data?.is_custom_size !== true) return data[k];
        }
        return data[idx];
      };

      const sameGroup = (i, j) => {
        const p1 = getCustomRoot(i);
        const p2 = getCustomRoot(j);
        if (!p1 || !p2) return false;
        if (p1.product && p2.product) return p1.product === p2.product;
        if (!p1.product && !p2.product) return p1.product_name === p2.product_name;
        return false;
      };

      if (index > 0 && sameGroup(index - 1, index)) return 0;
      let count = 1;
      for (let i = index + 1; i < data.length; i++) {
        if (sameGroup(index, i)) count++;
        else break;
      }
      return count;
    }

    // Non-product fields: simple equality
    if (index > 0 && data[index - 1][field] === currentItem[field]) return 0;
    let count = 1;
    for (let i = index + 1; i < data.length; i++) {
      if (data[i][field] === currentItem[field]) count++;
      else break;
    }
    return count;
  }

  const handleAddSameProduct = (index, actionConfig = null) => {
    setFormItems((prev) => {
      const currentItem = prev[index]
      if (!currentItem) return prev
      
      const isCustomSize = actionConfig?.mergeColumns?.length > 0;
      const mergeColumns = actionConfig?.mergeColumns || [];

      const newItem = {
        key: Date.now(),
        product: currentItem.product,
        product_name: currentItem.product_name,
        product_image: currentItem.product_image,
        unit: isCustomSize ? '' : (currentItem.unit || 'cái'),
        unit_price: isCustomSize ? null : (currentItem.unit_price || 0),
        quantity: isCustomSize ? null : 1,
        width: isCustomSize ? null : 0,
        height: isCustomSize ? null : 0,
        length: isCustomSize ? null : 0,
        thickness: isCustomSize ? null : 0,
        area: isCustomSize ? null : 0,
        spec: isCustomSize ? '' : (currentItem.spec || ''),
        note: '',
        symbol: '',
        custom_data: { 
          ...(currentItem.custom_data || {}), 
          symbol: '', 
          is_custom_size: isCustomSize, 
          custom_size_text: '',
          merge_columns: mergeColumns
        },
        discount_percent: currentItem.discount_percent || 0,
      }
      // Find end of current group using root-based logic (same as computeRowSpan)
      const getCustomRootInPrev = (arr, idx) => {
        if (arr[idx]?.custom_data?.is_custom_size !== true) return arr[idx];
        for (let k = idx - 1; k >= 0; k--) {
          if (arr[k]?.custom_data?.is_custom_size !== true) return arr[k];
        }
        return arr[idx];
      };
      const sameGroupInPrev = (arr, i, j) => {
        const p1 = getCustomRootInPrev(arr, i);
        const p2 = getCustomRootInPrev(arr, j);
        if (!p1 || !p2) return false;
        if (p1.product && p2.product) return p1.product === p2.product;
        if (!p1.product && !p2.product) return p1.product_name === p2.product_name;
        return false;
      };
      let rowSpan = 1;
      for (let i = index + 1; i < prev.length; i++) {
        if (sameGroupInPrev(prev, i, i - 1)) {
          rowSpan++;
        } else {
          break;
        }
      }
      const insertIndex = index + rowSpan;
      const updated = [...prev]
      updated.splice(insertIndex, 0, newItem)
      return updated
    })
  }

  const getItemColumns = () => {
    const et = getEffectiveTemplate(editingOrder)
    const tmplCode = et?.code || 'STANDARD'
    const isLandscape = tmplCode === 'production_landscape_a4' || et?.layout_config?.paper_orientation === 'landscape'
    
    const productBlock = et?.layout_config?.blocks?.find(b => b.type === 'product_table');
    
    const assignProductImage = (matchedProduct, currentCustomData, sourceColId) => {
      if (!matchedProduct || (!matchedProduct.image_url && !matchedProduct.image)) return currentCustomData;
      const img = matchedProduct.image_url || matchedProduct.image;
      
      const colsToCheck = [];
      const addCols = (cols) => {
        for (const c of cols) {
          if (typeof c === 'object') {
            colsToCheck.push(c);
            if (c.children) addCols(c.children);
          }
        }
      };
      addCols(productBlock?.props?.columns || []);
      
      // Columns that handle images via their own mechanism (product_image), not via custom_data
      const excludeFromFallback = ['name', 'action'];
      
      // 1. Try source column first
      const sourceCol = colsToCheck.find(c => c.id === sourceColId);
      if (sourceCol?.allowImageUpload && !excludeFromFallback.includes(sourceColId)) {
        const key = sourceColId === 'note' ? 'note_image' : `img_${sourceColId}`;
        return { ...currentCustomData, [key]: img };
      }
      
      // 2. Try any other column that allows image upload (skip name/action)
      const fallbackCol = colsToCheck.find(c => c.allowImageUpload && !excludeFromFallback.includes(c.id));
      if (fallbackCol) {
        const key = fallbackCol.id === 'note' ? 'note_image' : `img_${fallbackCol.id}`;
        return { ...currentCustomData, [key]: img };
      }
      
      return currentCustomData;
    };
    const serviceBlock = et?.layout_config?.blocks?.find(b => b.type === 'service_table');
    
    // Only enable image features if explicitly configured in template (default: off)
    const hasTemplate = !!et?.layout_config;
    const nameColCfg = hasTemplate
      ? (productBlock?.props?.columns || []).find(c => (typeof c === 'object' ? c.id : c) === 'name')
      : null;
    const noteColCfg = hasTemplate
      ? (productBlock?.props?.columns || []).find(c => (typeof c === 'object' ? c.id : c) === 'note')
      : null;
    const specColCfg = hasTemplate
      ? (productBlock?.props?.columns || []).find(c => (typeof c === 'object' ? c.id : c) === 'spec')
      : null;
    const nameAllowedCategories = (nameColCfg && typeof nameColCfg === 'object') ? nameColCfg.allowedCategories : null;
    const hasCategoryFilter = nameAllowedCategories && nameAllowedCategories.length > 0;
    
    const noteAllowedCategories = (noteColCfg && typeof noteColCfg === 'object') ? (noteColCfg.allowedCategories || []) : [];
    const hasNoteCategoryFilter = noteAllowedCategories && noteAllowedCategories.length > 0;
    
    // enableProductSuggest: "Bật tính năng Ghi nhớ / Lưu mẫu chữ" - independent of category filter
    // If nameColCfg not found (old template), default to true
    const enableProductSuggest = nameColCfg && typeof nameColCfg === 'object' ? nameColCfg.enableTemplate !== false : true;
    // Priority for name column:
    //  1. hasCategoryFilter → AutoComplete filtered by selected categories
    //  2. enableProductSuggest (no filter) → CustomInfoInput with template/save feature
    //  3. neither → plain CustomInfoInput

    let mainProductOptions = [];
    if (hasCategoryFilter) {
      mainProductOptions = products.filter(p => p.product_type !== 'service' && nameAllowedCategories.includes(p.category_name));
    }
    const mainProductGroupedOptions = groupProducts(mainProductOptions, true);
    const showProductAutoComplete = hasCategoryFilter;

    const enableProductImage = hasTemplate
      ? (nameColCfg && typeof nameColCfg === 'object' && 'allowImageUpload' in nameColCfg ? nameColCfg.allowImageUpload === true : productBlock?.props?.enableProductImage !== false)
      : false;
    const enableProductName = productBlock?.props?.enableProductName !== false;
    const enableProductDescription = productBlock?.props?.enableProductDescription !== false;
    const enableNoteImage = hasTemplate
      ? (productBlock?.props?.columns?.find(c => (typeof c === 'object' ? c.id : c) === 'note')?.allowImageUpload === true)
      : false;
    const useComplexDimensions = productBlock?.props?.useComplexDimensions !== false;
    const enableServiceImage = hasTemplate
      ? serviceBlock?.props?.enableProductImage !== false
      : false;
    const enableServiceName = serviceBlock?.props?.enableProductName !== false;

    const dimCol = productBlock?.props?.columns?.find(c => (typeof c === 'object' ? c.id : c) === 'dimensions');
    const dimensionFieldsRaw = dimCol?.children || [];
    const dimensionFields = dimensionFieldsRaw.length > 0
      ? dimensionFieldsRaw.map(c => ({ id: c.id, label: c.title, width: 85 }))
      : [{ id: 'height', label: 'Cao', width: 85 }, { id: 'width', label: 'Rộng', width: 85 }, { id: 'thickness', label: 'Dày', width: 85 }];
    const BUILTIN_DIM = ['height', 'width', 'thickness'];
    const getDimVal = (record, field) => BUILTIN_DIM.includes(field.id) ? record[field.id] : record.custom_data?.[`dim_${field.id}`];
    const setDimVal = (idx, record, field, v) => {
      if (BUILTIN_DIM.includes(field.id)) {
        handleLineChange(idx, field.id, v !== null && v !== undefined ? Math.round(Number(v)) : 0);
      } else {
        const cd = record.custom_data || {};
        handleLineChange(idx, 'custom_data', { ...cd, [`dim_${field.id}`]: v });
      }
    };

    const dimensionColumnGroup = useComplexDimensions ? [{
      title: 'KÍCH THƯỚC Ô CHỜ (mm)',
      key: 'dimensions',
      children: dimensionFields.map((field, fi) => ({
        title: field.label,
        dataIndex: field.id,
        key: field.id,
        width: field.width || 85,
        align: 'center',
        render: (val, record, idx) => {
          if (record.custom_data?.is_custom_size) {
            if (fi === 0) {
              return {
                children: <CustomInfoInput placeholder="Thêm thông tin..." style={{ textAlign: 'left' }} value={record.custom_data?.custom_size_text || ''} onChange={(val) => {
                  const currentData = record.custom_data || {};
                  handleLineChange(idx, 'custom_data', { ...currentData, custom_size_text: val });
                }} />,
                props: { colSpan: dimensionFields.length }
              };
            }
            return { children: null, props: { colSpan: 0 } };
          }
          const fieldVal = getDimVal(record, field);
          return {
            children: (
              <InputNumber
                min={0}
                step={1}
                precision={0}
                style={{ width: '100%', textAlign: 'center' }}
                value={fieldVal !== undefined && fieldVal !== null && fieldVal !== '' ? Math.round(Number(fieldVal)) : undefined}
                onChange={(v) => setDimVal(idx, record, field, v)}
                placeholder="0"
              />
            ),
            props: { colSpan: 1 }
          };
        },
      })),
    }] : [{
      title: 'KÍCH THƯỚC',
      dataIndex: 'dimensions',
      key: 'dimensions',
      width: 150,
      render: (val, record, idx) => {
        const currentData = record.custom_data || {};
        let initialText = currentData.custom_size_text || '';
        if (!initialText && !currentData.is_custom_size) {
          const parts = [];
          if (record.height) parts.push(record.height);
          if (record.width) parts.push(record.width);
          if (record.thickness) parts.push(record.thickness);
          initialText = parts.join(' x ');
        }
        return (
          <CustomInfoInput placeholder="Thêm thông tin..." style={{ textAlign: 'center' }} value={initialText} onChange={(val) => {
            handleLineChange(idx, 'custom_data', { ...currentData, custom_size_text: val, is_custom_size: true });
          }} />
        );
      }
    }];

    let baseCols = [];

    if (isLandscape) {
      baseCols = [
        {
          title: 'STT',
          key: 'stt',
          width: 70,
          align: 'center',
          render: (_, __, idx) => (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <DragHandle />
              <span>{idx + 1}</span>
            </div>
          ),
        },
        {
          title: 'MẪU CỬA / SẢN PHẨM',
          dataIndex: 'product',
          key: 'product',
          width: 260,
          render: (val, record, idx) => {
            const prodObj = products.find((p) => p.id === val)
            const imgUrl = getSafeMediaUrl(record.product_image || (prodObj ? (prodObj.image_url || prodObj.image) : null))
            const rowSpan = computeRowSpan(formItems, idx, 'product')
            return {
              children: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
                    {enableProductImage && imgUrl && (
                      <div style={{ position: 'relative', flexShrink: 0, width: 32, height: 32 }}>
                        <Image src={imgUrl} style={{ width: 32, height: 32, borderRadius: 4, objectFit: 'cover', border: '1px solid #cbd5e1' }} />
                        {record.product_image && (
                          <CloseCircleOutlined 
                            style={{ position: 'absolute', top: -6, right: -6, color: '#ef4444', cursor: 'pointer', background: '#fff', borderRadius: '50%', fontSize: 12 }} 
                            onClick={(e) => {
                               e.stopPropagation();
                               handleLineChange(idx, 'product_image', null);
                            }} 
                          />
                        )}
                      </div>
                    )}
                    {showProductAutoComplete ? (
                      <AutoComplete
                        style={{ flex: 1, minWidth: 150 }}
                        value={record.product_name || (prodObj ? prodObj.name : undefined)}
                        onChange={(v) => {
                          const matched = products.find(p => p.name === v && p.product_type !== 'service');
                          setFormItems(prev => {
                            const updated = [...prev];
                            const item = { ...updated[idx] };
                            if (matched) {
                              item.product = matched.id;
                              item.product_name = matched.name;
                              item.product_image = matched.image_url || matched.image || '';
                              item.unit = item.unit || matched.unit || 'cái';
                              item.unit_price = item.unit_price || Number(matched.price || matched.cost_price || 0);
                              item.spec = '';
                            } else {
                              item.product = null;
                              item.product_name = v;
                              item.product_image = '';
                            }
                            updated[idx] = item;
                            // sync children in same group
                            for (let i = idx + 1; i < prev.length; i++) {
                              const ni = prev[i];
                              const sameGroup = (() => {
                                const p1 = ni.custom_data?.is_custom_size === true ? prev[idx] : ni;
                                const p2 = prev[idx];
                                if (p1.product && p2.product) return p1.product === p2.product;
                                if (!p1.product && !p2.product) return p1.product_name === p2.product_name;
                                return false;
                              })();
                              if (!sameGroup) break;
                              updated[i] = { ...updated[i], product: item.product, product_name: item.product_name, product_image: item.product_image };
                            }
                            return updated;
                          });
                        }}
                        options={mainProductGroupedOptions}
                        filterOption={(inputValue, option) => (option?.value || '').toUpperCase().includes(inputValue.toUpperCase())}
                        placeholder="Chọn hoặc nhập mẫu cửa..."
                      />
                    ) : (
                      <CustomInfoInput
                        enableTemplate={enableProductSuggest}
                        style={{ flex: 1, minWidth: 150 }}
                        value={record.product_name || (prodObj ? prodObj.name : undefined)}
                        onChange={(v) => {
                          handleLineChange(idx, 'product', null);
                          handleLineChange(idx, 'product_name', v);
                        }}
                        placeholder="Nhập mẫu cửa..."
                      />
                    )}
                    {enableProductImage && (
                      <div style={{ position: 'relative', display: 'inline-block' }}>
      <Button icon={<CameraOutlined />} size="small" type="dashed" title="Tải ảnh lên"  />
      <input 
        type="file" 
        accept="image/*" 
        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          
                          const key = `upload-prod-${idx}`;
                          messageApi.open({ key, type: 'loading', content: 'Đang tải ảnh lên...', duration: 0 });
                          try {
                            const formData = new FormData();
                            formData.append('image', file);
                            const res = await api.postForm('/sales/quotations/upload-item-image/', formData);
                            handleLineChange(idx, 'product_image', res.data.url);
                            messageApi.open({ key, type: 'success', content: 'Đã tải ảnh thành công!', duration: 2 });
                            
                          } catch (e) {
                            const errDetail = e.response?.data?.error || "Vui lòng thử lại";
                            messageApi.open({ key, type: 'error', content: `Tải ảnh thất bại: ${errDetail}`, duration: 3 });
                            
                          }
                        
          e.target.value = '';
        }}
      />
    </div>
                    )}
                  </div>
                  {(val || record.product_name) && (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#f8fafc', padding: 10, borderRadius: 8, border: '1px solid #e2e8f0', gap: 6 }}>
                      {enableProductImage && (
                        imgUrl ? (
                          <img src={imgUrl} alt="product" style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }} />
                        ) : (
                          <div style={{ width: 80, height: 80, background: '#e2e8f0', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#64748b' }}>Không có ảnh</div>
                        )
                      )}
                      {enableProductName && (
                        <Text strong style={{ fontSize: 13, textAlign: 'left', color: '#0f172a', lineHeight: 1.3 }}>
                          {record.product_name || (prodObj ? prodObj.name : '')}
                        </Text>
                      )}
                    {enableProductDescription && (
                      !record.product ? (
                        <DebouncedTextArea 
                          size="small"
                          placeholder="Mô tả sản phẩm (tùy chọn)..."
                          autoSize={{ minRows: 1, maxRows: 3 }}
                          value={record.spec || ''}
                          onChange={(e) => handleLineChange(idx, 'spec', e.target.value)}
                          style={{ fontSize: 11.5, textAlign: 'left', marginTop: 4 }}
                        />
                      ) : (
                        (record.spec || (prodObj && prodObj.description)) && (
                          <div style={{ fontSize: 11.5, color: '#475569', textAlign: 'left', lineHeight: 1.4, fontStyle: 'italic', whiteSpace: 'pre-wrap', marginTop: 4, display: 'inline-block', maxWidth: '100%' }}>
                            {record.spec || (prodObj && prodObj.description)}
                          </div>
                        )
                      )
                    )}
                      {(productBlock?.props?.actionButtons || [
                        { id: 'btn_add_dim', label: 'Thêm kích thước', mergeColumns: [] },
                        { id: 'btn_add_merged', label: 'Thêm gộp kích thước', mergeColumns: ['height', 'width', 'thickness'] }
                      ]).map((btn, bidx) => (
                        <Button
                          key={btn.id || bidx}
                          type="dashed" size="small" icon={<PlusOutlined />}
                          onClick={() => handleAddSameProduct(idx, btn)}
                          style={{ marginTop: 4, borderColor: btn.mergeColumns?.length ? '#059669' : '#2563eb', color: btn.mergeColumns?.length ? '#059669' : '#2563eb', width: '100%' }}
                          title={btn.mergeColumns?.length ? "Thêm dòng phụ và gộp ô" : "Thêm dòng phụ"}
                        >
                          {btn.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              ),
              props: { rowSpan },
            }
          },
        },
        ...dimensionColumnGroup,
        {
          title: 'KÝ HIỆU',
          dataIndex: 'symbol',
          width: 100,
          align: 'center',
          render: (val, record, idx) => (
            <CustomInfoInput
              templateKey="symbol"
              style={{ textAlign: 'center', fontWeight: 600, color: '#2563eb' }}
              placeholder="VD: D1.1"
              value={record.symbol !== undefined ? record.symbol : (record.custom_data?.symbol ?? '')}
              onChange={(v) => handleLineChange(idx, 'symbol', v)}
            />
          ),
        },
        {
          title: 'GHI CHÚ KỸ THUẬT',
          dataIndex: 'note',
          width: 170,
          render: (val, record, idx) => (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 0' }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {enableNoteImage && record.custom_data?.note_image && (
                  <div style={{ position: 'relative', flexShrink: 0, width: 32, height: 32 }}>
                    <Image src={getSafeMediaUrl(record.custom_data.note_image)} alt="note" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                    <CloseCircleOutlined 
                      style={{ position: 'absolute', top: -6, right: -6, color: '#ef4444', cursor: 'pointer', background: '#fff', borderRadius: '50%', fontSize: 12 }} 
                      onClick={(e) => {
                        e.stopPropagation();
                        const currentData = record.custom_data || {};
                        handleLineChange(idx, 'custom_data', { ...currentData, note_image: null });
                      }} 
                    />
                  </div>
                )}
                {
                  hasNoteCategoryFilter ? (
                    <AutoComplete
                      style={{ textAlign: 'center', width: '100%' }}
                      placeholder="Khóa, bản lề, kính..."
                      value={val || ''}
                      onChange={(v) => {
                        handleLineChange(idx, 'note', v);
                        const matched = products.find(p => p.name === v);
                        if (matched) {
                          const cd = record.custom_data || {};
                          const updatedCd = assignProductImage(matched, cd, 'note');
                          handleLineChange(idx, 'custom_data', updatedCd);
                        }
                      }}
                      options={groupProducts(products.filter(p => noteAllowedCategories.includes(p.category_name)), false)}
                      filterOption={(inputValue, option) => (option?.value || '').toUpperCase().includes(inputValue.toUpperCase())}
                    />
                  ) : (
                    <CustomInfoInput templateKey="note" style={{ textAlign: 'center' }} placeholder="Khóa, bản lề, kính..." value={val || ''} onChange={(v) => handleLineChange(idx, 'note', v)} enableTemplate={noteColCfg?.enableTemplate !== false} />
                  )
                }
                {enableNoteImage && (
                  <div style={{ position: 'relative', display: 'inline-block' }}>
      <Button icon={<CameraOutlined />} size="small" type={record.custom_data?.note_image ? "primary" : "dashed"} title="Tải ảnh lên"  />
      <input 
        type="file" 
        accept="image/*" 
        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          
                      const key = `upload-note-${idx}`;
                      messageApi.open({ key, type: 'loading', content: 'Đang tải ảnh lên...', duration: 0 });
                      try {
                        const formData = new FormData();
                        formData.append('image', file);
                        const res = await api.postForm('/sales/quotations/upload-item-image/', formData);
                        const currentData = record.custom_data || {};
                        handleLineChange(idx, 'custom_data', { ...currentData, note_image: res.data.url });
                        messageApi.open({ key, type: 'success', content: 'Đã tải ảnh ghi chú!', duration: 2 });
                        
                      } catch (e) {
                        messageApi.open({ key, type: 'error', content: 'Tải ảnh thất bại', duration: 3 });
                        
                      }
                    
          e.target.value = '';
        }}
      />
    </div>
                )}
              </div>
            </div>
          ),
        },
        {
          title: 'SL',
          dataIndex: 'quantity',
          width: 70,
          align: 'center',
          render: (val, record, idx) => <DebouncedInputNumber style={{ width: '100%', textAlign: 'center' }} value={val} onChange={(v) => handleLineChange(idx, 'quantity', v)} />,
        },
        {
          title: 'ĐVT',
          dataIndex: 'unit',
          width: 70,
          align: 'center',
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center' }} value={val !== undefined && val !== null && val !== '' ? val : (record.custom_data?.unit || 'bộ')} onChange={(e) => handleLineChange(idx, 'unit', e.target.value)} />,
        },
        {
          title: 'ĐƠN GIÁ/BỘ',
          dataIndex: 'unit_price',
          width: 130,
          align: 'right',
          render: (val, record, idx) => <DebouncedInputNumber min={0} step={1000} style={{ width: '100%' }} formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(v) => v.replace(/\$\s?|(,*)/g, '')} value={val} onChange={(v) => handleLineChange(idx, 'unit_price', v)} />,
        },
        {
          title: 'TỔNG TIỀN',
          key: 'total',
          width: 130,
          align: 'right',
          render: (_, record) => {
            const total = computeLineTotal(record)
            return <Text strong style={{ color: '#16a34a', fontSize: 14 }}>{total !== null ? `${total.toLocaleString('vi-VN')} đ` : ''}</Text>
          },
        },
        {
          title: '',
          key: 'action',
          width: 70,
          render: (_, __, idx) => (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
              <DragHandle />
              {formItems.length > 1 && (
                <Tooltip title="Xoá dòng">
                  <Button type="text" danger shape="circle" icon={<DeleteOutlined />} onClick={() => handleRemoveLine(idx)} />
                </Tooltip>
              )}
            </div>
          ),
        },
      ]
    } else {
      baseCols = [
        {
          title: 'Sản phẩm / Dịch vụ',
        dataIndex: 'product',
        key: 'product',
        width: 220,
        render: (val, record, idx) => {
          const prodObj = products.find((p) => p.id === val);
          const imgUrl = getSafeMediaUrl(record.product_image || (prodObj ? (prodObj.image_url || prodObj.image) : null));
          const rowSpan = computeRowSpan(formItems, idx, 'product');
          if (rowSpan === 0) return { children: null, props: { rowSpan: 0 } };

          return {
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
                  {enableProductImage && imgUrl && (
                    <div style={{ position: 'relative', flexShrink: 0, width: 32, height: 32 }}>
                      <Image src={imgUrl} style={{ width: 32, height: 32, borderRadius: 4, objectFit: 'cover', border: '1px solid #cbd5e1' }} />
                      {record.product_image && (
                        <CloseCircleOutlined 
                          style={{ position: 'absolute', top: -6, right: -6, color: '#ef4444', cursor: 'pointer', background: '#fff', borderRadius: '50%', fontSize: 12 }} 
                          onClick={(e) => {
                             e.stopPropagation();
                             handleLineChange(idx, 'product_image', null);
                          }} 
                        />
                      )}
                    </div>
                  )}
                  {showProductAutoComplete ? (
                    <AutoComplete
                      style={{ flex: 1, minWidth: 150 }}
                      value={record.product_name || (prodObj ? prodObj.name : undefined)}
                      onChange={(v) => {
                        const matched = products.find(p => p.name === v && p.product_type !== 'service');
                        setFormItems(prev => {
                          const updated = [...prev];
                          const item = { ...updated[idx] };
                          if (matched) {
                            item.product = matched.id;
                            item.product_name = matched.name;
                            item.product_image = matched.image_url || matched.image || '';
                            item.unit = item.unit || matched.unit || 'cái';
                            item.unit_price = item.unit_price || Number(matched.price || matched.cost_price || 0);
                            item.spec = '';
                          } else {
                            item.product = null;
                            item.product_name = v;
                            item.product_image = '';
                          }
                          updated[idx] = item;
                          // sync children in same group
                          for (let i = idx + 1; i < prev.length; i++) {
                            const ni = prev[i];
                            const sameGroup = (() => {
                              const p1 = ni.custom_data?.is_custom_size === true ? prev[idx] : ni;
                              const p2 = prev[idx];
                              if (p1.product && p2.product) return p1.product === p2.product;
                              if (!p1.product && !p2.product) return p1.product_name === p2.product_name;
                              return false;
                            })();
                            if (!sameGroup) break;
                            updated[i] = { ...updated[i], product: item.product, product_name: item.product_name, product_image: item.product_image };
                          }
                          return updated;
                        });
                      }}
                      options={mainProductGroupedOptions}
                      filterOption={(inputValue, option) => (option?.value || '').toUpperCase().includes(inputValue.toUpperCase())}
                      placeholder="Chọn hoặc nhập sản phẩm..."
                    />
                  ) : (
                    <CustomInfoInput
                      enableTemplate={enableProductSuggest}
                      style={{ flex: 1, minWidth: 150 }}
                      value={record.product_name || (prodObj ? prodObj.name : undefined)}
                      onChange={(v) => {
                        handleLineChange(idx, 'product', null);
                        handleLineChange(idx, 'product_name', v);
                      }}
                      placeholder="Nhập mẫu cửa..."
                    />
                  )}
                  {enableProductImage && (
                    <div style={{ position: 'relative', display: 'inline-block' }}>
      <Button icon={<CameraOutlined />} size="small" type="dashed" title="Tải ảnh lên"  />
      <input 
        type="file" 
        accept="image/*" 
        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          
                        const key = `upload-prod-${idx}`;
                        messageApi.open({ key, type: 'loading', content: 'Đang tải ảnh lên...', duration: 0 });
                        try {
                          const formData = new FormData();
                          formData.append('image', file);
                          const res = await api.postForm('/sales/quotations/upload-item-image/', formData);
                          handleLineChange(idx, 'product_image', res.data.url);
                          messageApi.open({ key, type: 'success', content: 'Đã tải ảnh thành công!', duration: 2 });
                          
                        } catch (e) {
                          const errDetail = e.response?.data?.error || "Vui lòng thử lại";
                          messageApi.open({ key, type: 'error', content: `Tải ảnh thất bại: ${errDetail}`, duration: 3 });
                          
                        }
                      
          e.target.value = '';
        }}
      />
    </div>
                  )}
                </div>
                {(val || record.product_name) && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#f8fafc', padding: 10, borderRadius: 8, border: '1px solid #e2e8f0', gap: 6 }}>
                    {enableProductImage && (
                      imgUrl ? (
                        <img src={imgUrl} alt="product" style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }} />
                      ) : (
                        <div style={{ width: 80, height: 80, background: '#e2e8f0', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#64748b' }}>Không có ảnh</div>
                      )
                    )}
                    {enableProductName && (
                      <Text strong style={{ fontSize: 13, textAlign: 'left', color: '#0f172a', lineHeight: 1.3 }}>
                        {record.product_name || (prodObj ? prodObj.name : '')}
                      </Text>
                    )}
                    {enableProductDescription && (
                      !record.product ? (
                        <DebouncedTextArea 
                          size="small"
                          placeholder="Mô tả sản phẩm (tùy chọn)..."
                          autoSize={{ minRows: 1, maxRows: 3 }}
                          value={record.spec || ''}
                          onChange={(e) => handleLineChange(idx, 'spec', e.target.value)}
                          style={{ fontSize: 11.5, textAlign: 'left', marginTop: 4 }}
                        />
                      ) : (
                        (record.spec || (prodObj && prodObj.description)) && (
                          <div style={{ fontSize: 11.5, color: '#475569', textAlign: 'left', lineHeight: 1.4, fontStyle: 'italic', whiteSpace: 'pre-wrap', marginTop: 4, display: 'inline-block', maxWidth: '100%' }}>
                            {record.spec || (prodObj && prodObj.description)}
                          </div>
                        )
                      )
                    )}
                    {(productBlock?.props?.actionButtons || [
                      { id: 'btn_add_dim', label: 'Thêm kích thước', mergeColumns: [] },
                      { id: 'btn_add_merged', label: 'Thêm gộp ô chờ', mergeColumns: ['height', 'width', 'thickness'] }
                    ]).map((btn, bidx) => (
                      <Button
                        key={btn.id || bidx}
                        type="dashed" size="small" icon={<PlusOutlined />}
                        onClick={() => handleAddSameProduct(idx, btn)}
                        style={{ marginTop: 4, borderColor: btn.mergeColumns?.length ? '#059669' : '#2563eb', color: btn.mergeColumns?.length ? '#059669' : '#2563eb', width: '100%' }}
                        title={btn.mergeColumns?.length ? "Thêm dòng phụ và gộp ô" : "Thêm dòng phụ"}
                      >
                        {btn.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ),
            props: { rowSpan },
          }
        },
      },
    ]

    if (tmplCode === 'CURTAIN') {
      baseCols.push(
        {
          title: 'Rộng (m)',
          dataIndex: 'width',
          width: 90,
          render: (val, record, idx) => <DebouncedInputNumber min={0} step={0.1} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'width', v)} />,
        },
        {
          title: 'Cao (m)',
          dataIndex: 'height',
          width: 90,
          render: (val, record, idx) => <DebouncedInputNumber min={0} step={0.1} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'height', v)} />,
        },
        {
          title: 'D.Tích (m²)',
          dataIndex: 'area',
          width: 90,
          render: (val, record, idx) => <DebouncedInputNumber min={0} step={0.1} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'area', v)} />,
        }
      )
    } else if (tmplCode === 'GLASS_ALUMINUM') {
      baseCols.push(
        {
          title: 'Rộng (m)',
          dataIndex: 'width',
          width: 80,
          render: (val, record, idx) => <DebouncedInputNumber min={0} step={0.1} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'width', v)} />,
        },
        {
          title: 'Cao (m)',
          dataIndex: 'height',
          width: 80,
          render: (val, record, idx) => <DebouncedInputNumber min={0} step={0.1} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'height', v)} />,
        },
        {
          title: 'Quy cách / Hệ nhôm',
          dataIndex: 'spec',
          width: 160,
          render: (val, record, idx) => <CustomInfoInput templateKey="spec" placeholder="Hệ 55, kính 10mm..." value={val || ''} onChange={(v) => handleLineChange(idx, 'spec', v)} />,
        },
        {
          title: 'Bảo hành',
          dataIndex: 'warranty',
          width: 100,
          render: (val, record, idx) => <CustomInfoInput templateKey="warranty" placeholder="5 năm..." value={val || ''} onChange={(v) => handleLineChange(idx, 'warranty', v)} />,
        }
      )
    } else if (tmplCode === 'SERVICES') {
      baseCols.push(
        {
          title: 'Phạm vi / Mô tả chi tiết',
          dataIndex: 'spec',
          width: 200,
          render: (val, record, idx) => <CustomInfoInput templateKey="spec" placeholder="Chi tiết phạm vi công việc..." value={val || ''} onChange={(v) => handleLineChange(idx, 'spec', v)} />,
        },
        {
          title: 'Thời gian bảo hành / duy trì',
          dataIndex: 'warranty',
          width: 140,
          render: (val, record, idx) => <CustomInfoInput templateKey="warranty" placeholder="12 tháng / 1 năm..." value={val || ''} onChange={(v) => handleLineChange(idx, 'warranty', v)} />,
        }
      )
    } else if (tmplCode === 'PRINTING') {
      baseCols.push(
        {
          title: 'Dài (cm)',
          dataIndex: 'length',
          width: 80,
          render: (val, record, idx) => <DebouncedInputNumber min={0} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'length', v)} />,
        },
        {
          title: 'Rộng (cm)',
          dataIndex: 'width',
          width: 80,
          render: (val, record, idx) => <DebouncedInputNumber min={0} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'width', v)} />,
        },
        {
          title: 'Cao (cm)',
          dataIndex: 'height',
          width: 80,
          render: (val, record, idx) => <DebouncedInputNumber min={0} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'height', v)} />,
        },
        {
          title: 'Chất liệu / Quy cách',
          dataIndex: 'spec',
          width: 150,
          render: (val, record, idx) => <CustomInfoInput templateKey="spec" placeholder="Giấy C250, cán mờ..." value={val || ''} onChange={(v) => handleLineChange(idx, 'spec', v)} />,
        }
      )
    } else {
      baseCols.push(
        {
          title: 'Kích thước / Ghi chú',
          dataIndex: 'note',
          width: 200,
          render: (val, record, idx) => {
            if (hasNoteCategoryFilter) {
              return (
                <AutoComplete
                  style={{ width: '100%' }}
                  placeholder="VD: 800×2000mm, màu vân gỗ..."
                  value={val || ''}
                  onChange={(v) => {
                    handleLineChange(idx, 'note', v);
                    const matched = products.find(p => p.name === v);
                    if (matched) {
                      const cd = record.custom_data || {};
                      const updatedCd = assignProductImage(matched, cd, 'note');
                      handleLineChange(idx, 'custom_data', updatedCd);
                    }
                  }}
                  options={groupProducts(products.filter(p => noteAllowedCategories.includes(p.category_name)), false)}
                  filterOption={(inputValue, option) => (option?.value || '').toUpperCase().includes(inputValue.toUpperCase())}
                />
              );
            }
            return (
              <CustomInfoInput templateKey="note"
                placeholder="VD: 800×2000mm, màu vân gỗ, lắp đặt kèm..."
                value={val || ''}
                onChange={(v) => handleLineChange(idx, 'note', v)}
                enableTemplate={noteColCfg?.enableTemplate !== false}
              />
            );
          },
        },
        {
          title: 'ĐVT',
          dataIndex: 'unit',
          width: 75,
          align: 'center',
          render: (val, record, idx) => (
            <Input
              style={{ textAlign: 'center' }}
              value={val ?? record.custom_data?.unit ?? 'cái'}
              onChange={(e) => handleLineChange(idx, 'unit', e.target.value)}
            />
          ),
        }
      )
    }
    } // End of else block for non-landscape

    // --- Inject Custom Columns from Template ---
    const productTableBlock = et?.layout_config?.blocks?.find(b => b.type === 'product_table');
    const customColumns = (productTableBlock?.props?.columns || []).filter(col => typeof col === 'object' && (col.id.startsWith('custom_') || col.id.startsWith('group_')));

    const renderCustomCell = (colDef, val, record, idx) => {
      if (colDef.allowedCategories && colDef.allowedCategories.length > 0) {
        const filteredProducts = products.filter(p => colDef.allowedCategories.includes(p.category_name));
        const options = groupProducts(filteredProducts, false);
        return (
          <AutoComplete
            options={options}
            style={{ width: '100%', minWidth: 100 }}
            value={record.custom_data?.[colDef.id] || ''}
            onChange={(v) => {
              const newData = { ...(record.custom_data || {}) };
              newData[colDef.id] = v;
              const matched = products.find(p => p.name === v);
              const finalData = matched ? assignProductImage(matched, newData, colDef.id) : newData;
              handleLineChange(idx, 'custom_data', finalData);
            }}
            placeholder={`Chọn ${colDef.title.toLowerCase()}...`}
            filterOption={(inputValue, option) =>
              (option.value || '').toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
            }
          />
        );
      }
      return (
        <CustomInfoInput 
          placeholder={`Nhập ${colDef.title.toLowerCase()}...`}
          value={record.custom_data?.[colDef.id] || ''} 
          onChange={(v) => {
            const newData = { ...(record.custom_data || {}) };
            newData[colDef.id] = v;
            handleLineChange(idx, 'custom_data', newData);
          }} 
          enableTemplate={colDef.enableTemplate !== false}
        />
      );
    };

    if (customColumns.length > 0) {
      customColumns.forEach(col => {
        if (col.id.startsWith('group_') && col.children && col.children.length > 0) {
          baseCols.push({
            title: col.title,
            children: col.children.map(child => ({
              title: child.title,
              dataIndex: child.id,
              width: 100,
              render: (val, record, idx) => renderCustomCell(child, val, record, idx),
            }))
          });
        } else if (col.id.startsWith('custom_')) {
          baseCols.push({
            title: col.title,
            dataIndex: col.id,
            width: 140,
            render: (val, record, idx) => renderCustomCell(col, val, record, idx),
          });
        }
      });
    }

    if (!isLandscape) {
      baseCols.push(
      {
        title: 'SL',
        dataIndex: 'quantity',
        width: 70,
        render: (val, record, idx) => <DebouncedInputNumber style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'quantity', v)} />,
      },
      {
        title: 'Đơn giá (VNĐ)',
        dataIndex: 'unit_price',
        width: 130,
        render: (val, record, idx) => <DebouncedInputNumber min={0} step={1000} style={{ width: '100%' }} formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(v) => v.replace(/\$\s?|(,*)/g, '')} value={val} onChange={(v) => handleLineChange(idx, 'unit_price', v)} />,
      },
      {
        title: 'CK(%)',
        dataIndex: 'discount_percent',
        width: 70,
        render: (val, record, idx) => <DebouncedInputNumber min={0} max={100} style={{ width: '100%' }} value={val} onChange={(v) => handleLineChange(idx, 'discount_percent', v)} />,
      },
      {
        title: 'Thành tiền',
        key: 'total',
        width: 130,
        align: 'right',
        render: (_, record) => {
          const total = computeLineTotal(record)
          return <Text strong style={{ color: '#16a34a' }}>{total !== null ? `${total.toLocaleString('vi-VN')} đ` : ''}</Text>
        },
      },
      {
        title: '',
        key: 'action',
        width: 50,
        render: (_, __, idx) => formItems.length > 1 ? (
          <Tooltip title="Xoá dòng"><Button type="text" danger shape="circle" icon={<DeleteOutlined />} onClick={() => handleRemoveLine(idx)} /></Tooltip>
        ) : null,
      }
      )
    }

    // --- Sort columns based on Template config ---
    const tmplCols = (productTableBlock?.props?.columns || []).map(c => typeof c === 'object' ? c.id : c);
    
    const getColId = (col) => {
       if (col.key === 'stt') return 'stt';
       if (col.key === 'product' || col.dataIndex === 'product') return 'name';
       if (col.key === 'dimensions' || col.title === 'KÍCH THƯỚC Ô CHỜ (mm)') return 'dimensions';
       if (col.dataIndex === 'symbol') return 'symbol';
       if (col.dataIndex === 'note') return 'note';
       if (col.dataIndex === 'quantity') return 'qty';
       if (col.dataIndex === 'unit') return 'unit';
       if (col.dataIndex === 'unit_price') return 'price';
       if (col.key === 'total') return 'total';
       if (col.key === 'action') return 'action';
       return col.dataIndex || col.key || col.id;
    };

    baseCols.sort((a, b) => {
       const idA = getColId(a);
       const idB = getColId(b);
       
       if (idA === 'action') return 1;
       if (idB === 'action') return -1;
       
       const idxA = tmplCols.indexOf(idA);
       const idxB = tmplCols.indexOf(idB);
       
       if (idxA === -1 && idxB === -1) return 0;
       if (idxA === -1) return 1;
       if (idxB === -1) return -1;
       
       return idxA - idxB;
    });

    const getMergeProps = (colId, record) => {
      const merges = record?.custom_data?.merge_columns;
      const hasMerges = merges && Array.isArray(merges) && merges.length > 1;
      
      if (hasMerges) {
        const idx = merges.indexOf(colId);
        if (idx === 0) return { colSpan: merges.length, isMergedRoot: true };
        if (idx > 0) return { colSpan: 0, isMergedRoot: false };
      }
      
      if (record?.custom_data?.is_custom_size && !hasMerges) {
        const dimIds = dimensionFields.map(f => f.id);
        const idx = dimIds.indexOf(colId);
        if (idx === 0) return { colSpan: dimIds.length, isMergedRoot: true };
        if (idx > 0) return { colSpan: 0, isMergedRoot: false };
      }
      return { colSpan: 1, isMergedRoot: false };
    };

    const getColConfig = (colId) => {
      let found = null;
      for (const c of (productBlock?.props?.columns || [])) {
        if (typeof c === 'object') {
          if (c.id === colId) { found = c; break; }
          if (c.children && Array.isArray(c.children)) {
            const child = c.children.find(ch => ch.id === colId);
            if (child) { found = child; break; }
          }
        } else if (c === colId) {
          found = { id: c };
          break;
        }
      }
      return found || {};
    };

    const applyColFeatures = (cols) => {
      return cols.map(col => {
        const colId = getColId(col);
        const colCfg = getColConfig(colId);
        let finalTitle = col.title;
        if (colCfg && colCfg.title) {
          finalTitle = colCfg.title;
        }

        if (col.children) {
          return { ...col, title: finalTitle, children: applyColFeatures(col.children) };
        }
        const origRender = col.render;
        if (!origRender) return { ...col, title: finalTitle };
        
        return {
          ...col,
          title: finalTitle,
          render: (val, record, idx) => {
            const { colSpan, isMergedRoot } = getMergeProps(colId, record);
            if (colSpan === 0) return { props: { colSpan: 0 } };
            
            let innerChildren;
            let finalProps = { colSpan };
            
            if (isMergedRoot) {
              const dimParentCfg = getColConfig('dimensions');
              if (dimParentCfg?.allowedCategories && dimParentCfg.allowedCategories.length > 0) {
                const filteredProducts = products.filter(p => dimParentCfg.allowedCategories.includes(p.category_name));
                const options = groupProducts(filteredProducts, false);
                innerChildren = (
                  <AutoComplete
                    options={options}
                    style={{ width: '100%', minWidth: 100 }}
                    value={record.custom_data?.custom_size_text || ''}
                    onChange={(val) => {
                      const currentData = record.custom_data || {};
                      const matched = products.find(p => p.name === val);
                      let updates = { custom_size_text: val, actual_product_id: matched ? matched.id : null };
                      
                      let finalData = { ...currentData, ...updates };
                      if (matched) {
                        finalData = assignProductImage(matched, finalData, 'dimensions');
                      }
                      
                      handleLineChange(idx, 'custom_data', finalData);
                      
                      if (matched) {
                        // handleLineChange(idx, 'product_id', matched.id);
                        // handleLineChange(idx, 'product_name', matched.name);
                        handleLineChange(idx, 'unit', matched.unit || 'cái');
                        handleLineChange(idx, 'unit_price', Number(matched.price || matched.cost_price || 0));
                        if (!record.quantity || record.quantity === 0) {
                          handleLineChange(idx, 'quantity', 1);
                        }
                      }
                    }}
                    placeholder="Chọn thông tin..."
                    filterOption={(inputValue, option) => (option.value || '').toUpperCase().includes(inputValue.toUpperCase())}
                  />
                );
              } else {
                innerChildren = <CustomInfoInput templateKey="custom_size" enableTemplate={colCfg?.enableTemplate !== false} placeholder="Thêm thông tin..." value={record.custom_data?.custom_size_text || ''} onChange={(val) => {
                  const currentData = record.custom_data || {};
                  const matched = products.find(p => p.name === val);
                  
                  let finalData = { ...currentData, custom_size_text: val, actual_product_id: matched ? matched.id : null };
                  if (matched) {
                    finalData = assignProductImage(matched, finalData, 'dimensions');
                  }
                  
                  handleLineChange(idx, 'custom_data', finalData);
                  
                  if (matched) {
                    // handleLineChange(idx, 'product_id', matched.id);
                    // handleLineChange(idx, 'product_name', matched.name);
                    handleLineChange(idx, 'unit', matched.unit || 'cái');
                    handleLineChange(idx, 'unit_price', Number(matched.price || matched.cost_price || 0));
                    if (!record.quantity || record.quantity === 0) {
                      handleLineChange(idx, 'quantity', 1);
                    }
                  }
                }} />;
              }
            } else {
              const origResult = origRender(val, record, idx);
              innerChildren = origResult;
              
              if (origResult && typeof origResult === 'object' && origResult.children !== undefined) {
                innerChildren = origResult.children;
                finalProps = { ...origResult.props, colSpan: (origResult.props?.colSpan !== undefined && origResult.props?.colSpan !== 1) ? origResult.props.colSpan : colSpan };
              }
  
              if (React.isValidElement(innerChildren) && innerChildren.type === CustomInfoInput) {
                innerChildren = React.cloneElement(innerChildren, { enableTemplate: colCfg?.enableTemplate !== false });
              }
            }

            const canUpload = colCfg.allowImageUpload === true;
            
            if (canUpload && colId !== 'action' && colId !== 'name' && colId !== 'note') {
              const imgKey = `img_${colId}`;
              const imgUrl = record.custom_data?.[imgKey];
              
              innerChildren = (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {imgUrl && (
                    <div style={{ position: 'relative', flexShrink: 0, width: 32, height: 32 }}>
                      <Image src={getSafeMediaUrl(imgUrl)} alt="uploaded" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                      <CloseCircleOutlined 
                        style={{ position: 'absolute', top: -6, right: -6, color: '#ef4444', cursor: 'pointer', background: '#fff', borderRadius: '50%', fontSize: 12 }} 
                        onClick={(e) => {
                          e.stopPropagation();
                          const cd = record.custom_data || {};
                          handleLineChange(idx, 'custom_data', { ...cd, [imgKey]: null });
                        }} 
                      />
                    </div>
                  )}
                  <div style={{ flex: 1 }}>{innerChildren}</div>
                  <div style={{ position: 'relative', display: 'inline-block' }}>
      <Button icon={<CameraOutlined />} size="small" type={imgUrl ? "primary" : "dashed"} title="Tải ảnh đính kèm"  />
      <input 
        type="file" 
        accept="image/*" 
        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          
                      const key = `upload-img-${idx}-${colId}`;
                      messageApi.open({ key, type: 'loading', content: 'Đang tải ảnh lên...', duration: 0 });
                      try {
                        const formData = new FormData();
                        formData.append('image', file);
                        const res = await api.postForm('/sales/quotations/upload-item-image/', formData);
                        const currentData = record.custom_data || {};
                        handleLineChange(idx, 'custom_data', { ...currentData, [imgKey]: res.data.url });
                        messageApi.open({ key, type: 'success', content: 'Đã tải ảnh thành công!', duration: 2 });
                        
                      } catch (e) {
                        messageApi.open({ key, type: 'error', content: 'Tải ảnh thất bại', duration: 3 });
                        
                      }
                    
          e.target.value = '';
        }}
      />
    </div>
                </div>
              );
            }
            
            return {
              children: innerChildren,
              props: finalProps
            };
          }
        };
      });
    };

    return applyColFeatures(baseCols);
  };

    const getServiceItemColumns = () => {
    const effectiveTmpl = getEffectiveTemplate(typeof editingQuotation !== 'undefined' ? editingQuotation : (typeof editingOrder !== 'undefined' ? editingOrder : null));
    const serviceTableBlock = effectiveTmpl?.layout_config?.blocks?.find(b => b.type === 'service_table');
    const allowedCategories = serviceTableBlock?.props?.allowedCategories || [];
    
    const tmplCode = effectiveTmpl?.code || 'STANDARD';
    const isLandscape = tmplCode === 'production_landscape_a4' || effectiveTmpl?.layout_config?.paper_orientation === 'landscape';

    const enableServiceImage = serviceTableBlock?.props?.enableProductImage !== false;

    let baseCols = [
      {
        title: '',
        key: 'sort',
        id: 'sort',
        width: 40,
        align: 'center',
        render: () => <DragHandle />,
      },
      {
        title: 'STT',
        key: 'stt',
        id: 'stt',
        width: 60,
        align: 'center',
        render: (_, __, idx) => idx + 1,
      },
      {
        title: 'TÊN DỊCH VỤ / CHI PHÍ',
        dataIndex: 'product_name',
        key: 'product_name',
        id: 'name',
        width: 250,
        render: (text, record, index) => (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
            {enableServiceImage && record.product_image && (
              <Image width={32} height={32} style={{ borderRadius: 4, objectFit: 'cover' }} src={record.product_image} />
            )}
            <AutoComplete
              style={{ flex: 1, minWidth: 150 }}
              value={text}
              onChange={(val) => handleServiceLineChange(index, 'product_name', val)}
              options={groupProducts(products.filter((p) => {
                if (p.product_type !== 'service') return false;
                if (allowedCategories.length === 0) return true;
                return allowedCategories.includes(p.category_name);
              }))}
              filterOption={(inputValue, option) => (option?.value || '').toUpperCase().includes(inputValue.toUpperCase())}
              placeholder="Chọn hoặc nhập tên dịch vụ"
            />
            {enableServiceImage && (
              <div style={{ position: 'relative', display: 'inline-block' }}>
                <Button icon={<CameraOutlined />} size="small" type="dashed" title="Tải ảnh lên"  />
                <input 
                  type="file" 
                  accept="image/*" 
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const formData = new FormData();
                      formData.append('image', file);
                      const res = await api.postForm('/sales/quotations/upload-item-image/', formData);
                      handleServiceLineChange(index, 'product_image', res.data.url);
                      messageApi.success("Đã tải ảnh thành công!");
                    } catch (e) {
                      const errDetail = e.response?.data?.error || "Vui lòng thử lại";
                      messageApi.error(`Tải ảnh thất bại: ${errDetail}`);
                    }
                    e.target.value = '';
                  }}
                />
              </div>
            )}
          </div>
        ),
      }
    ];

    if (isLandscape) {
      baseCols.push(
        {
          title: 'KÝ HIỆU',
          dataIndex: 'symbol',
          id: 'symbol',
          width: 100,
          align: 'center',
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center', fontWeight: 600, color: '#2563eb' }} placeholder="VD: D1.1" value={record.symbol !== undefined ? record.symbol : (record.custom_data?.symbol ?? '')} onChange={(e) => handleServiceLineChange(idx, 'symbol', e.target.value)} />,
        },
        {
          title: 'GHI CHÚ KỸ THUẬT',
          dataIndex: 'spec',
          id: 'specs',
          width: 170,
          render: (val, record, idx) => <DebouncedInput placeholder="Chi tiết..." value={val || ''} onChange={(e) => handleServiceLineChange(idx, 'spec', e.target.value)} />,
        },
        {
          title: 'SL',
          dataIndex: 'quantity',
          id: 'qty',
          width: 70,
          align: 'center',
          render: (val, record, idx) => <DebouncedInputNumber style={{ width: '100%', textAlign: 'center' }} value={val} onChange={(v) => handleServiceLineChange(idx, 'quantity', v)} />,
        },
        {
          title: 'ĐVT',
          dataIndex: 'unit',
          id: 'unit',
          width: 70,
          align: 'center',
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center' }} value={val !== undefined && val !== null && val !== '' ? val : (record.custom_data?.unit || 'lần')} onChange={(e) => handleServiceLineChange(idx, 'unit', e.target.value)} />,
        }
      );
    } else {
      baseCols.push(
        {
          title: 'GHI CHÚ KỸ THUẬT',
          dataIndex: 'spec',
          id: 'specs',
          width: 170,
          render: (val, record, idx) => <DebouncedInput placeholder="Chi tiết..." value={val || ''} onChange={(e) => handleServiceLineChange(idx, 'spec', e.target.value)} />,
        },
        {
          title: 'ĐVT',
          dataIndex: 'unit',
          id: 'unit',
          width: 70,
          align: 'center',
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center' }} value={val !== undefined && val !== null && val !== '' ? val : (record.custom_data?.unit || 'lần')} onChange={(e) => handleServiceLineChange(idx, 'unit', e.target.value)} />,
        },
        {
          title: 'SL',
          dataIndex: 'quantity',
          id: 'qty',
          width: 70,
          align: 'center',
          render: (val, record, idx) => <DebouncedInputNumber style={{ width: '100%', textAlign: 'center' }} value={val} onChange={(v) => handleServiceLineChange(idx, 'quantity', v)} />,
        }
      );
    }

    baseCols.push(
      {
        title: 'GHI CHÚ',
        dataIndex: 'note',
        id: 'note',
        width: 130,
        render: (val, record, idx) => <DebouncedInput placeholder="Ghi chú khác..." value={val || ''} onChange={(e) => handleServiceLineChange(idx, 'note', e.target.value)} />,
      },
      {
        title: 'ĐƠN GIÁ',
        dataIndex: 'unit_price',
        id: 'price',
        width: 130,
        align: 'right',
        render: (val, record, idx) => <DebouncedInputNumber min={0} step={1000} style={{ width: '100%' }} formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(v) => v.replace(/\$\s?|(,*)/g, '')} value={val} onChange={(v) => handleServiceLineChange(idx, 'unit_price', v)} />,
      }
    );

    if (!isLandscape) {
      baseCols.push(
        {
          title: 'CK (%)',
          dataIndex: 'discount_percent',
          id: 'discount',
          width: 75,
          align: 'center',
          render: (val, record, idx) => <DebouncedInputNumber min={0} max={100} style={{ width: '100%', textAlign: 'center' }} value={val} onChange={(v) => handleServiceLineChange(idx, 'discount_percent', v)} />,
        }
      );
    }

    baseCols.push(
      {
        title: 'TỔNG TIỀN',
        key: 'total',
        id: 'total',
        width: 130,
        align: 'right',
        render: (_, record) => {
          const total = computeServiceLineTotal(record);
          return <Text strong style={{ color: '#16a34a', fontSize: 14 }}>{total.toLocaleString('vi-VN')} đ</Text>;
        },
      },
      {
        title: '',
        key: 'action',
        id: 'action',
        width: 50,
        align: 'center',
        render: (_, __, index) => (
          <Popconfirm title="Xoá dòng này?" onConfirm={() => {
            const newList = [...serviceItems];
            newList.splice(index, 1);
            setServiceItems(newList);
          }}>
            <Button type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        ),
      }
    );

    // --- Inject Custom Columns from Template ---
    const customColumns = (serviceTableBlock?.props?.columns || []).filter(col => typeof col === 'object' && (col.id.startsWith('custom_') || col.id.startsWith('group_')));

    const renderCustomCell = (colDef, val, record, idx) => {
      if (colDef.allowedCategories && colDef.allowedCategories.length > 0) {
        const filteredProducts = products.filter(p => colDef.allowedCategories.includes(p.category_name));
        const options = groupProducts(filteredProducts, false);
        return (
          <AutoComplete
            options={options}
            style={{ width: '100%', minWidth: 100 }}
            value={record.custom_data?.[colDef.id] || ''}
            onChange={(v) => {
              const newData = { ...(record.custom_data || {}) };
              newData[colDef.id] = v;
              handleServiceLineChange(idx, 'custom_data', newData);
            }}
            placeholder={`Chọn ${colDef.title.toLowerCase()}...`}
            filterOption={(inputValue, option) =>
              (option.value || '').toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
            }
          />
        );
      }
      return (
        <CustomInfoInput 
          placeholder={`Nhập ${colDef.title.toLowerCase()}...`}
          value={record.custom_data?.[colDef.id] || ''} 
          onChange={(v) => {
            const newData = { ...(record.custom_data || {}) };
            newData[colDef.id] = v;
            handleServiceLineChange(idx, 'custom_data', newData);
          }} 
          enableTemplate={colDef.enableTemplate !== false}
        />
      );
    };

    if (customColumns.length > 0) {
      customColumns.forEach(col => {
        if (col.id.startsWith('group_') && col.children && col.children.length > 0) {
          baseCols.push({
            title: col.title,
            key: col.id,
            id: col.id,
            children: col.children.map(child => ({
              title: child.title,
              dataIndex: child.id,
              key: child.id,
              id: child.id,
              width: 100,
              render: (val, record, idx) => renderCustomCell(child, val, record, idx),
            }))
          });
        } else {
          baseCols.push({
            title: col.title,
            dataIndex: col.id,
            key: col.id,
            id: col.id,
            width: 100,
            render: (val, record, idx) => renderCustomCell(col, val, record, idx),
          });
        }
      });
    }

    const getColConfig = (colId) => {
      let found = null;
      for (const c of (serviceTableBlock?.props?.columns || [])) {
        if (typeof c === 'object') {
          if (c.id === colId) { found = c; break; }
          if (c.children && Array.isArray(c.children)) {
            const child = c.children.find(ch => ch.id === colId);
            if (child) { found = child; break; }
          }
        } else if (c === colId) {
          found = { id: c };
          break;
        }
      }
      return found || {};
    };

    const applyColFeatures = (cols) => {
      return cols.map(col => {
        const colId = col.id || col.key || col.dataIndex;
        const colCfg = getColConfig(colId);
        let finalTitle = col.title;
        if (colCfg && colCfg.title) {
          finalTitle = colCfg.title;
        }

        if (col.children) {
          return { ...col, title: finalTitle, children: applyColFeatures(col.children) };
        }
        
        let finalWidth = col.width;
        if (colCfg.allowImageUpload === true && colId !== 'action' && colId !== 'name') {
          if (!finalWidth || finalWidth < 125) finalWidth = 125;
        }

        return {
          ...col,
          title: finalTitle,
          width: finalWidth,
          shouldCellUpdate: (record, prevRecord) => JSON.stringify(record) !== JSON.stringify(prevRecord),
          render: (val, record, idx) => {
            const innerChildren = col.render ? col.render(val, record, idx) : val;
            
            if (colCfg.allowImageUpload) {
              const imgKey = `img_${colId}`;
              const imgUrl = record.custom_data?.[imgKey];
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative' }}>
                  {imgUrl && (
                    <div style={{ position: 'relative' }}>
                      <Image src={imgUrl} alt="uploaded" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                      <CloseCircleOutlined 
                        style={{ position: 'absolute', top: -6, right: -6, color: '#ef4444', cursor: 'pointer', background: '#fff', borderRadius: '50%', fontSize: 12 }} 
                        onClick={(e) => {
                          e.stopPropagation();
                          const cd = record.custom_data || {};
                          handleServiceLineChange(idx, 'custom_data', { ...cd, [imgKey]: null });
                        }} 
                      />
                    </div>
                  )}
                  <div style={{ flex: 1 }}>{innerChildren}</div>
                  <div style={{ position: 'relative', display: 'inline-block' }}>
                    <Button icon={<CameraOutlined />} size="small" type={imgUrl ? "primary" : "dashed"} title="Tải ảnh lên"  />
                    <input 
                      type="file" 
                      accept="image/*" 
                      style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        
                        const key = `upload-${colId}-${idx}`;
                        messageApi.open({ key, type: 'loading', content: 'Đang tải ảnh lên...', duration: 0 });
                        try {
                          const formData = new FormData();
                          formData.append('image', file);
                          const res = await api.postForm('/sales/quotations/upload-item-image/', formData);
                          const cd = record.custom_data || {};
                          handleServiceLineChange(idx, 'custom_data', { ...cd, [imgKey]: res.data.url });
                          messageApi.open({ key, type: 'success', content: 'Tải ảnh thành công!', duration: 2 });
                        } catch (e) {
                          messageApi.open({ key, type: 'error', content: 'Tải ảnh thất bại', duration: 3 });
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>
              );
            }
            return innerChildren;
          }
        };
      });
    };

    // Chỉ hiển thị các cột được thiết lập trong template (trừ những cột cố định như sort, stt, action)
    const activeColumnIds = (serviceTableBlock?.props?.columns || []).map(c => typeof c === 'object' ? c.id : c);
    const filteredBaseCols = baseCols.filter(c => {
      if (c.id === 'sort' || c.id === 'stt' || c.id === 'action') return true;
      if (c.children) return true;
      return activeColumnIds.includes(c.id);
    });

    return applyColFeatures(filteredBaseCols);
  }

  const handleAddServiceLine = () => {
    setServiceItems((prev) => [
      ...prev,
      { key: Date.now(), product: null, product_name: '', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '' },
    ])
  }

  const handleRemoveServiceLine = (index) => {
    setServiceItems((prev) => prev.filter((_, idx) => idx !== index))
  }

  const handleServiceLineChange = (index, field, value) => {
    setServiceItems((prev) => {
      const updated = [...prev]
      const currentItem = { ...updated[index], [field]: value }
      if (field === 'product_name') {
        const prod = products.find((p) => p.name === value && p.product_type === 'service')
        if (prod) {
          currentItem.product = prod.id
          currentItem.unit_price = Number(prod.price || prod.cost_price || 0)
          currentItem.unit = prod.unit || 'lần'
        } else {
          currentItem.product = null
        }
      }
      if (field === 'symbol') {
        currentItem.symbol = value
        currentItem.custom_data = { ...(currentItem.custom_data || {}), symbol: value }
      }
      updated[index] = currentItem
      return updated
    })
  }

  const calculateModalTotal = () => {
    let subtotal = 0
    const effTmpl = getEffectiveTemplate(editingOrder)
    formItems.forEach((item) => {
      subtotal += computeLineTotal(item, effTmpl) || 0
    })
    serviceItems.forEach((item) => {
      subtotal += computeServiceLineTotal(item)
    })
    return subtotal
  }

  // ── Open Modal ────────────────────────────────────────────────────────
  const openModal = (order = null, prefillCustomerId = null, prefillCustomerData = null) => {
    if (checkMaintenance()) return
    setEditingOrder(order)
    if (order && order.customer) {
      if (order.customer_info?.name) {
        const injected = { id: order.customer, name: order.customer_info.name, phone: order.customer_info.phone || '' }
        injectedCustomerRef.current = injected
        setCustomers(prev => {
          if (!prev.find(c => c.id === order.customer)) {
            return [...prev, injected]
          }
          return prev
        })
      }
      // Đồng bộ thông tin mới nhất của khách hàng từ CRM
      api.get(`/crm/customers/${order.customer}/`).then(res => {
        if (res.data?.id) {
          const fresh = { id: res.data.id, name: res.data.name, phone: res.data.phone || '' }
          injectedCustomerRef.current = fresh
          setCustomers(prev => {
            const exists = prev.some(c => c.id === fresh.id)
            if (exists) {
              return prev.map(c => c.id === fresh.id ? fresh : c)
            }
            return [fresh, ...prev]
          })
        }
      }).catch(() => {})
    } else if (prefillCustomerId && prefillCustomerData) {
      injectedCustomerRef.current = prefillCustomerData
      setCustomers(prev => {
        if (!prev.find(c => c.id === prefillCustomerId)) {
          return [...prev, prefillCustomerData]
        }
        return prev
      })
    }
    if (order) {
      form.setFieldsValue({
        customer: order.customer,
        delivery_address: order.delivery_address || '',
        delivery_map_link: order.delivery_map_link || '',
        factory: order.factory,
        status: order.status,
        installation_date: order.installation_date ? dayjs(order.installation_date) : null,
        notes: order.notes,
        discount_total: Number(order.discount_total || 0),
        shipping_fee: Number(order.shipping_fee || 0),
        installation_fee: Number(order.installation_fee || 0),
        delivery_time: order.delivery_time !== undefined && order.delivery_time !== null ? order.delivery_time : '',
        warranty_months: order.warranty_months !== undefined && order.warranty_months !== null && String(order.warranty_months).trim() !== '' && Number(order.warranty_months) > 0 ? Number(order.warranty_months) : null,
        validity_days: order.validity_days !== undefined && order.validity_days !== null && String(order.validity_days).trim() !== '' && Number(order.validity_days) > 0 ? Number(order.validity_days) : null,
        payment_terms_schedule: order.payment_terms_schedule && order.payment_terms_schedule.length > 0 
          ? order.payment_terms_schedule 
          : [{ title: 'Thanh toán đợt 1', percentage: 100, type: 'deposit' }],
        vat_rate: Number(order.vat_rate || 0),
        payment_target: order.payment_target || undefined,
      })
      setShowMapLink(!!order.delivery_map_link)
      if (order.items && order.items.length > 0) {
        // Sort items by id to ensure they are displayed in the exact order they were inserted
        const sortedItems = [...order.items].sort((a, b) => a.id - b.id)
        const mainItems = sortedItems.filter(it => it.item_type !== 'service')
        const srvItems = sortedItems.filter(it => it.item_type === 'service')

        if (mainItems.length > 0) {
          setFormItems(
            mainItems.map((it, idx) => ({
              key: it.id || idx,
              id: it.id,
              product: it.product,
              width: Math.round(Number(it.width || 0)),
              height: Math.round(Number(it.height || 0)),
              length: Math.round(Number(it.length || 0)),
              thickness: Math.round(Number(it.thickness || it.custom_data?.thickness || 0)),
              area: Number(it.area || 0),
              spec: it.spec || '',
              warranty: it.warranty || '12 tháng',
              quantity: Number(it.quantity || 1),
              unit_price: Number(it.unit_price || 0),
              discount_percent: Number(it.discount_percent || 0),
              note: it.note || '',
              product_image: it.product_image || (products.find(p => p.id === it.product)?.image_url || products.find(p => p.id === it.product)?.image) || '',
              unit: it.unit !== undefined && it.unit !== '' ? it.unit : (it.custom_data?.unit || (products.find(p => p.id === it.product)?.unit || 'cái')),
              symbol: it.symbol !== undefined && it.symbol !== '' ? it.symbol : (it.custom_data?.symbol ?? ''),
              custom_data: {
                ...(it.custom_data || {}),
                symbol: it.symbol !== undefined && it.symbol !== '' ? it.symbol : (it.custom_data?.symbol ?? ''),
              },
              product_name: it.product_name || (products.find(p => p.id === it.product)?.name || ''),
            }))
          )
        } else {
          setFormItems([{ key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái' }])
        }

        if (srvItems.length > 0) {
          setServiceItems(
            srvItems.map((it, idx) => ({
              key: it.id || `srv-${idx}`,
              id: it.id,
              product: it.product,
              product_name: it.product_name || '',
              unit_price: Number(it.unit_price || 0),
              quantity: Number(it.quantity || 1),
              unit: it.unit || it.custom_data?.unit || 'lần',
              discount_percent: Number(it.discount_percent || 0),
              spec: it.spec || '',
              note: it.note || '',
              symbol: it.symbol !== undefined && it.symbol !== '' ? it.symbol : (it.custom_data?.symbol ?? ''),
              product_image: it.product_image || '',
              custom_data: {
                ...(it.custom_data || {}),
                symbol: it.symbol !== undefined && it.symbol !== '' ? it.symbol : (it.custom_data?.symbol ?? ''),
              },
            }))
          )
        } else {
          setServiceItems([])
        }
      } else {
        setFormItems([
          { key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái' },
        ])
        setServiceItems([])
      }
    } else {
      form.resetFields()
      const defaultTerms = companySettings?.default_quotation_terms || companyTemplate?.company_default_terms || companyTemplate?.footer_content || ''
      form.setFieldsValue({ status: 'pending', discount_total: 0,
        shipping_fee: 0,
        installation_fee: 0,
        delivery_time: '9 - 10 ngày',
        warranty_months: 36,
        validity_days: 30,
        notes: defaultTerms,
        payment_terms_schedule: [{ title: 'Thanh toán đợt 1', percentage: 100, type: 'deposit' }],
        vat_rate: 0 })
      setFormItems([
        { key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái' },
      ])
      setServiceItems([])
    }
    setModalVisible(true)
  }

  // ── Submit Form (Create / Edit) ───────────────────────────────────────
  const handleSubmit = async () => {
    try {
      const values = await form.validateFields()
      setSubmitting(true)

      const validItems = formItems.filter((it) => it.product || it.product_name)
      const validServiceItems = serviceItems.filter((it) => it.product_name)
      if (validItems.length === 0 && validServiceItems.length === 0) {
        messageApi.error('Vui lòng chọn ít nhất 1 sản phẩm hoặc 1 dịch vụ/chi phí cho đơn hàng.')
        setSubmitting(false)
        return
      }

      const pt = values.payment_terms_schedule || []
      const totalPercentage = pt.reduce((sum, item) => sum + Number(item.percentage || 0), 0)
      if (pt.length > 0 && Math.abs(totalPercentage - 100) > 0.01) {
        messageApi.error('Tổng % của các đợt thanh toán phải bằng đúng 100%.')
        setSubmitting(false)
        return
      }

      const subtotal = calculateModalTotal()
      const vatAmount = (subtotal * Number(values.vat_rate || 0)) / 100.0
      const totalAmt = subtotal + vatAmount + Number(values.shipping_fee || 0) + Number(values.installation_fee || 0) - Number(values.discount_total || 0)

      const effectiveTmpl = getEffectiveTemplate(editingOrder)
      const templateSnapshot = effectiveTmpl ? {
        id: effectiveTmpl.id,
        code: effectiveTmpl.code,
        name: effectiveTmpl.name,
        layout_config: effectiveTmpl.layout_config,
        layout_style: effectiveTmpl.layout_style,
        footer_content: effectiveTmpl.footer_content,
      } : null

      const payload = {
        customer: values.customer,
        delivery_address: values.delivery_address || '',
        delivery_map_link: values.delivery_map_link || '',
        factory: values.factory || null,
        status: values.status,
        installation_date: values.installation_date ? values.installation_date.format('YYYY-MM-DD') : null,
        notes: values.notes || '',
        shipping_fee: Number(values.shipping_fee || 0),
        installation_fee: Number(values.installation_fee) || 0,
        delivery_time: values.delivery_time ? String(values.delivery_time).trim() : '',
        warranty_months: values.warranty_months !== undefined && values.warranty_months !== null && String(values.warranty_months).trim() !== '' ? Number(values.warranty_months) : 0,
        validity_days: values.validity_days !== undefined && values.validity_days !== null && String(values.validity_days).trim() !== '' ? Number(values.validity_days) : 0,
        payment_terms_schedule: values.payment_terms_schedule || [],
        subtotal: subtotal,
        vat_rate: Number(values.vat_rate || 0),
        vat_amount: vatAmount,
        discount_total: Number(values.discount_total || 0),
        total_amount: Math.max(0, totalAmt),
        custom_data: {
          ...(editingOrder?.custom_data || {}),
          delivery_time: values.delivery_time ? String(values.delivery_time).trim() : '',
          warranty_months: values.warranty_months !== undefined && values.warranty_months !== null && String(values.warranty_months).trim() !== '' ? Number(values.warranty_months) : 0,
          validity_days: values.validity_days !== undefined && values.validity_days !== null && String(values.validity_days).trim() !== '' ? Number(values.validity_days) : 0,
          ...(templateSnapshot ? { template_snapshot: templateSnapshot } : {}),
        },
        payment_target: values.payment_target || null,
        items: (() => {
          const resolveParentProduct = (items, idx) => {
            if (!items[idx]?.custom_data?.is_custom_size) return items[idx]?.product ?? null
            for (let k = idx - 1; k >= 0; k--) {
              if (!items[k]?.custom_data?.is_custom_size) return items[k]?.product ?? null
            }
            return items[idx]?.product ?? null
          }

          return [
            ...validItems.map((it, idx) => {
              const isCustomSize = it.custom_data?.is_custom_size === true
              const effectiveProductId = isCustomSize ? resolveParentProduct(validItems, idx) : it.product
              const prodObj = products.find((p) => p.id === effectiveProductId)
              return {
                product: effectiveProductId,
                product_name: it.product_name || (prodObj ? prodObj.name : 'Sản phẩm'),
                unit_price: Number(it.unit_price || 0),
                width: Number(it.width || 0),
                height: Number(it.height || 0),
                length: Number(it.length || 0),
                thickness: Number(it.thickness || 0),
                area: Number(Number(it.area || 0).toFixed(2)),
                spec: it.spec !== undefined ? it.spec : ((prodObj ? prodObj.description : '') || ''),
                warranty: it.warranty !== undefined && it.warranty !== null ? it.warranty : '12 tháng',
                product_image: it.product_image !== undefined && it.product_image !== null ? it.product_image : (prodObj ? (prodObj.image_url || prodObj.image) : '') || '',
                unit: it.unit !== undefined && it.unit !== null ? it.unit : (it.custom_data?.unit || (prodObj ? prodObj.unit : 'cái')),
                symbol: it.symbol !== undefined ? it.symbol : (it.custom_data?.symbol ?? ''),
                custom_data: {
                  ...(it.custom_data || {}),
                  unit: it.unit !== undefined && it.unit !== null ? it.unit : (it.custom_data?.unit || (prodObj ? prodObj.unit : 'cái')),
                  thickness: Math.round(Number(it.thickness || 0)),
                  symbol: it.symbol !== undefined ? it.symbol : (it.custom_data?.symbol ?? ''),
                },
                quantity: Number(it.quantity || 1),
                discount_percent: Number(it.discount_percent || 0),
                note: it.note || '',
              }
            }),
            ...validServiceItems.map((srv) => {
              let prodId = null
              if (typeof srv.product === 'number') {
                prodId = srv.product
              }
              return {
                product: prodId,
                item_type: 'service',
                product_name: srv.product_name,
                unit_price: Number(srv.unit_price || 0),
                width: 0,
                height: 0,
                length: 0,
                thickness: 0,
                area: 0,
                spec: srv.spec || '',
                warranty: srv.warranty || '',
                product_image: srv.product_image || '',
                unit: srv.unit !== undefined && srv.unit !== null ? srv.unit : (srv.custom_data?.unit || 'lần'),
                symbol: srv.symbol !== undefined ? srv.symbol : (srv.custom_data?.symbol ?? ''),
                custom_data: {
                  ...(srv.custom_data || {}),
                  unit: srv.unit !== undefined && srv.unit !== null ? srv.unit : (srv.custom_data?.unit || 'lần'),
                  symbol: srv.symbol !== undefined ? srv.symbol : (srv.custom_data?.symbol ?? ''),
                },
                quantity: Number(srv.quantity || 1),
                discount_percent: Number(srv.discount_percent || 0),
                note: srv.note || '',
              }
            })
          ]
        })(),
      }

      // Kiểm tra cập nhật thông số kỹ thuật an toàn trên đơn Đã duyệt (chưa phát lệnh SX/XK) vs sửa đổi cần trình duyệt lại
      const oldItemsArr = editingOrder?.items || []
      const newItemsArr = payload.items || []
      const isSameMoney = Boolean(editingOrder) && (
        Math.abs(Number(editingOrder.total_amount || 0) - Number(payload.total_amount || 0)) < 0.01 &&
        Math.abs(Number(editingOrder.subtotal || 0) - Number(payload.subtotal || 0)) < 0.01 &&
        Math.abs(Number(editingOrder.discount_total || 0) - Number(payload.discount_total || 0)) < 0.01 &&
        Math.abs(Number(editingOrder.shipping_fee || 0) - Number(payload.shipping_fee || 0)) < 0.01 &&
        Math.abs(Number(editingOrder.installation_fee || 0) - Number(payload.installation_fee || 0)) < 0.01 &&
        (editingOrder.customer || null) === (payload.customer || null)
      )
      const sigOf = (it) => [
        it.product || null,
        it.item_type || 'product',
        String(it.product_name || '').trim(),
        Number(it.quantity || 1),
        Number(it.unit_price || 0).toFixed(2),
        Number(it.discount_percent || 0).toFixed(2),
      ].join('|')
      const isSameCommercialItems = Boolean(editingOrder) &&
        oldItemsArr.length === newItemsArr.length &&
        oldItemsArr.every((it, idx) => sigOf(it) === sigOf(newItemsArr[idx]))

      const isSafeTechnicalEditOnHeldOrder = Boolean(
        editingOrder &&
        editingOrder.status === 'approved' &&
        editingOrder.is_fulfillment_released === false &&
        isSameMoney &&
        isSameCommercialItems
      )

      const needsEditReason = Boolean(
        editingOrder &&
        ['pending', 'approved', 'rejected'].includes(editingOrder.status) &&
        !isSafeTechnicalEditOnHeldOrder
      )
      if (needsEditReason) {
        const oldTotal = Number(editingOrder.total_amount || 0)
        const newTotal = Number(payload.total_amount || 0)
        const oldQty = (editingOrder.items || []).reduce((sum, it) => sum + Number(it.quantity || 1), 0)
        const newQty = (payload.items || []).reduce((sum, it) => sum + Number(it.quantity || 1), 0)

        setEditDiffStats({
          oldTotal,
          newTotal,
          diffTotal: newTotal - oldTotal,
          oldQty,
          newQty,
          diffQty: newQty - oldQty,
        })
        setPendingOrderPayload(payload)
        editReasonForm.resetFields()
        setConfirmEditModalVisible(true)
        setSubmitting(false)
        return
      }

      if (editingOrder) {
        const finalPatchPayload = isSafeTechnicalEditOnHeldOrder
          ? { ...payload, edit_reason: 'Cập nhật kích thước / thông số kỹ thuật (giữ nguyên giá trị)' }
          : payload
        const patchRes = await api.patch(`/orders/orders/${editingOrder.id}/`, finalPatchPayload)
        messageApi.success(
          isSafeTechnicalEditOnHeldOrder
            ? 'Đã cập nhật kích thước / thông số đơn hàng (Giữ nguyên trạng thái Đã duyệt — chưa phát lệnh SX/Kho)!'
            : 'Cập nhật đơn hàng thành công!'
        )
        if (selectedOrder && selectedOrder.id === editingOrder.id) {
          setSelectedOrder(patchRes.data)
        }
      } else {
        await api.post('/orders/orders/', payload)
        messageApi.success('Tạo đơn hàng mới thành công!')
      }

      setModalVisible(false)
      fetchOrders()
      window.dispatchEvent(new Event('refresh-notifications'))
    } catch (error) {
      if (error.errorFields) {
        messageApi.error('Vui lòng điền đầy đủ các thông tin bắt buộc.')
        return
      }
      const errData = error.response?.data
      let errMsg = 'Lưu đơn hàng thất bại. Vui lòng thử lại.'
      if (typeof errData?.items === 'string') {
        errMsg = errData.items
      } else if (Array.isArray(errData?.items) && errData.items.length > 0) {
        errMsg = errData.items[0]
      } else if (errData?.detail) {
        errMsg = errData.detail
      }
      messageApi.error(errMsg)
    } finally {
      setSubmitting(false)
    }
  }

  // ── Xác nhận Lưu kèm Lý do sửa (Phương án 3) ─────────────────────────
  const handleConfirmSaveWithReason = async () => {
    try {
      const { edit_reason } = await editReasonForm.validateFields()
      setSubmitting(true)
      const finalPayload = {
        ...pendingOrderPayload,
        edit_reason: String(edit_reason).trim(),
      }
      const patchRes = await api.patch(`/orders/orders/${editingOrder.id}/`, finalPayload)
      messageApi.success('Đã cập nhật đơn hàng và gửi yêu cầu phê duyệt thành công!')
      if (selectedOrder && selectedOrder.id === editingOrder.id) {
        setSelectedOrder(patchRes.data)
      }
      setConfirmEditModalVisible(false)
      setModalVisible(false)
      fetchOrders()
      window.dispatchEvent(new Event('refresh-notifications'))
    } catch (error) {
      if (error.errorFields) return
      const errData = error.response?.data
      let errMsg = 'Lưu đơn hàng thất bại. Vui lòng thử lại.'
      if (typeof errData?.items === 'string') {
        errMsg = errData.items
      } else if (Array.isArray(errData?.items) && errData.items.length > 0) {
        errMsg = errData.items[0]
      } else if (errData?.detail) {
        errMsg = errData.detail
      }
      messageApi.error(errMsg)
    } finally {
      setSubmitting(false)
    }
  }

  // ── Delete Order ──────────────────────────────────────────────────────
  const openDeleteModal = (record) => {
    setOrderToDelete(record)
    setDeleteConfirmText('')
    setDeleteSecurityModalVisible(true)
  }

  const handleDelete = async () => {
    if (checkMaintenance()) return
    if (deleteConfirmText !== 'XOA DON HANG') {
      messageApi.error('Vui lòng nhập đúng chữ "XOA DON HANG" để xác nhận xoá.')
      return
    }
    try {
      await api.delete(`/orders/orders/${orderToDelete.id}/`)
      messageApi.success('Đã xoá đơn hàng.')
      setDeleteSecurityModalVisible(false)
      fetchOrders()
    } catch (err) {
      let msg = 'Không thể xoá đơn hàng này.'
      if (err.response?.data) {
        if (typeof err.response.data === 'string') msg = err.response.data
        else if (err.response.data.detail) msg = err.response.data.detail
        else if (Array.isArray(err.response.data)) msg = err.response.data[0]
        else if (err.response.data.non_field_errors) msg = err.response.data.non_field_errors[0]
      }
      messageApi.error(msg)
    }
  }

  // ── Approve, Release Fulfillment & Reject Order (Phương án 1 + Phương án 3) ──
  const openApproveOrReleaseModal = async (orderOrId, mode = 'approve') => {
    if (checkMaintenance()) return
    const order = typeof orderOrId === 'object' ? orderOrId : orders.find(o => o.id === orderOrId)
    if (!order) return

    if (isModuleActive('production') && !order.factory && factories.length === 0) {
      try {
        const res = await api.get('/production/factories/')
        setFactories(Array.isArray(res.data) ? res.data : (res.data?.results || []))
      } catch {
        messageApi.error('Lỗi khi tải danh sách nhà máy.')
      }
    }

    const hasMissingDims = (order.missing_dimensions_items || []).length > 0
    setApproveModalMode(mode)
    setApproveTargetOrder(order)
    setApproveFactoryId(order.factory || null)
    // Nếu không có quyền phát lệnh hoặc phát hiện thiếu kích thước -> mặc định giữ lại chưa SX/XK
    setApproveReleaseFlag(mode === 'release' ? true : (canReleaseFulfillment && !hasMissingDims))
    setApproveModalVisible(true)
  }

  const submitSmartApproveOrRelease = async () => {
    if (!approveTargetOrder) return
    const shouldRelease = approveModalMode === 'release' ? true : approveReleaseFlag
    if (shouldRelease && isModuleActive('production') && !approveTargetOrder.factory && !approveFactoryId) {
      messageApi.error('Vui lòng chọn nhà máy sản xuất để phát lệnh.')
      return
    }
    setApproveSubmitting(true)
    try {
      let res
      if (approveModalMode === 'release') {
        res = await api.post(`/orders/orders/${approveTargetOrder.id}/release_fulfillment/`, {
          ...(approveFactoryId ? { factory_id: approveFactoryId } : {}),
        })
        messageApi.success('Đã phát lệnh Sản xuất & Xuất kho thành công!')
      } else {
        res = await api.post(`/orders/orders/${approveTargetOrder.id}/approve/`, {
          release_fulfillment: shouldRelease,
          ...(approveFactoryId ? { factory_id: approveFactoryId } : {}),
        })
        messageApi.success(
          shouldRelease
            ? 'Đã duyệt đơn hàng và phát lệnh Xuất kho / Sản xuất!'
            : 'Đã duyệt xác nhận đơn & ghi nhận doanh số (Chưa phát lệnh SX/Xuất kho).'
        )
      }
      setApproveModalVisible(false)
      fetchOrders()
      window.dispatchEvent(new Event('refresh-notifications'))
      if (drawerVisible && selectedOrder && selectedOrder.id === approveTargetOrder.id) {
        setSelectedOrder(res.data)
      }
    } catch (error) {
      const msg = error.response?.data?.detail || error.response?.data?.error || 'Không thể xử lý yêu cầu đơn hàng.'
      messageApi.error(msg)
    } finally {
      setApproveSubmitting(false)
    }
  }

  const handleApprove = async (id) => {
    openApproveOrReleaseModal(id, 'approve')
  }

  const submitApproveWithFactory = async () => {
    if (triggerProductionMode) {
      await submitTriggerProduction()
      return
    }
    if (!approveOrderData?.factory_id) {
      messageApi.error('Vui lòng chọn nhà máy sản xuất.')
      return
    }
    try {
      await api.post(`/orders/orders/${approveOrderData.id}/approve/`, {
        factory_id: approveOrderData.factory_id
      })
      messageApi.success('Đã duyệt đơn hàng và chuyển thẳng sang Lệnh sản xuất.')
      setApproveFactoryModalVisible(false)
      fetchOrders()
    } catch (error) {
      const msg = error.response?.data?.detail || 'Không thể duyệt đơn hàng này.'
      messageApi.error(msg)
    }
  }

  const submitTriggerProduction = async () => {
    if (!approveOrderData?.factory_id) {
      messageApi.error('Vui lòng chọn nhà máy sản xuất.')
      return
    }
    try {
      await api.post(`/orders/orders/${approveOrderData.id}/trigger_production/`, {
        factory_id: approveOrderData.factory_id
      })
      messageApi.success('Đã yêu cầu tạo lệnh sản xuất thành công.')
      setApproveFactoryModalVisible(false)
      setTriggerProductionMode(false)
      fetchOrders()
      // Refresh selected order in drawer if open
      if (drawerVisible && selectedOrder && selectedOrder.id === approveOrderData.id) {
        const res = await api.get(`/orders/orders/${selectedOrder.id}/`)
        setSelectedOrder(res.data)
      }
    } catch (error) {
      const msg = error.response?.data?.detail || 'Lỗi khi tạo lệnh sản xuất.'
      messageApi.error(msg)
    }
  }

  const handleReject = async (id) => {
    if (checkMaintenance()) return
    try {
      await api.post(`/orders/orders/${id}/reject/`)
      messageApi.warning('Đã từ chối đơn hàng.')
      fetchOrders()
    } catch (error) {
      const msg = error.response?.data?.detail || 'Không thể từ chối đơn hàng này.'
      messageApi.error(msg)
    }
  }

  const openResubmitModal = async (record) => {
    if (checkMaintenance()) return
    setSelectedOrder(record)
    setResubmitModalVisible(true)
    resubmitForm.resetFields()
    try {
      const res = await api.get('/users/users/')
      const userList = Array.isArray(res.data) ? res.data : (res.data?.results || [])
      const myDeptId = user?.department
      
      const validApprovers = userList.filter(u => {
        if (u.is_superuser) return true
        if (u.permissions && u.permissions.includes('orders.approve')) return true
        
        if (myDeptId && u.managed_department_ids && u.managed_department_ids.includes(myDeptId)) return true
        if (myDeptId && u.department === myDeptId && u.id !== user?.id && u.role_name && u.role_name.toLowerCase().includes('trưởng')) return true
        
        return false
      })
      setResubmitApprovers(validApprovers.length > 0 ? validApprovers : userList.filter(u => u.is_superuser))
    } catch {
      messageApi.error('Lỗi tải danh sách người duyệt đơn hàng.')
    }
  }

  const handleSubmitResubmit = async () => {
    if (checkMaintenance()) return
    try {
      const values = await resubmitForm.validateFields()
      setSubmittingResubmit(true)
      await api.post(`/orders/orders/${selectedOrder.id}/resubmit/`, {
        approver_id: values.approver_id,
        description: values.description
      })
      messageApi.success('Đã trình duyệt lại đơn hàng.')
      setResubmitModalVisible(false)
      fetchOrders()
    } catch (error) {
      if (error.errorFields) return
      const msg = error.response?.data?.detail || 'Không thể trình duyệt lại đơn hàng này.'
      messageApi.error(msg)
    } finally {
      setSubmittingResubmit(false)
    }
  }

  const handleCancelOrder = async (id) => {
    if (checkMaintenance()) return
    try {
      await api.post(`/orders/orders/${id}/cancel/`)
      messageApi.success('Đã hủy đơn hàng thành công.')
      fetchOrders()
    } catch (error) {
      const msg = error.response?.data?.detail || 'Không thể hủy đơn hàng này.'
      messageApi.error(msg)
    }
  }

  // ── Table Columns ─────────────────────────────────────────────────────
  const renderOrderActions = (record) => (
    <Space wrap size={8}>
      {record.status === 'pending' && canApprove && canActOnPendingOrder(record) && (
        <>
          <Button
            type="primary"
            size="small"
            icon={<CheckCircleOutlined />}
            onClick={() => openApproveOrReleaseModal(record, 'approve')}
            style={{ background: '#16a34a', borderColor: '#16a34a' }}
          >
            Duyệt
          </Button>

          <Popconfirm
            title="Từ chối đơn hàng?"
            description="Bạn có chắc chắn muốn từ chối đơn hàng này không?"
            onConfirm={() => handleReject(record.id)}
            okText="Từ chối"
            cancelText="Hủy"
            okButtonProps={{ danger: true }}
          >
            <Button size="small" danger icon={<CloseCircleOutlined />}>
              Từ chối
            </Button>
          </Popconfirm>
        </>
      )}

      {record.status === 'approved' && record.is_fulfillment_released === false && canReleaseFulfillment && (
        <Tooltip title="Mở cổng phát lệnh Sản xuất & Xuất kho cho đơn đã duyệt xác nhận">
          <Button
            type="primary"
            size="small"
            icon={<RocketOutlined />}
            onClick={(e) => {
              e.stopPropagation()
              openApproveOrReleaseModal(record, 'release')
            }}
            style={{ background: '#d97706', borderColor: '#d97706' }}
          >
            Phát lệnh SX/XK
          </Button>
        </Tooltip>
      )}

      <Tooltip title={canExportPdf ? 'Xem chi tiết & In PDF' : 'Xem chi tiết'}>
        <Button
          type="text"
          shape="circle"
          icon={<FileTextOutlined style={{ color: '#2563eb' }} />}
          onClick={() => {
            setSelectedOrder(record)
            setDrawerVisible(true)
          }}
        />
      </Tooltip>

      {canExportSingleExcel && (
        <Tooltip title="Xuất Excel đơn hàng (.xlsx)">
          <Button
            type="text"
            shape="circle"
            icon={<FileExcelOutlined style={{ color: '#16a34a' }} />}
            onClick={() => handleExportOrderExcel(record)}
          />
        </Tooltip>
      )}

      {canEdit && record.status !== 'cancelled' && record.status !== 'completed' && (
        <Tooltip title="Sửa đơn hàng">
          <Button
            type="text"
            shape="circle"
            icon={<EditOutlined style={{ color: '#d97706' }} />}
            onClick={() => openModal(record)}
          />
        </Tooltip>
      )}

      {(canEdit || record.created_by === user?.id) && record.status === 'rejected' && (
        <Tooltip title="Trình duyệt lại">
          <Button 
            type="text" 
            shape="circle" 
            icon={<CheckCircleOutlined style={{ color: '#0284c7' }} />} 
            onClick={(e) => {
              e.stopPropagation()
              openResubmitModal(record)
            }}
          />
        </Tooltip>
      )}

      {canCancel && record.status !== 'cancelled' && record.status !== 'completed' && (
        <Popconfirm
          title="Hủy đơn hàng?"
          description="Bạn có chắc chắn muốn hủy đơn hàng này không? Các lệnh kho và sản xuất liên quan cũng sẽ bị hủy."
          onConfirm={() => handleCancelOrder(record.id)}
          okText="Đồng ý hủy"
          cancelText="Không"
          okButtonProps={{ danger: true }}
        >
          <Tooltip title="Hủy đơn hàng"><Button type="text" shape="circle" icon={<CloseCircleOutlined style={{ color: '#dc2626' }} />} /></Tooltip>
        </Popconfirm>
      )}

      {canDelete && (
        <Tooltip title="Xoá">
          <Button 
            type="text" 
            danger 
            shape="circle" 
            icon={<DeleteOutlined />} 
            onClick={() => openDeleteModal(record)}
          />
        </Tooltip>
      )}
    </Space>
  )

  // ── Helper chuỗi chứng từ liên kết (Báo giá ➔ Đơn hàng ➔ Xuất kho ➔ Sản xuất ➔ Giao hàng ➔ Bảo hành) ──
  const getLifecycleSteps = (record) => {
    const linked = record?.linked_documents || {}
    
    // 1. Báo giá
    const quotationDoc = linked.quotation || (record.quotation_detail?.quotation_number ? {
      id: record.quotation_detail.id,
      code: record.quotation_detail.quotation_number,
      status: record.quotation_detail.status,
      status_display: record.quotation_detail.status_display || 'Báo giá',
    } : null)

    // 2. Xuất kho
    const exportDoc = linked.export || null

    // 3. Sản xuất
    const productionDoc = linked.production || null

    // 4. Giao hàng
    const deliveryDoc = linked.delivery || null

    // 5. Bảo hành
    const warrantyDoc = linked.warranty || null

    const allSteps = [
      {
        key: 'quotation',
        module: 'sales',
        permission: 'sales.view',
        short: 'BG',
        label: 'Báo giá',
        icon: <FileTextOutlined />,
        route: '/quotations',
        doc: quotationDoc,
        getStatusType: (st) => {
          if (!st) return 'default'
          if (['approved', 'accepted'].includes(st)) return 'success'
          if (['pending_approval', 'sent'].includes(st)) return 'warning'
          if (['rejected'].includes(st)) return 'error'
          return 'processing'
        }
      },
      {
        key: 'export',
        module: 'inventory',
        permission: 'inventory.view',
        short: 'XK',
        label: 'Xuất kho',
        icon: <InboxOutlined />,
        route: '/inventory',
        doc: exportDoc,
        getStatusType: (st) => {
          if (!st) return 'default'
          if (['completed', 'approved'].includes(st)) return 'success'
          if (['pending'].includes(st)) return 'warning'
          if (['rejected'].includes(st)) return 'error'
          return 'processing'
        }
      },
      {
        key: 'production',
        module: 'production',
        permission: 'production.view',
        short: 'SX',
        label: 'Lệnh sản xuất',
        icon: <ToolOutlined />,
        route: '/production',
        doc: productionDoc,
        getStatusType: (st) => {
          if (!st) return 'default'
          if (['completed'].includes(st)) return 'success'
          if (['in_progress'].includes(st)) return 'processing'
          if (['pending'].includes(st)) return 'warning'
          if (['cancelled'].includes(st)) return 'error'
          return 'default'
        }
      },
      {
        key: 'delivery',
        module: 'delivery',
        permission: 'delivery.view',
        short: 'GH',
        label: 'Giao hàng',
        icon: <CarOutlined />,
        route: '/delivery',
        doc: deliveryDoc,
        getStatusType: (st) => {
          if (!st) return 'default'
          if (['delivered'].includes(st)) return 'success'
          if (['in_transit'].includes(st)) return 'processing'
          if (['pending'].includes(st)) return 'warning'
          if (['failed'].includes(st)) return 'error'
          return 'default'
        }
      },
      {
        key: 'warranty',
        module: 'warranty',
        permission: 'warranty.view',
        short: 'BH',
        label: 'Bảo hành',
        icon: <SafetyCertificateOutlined />,
        route: '/warranty',
        doc: warrantyDoc,
        getStatusType: (st) => {
          if (!st) return 'default'
          if (['active'].includes(st)) return 'success'
          if (['expired'].includes(st)) return 'warning'
          if (['void'].includes(st)) return 'error'
          return 'default'
        }
      },
    ]

    // Lọc theo quyền tài khoản và cấu hình module của công ty
    return allSteps.filter((st) => {
      if (!isModuleActive(st.module)) return false
      if (!hasPermission(st.permission)) return false
      return true
    })
  }

  const getStepBadgeTheme = (type, hasDoc) => {
    if (!hasDoc) {
      return {
        bg: '#f8fafc',
        color: '#94a3b8',
        border: '#e2e8f0',
      }
    }
    switch (type) {
      case 'success':
        return {
          bg: '#ecfdf5',
          color: '#059669',
          border: '#a7f3d0',
        }
      case 'processing':
        return {
          bg: '#eff6ff',
          color: '#2563eb',
          border: '#bfdbfe',
        }
      case 'warning':
        return {
          bg: '#fffbeb',
          color: '#d97706',
          border: '#fde68a',
        }
      case 'error':
        return {
          bg: '#fef2f2',
          color: '#dc2626',
          border: '#fecaca',
        }
      default:
        return {
          bg: '#f1f5f9',
          color: '#475569',
          border: '#cbd5e1',
        }
    }
  }

  const renderLifecyclePopover = (record, steps) => {
    return (
      <div style={{ width: 340, maxWidth: 'calc(100vw - 32px)', borderRadius: 12, overflow: 'hidden' }}>
        {/* Header */}
        <div
          style={{
            background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
            padding: '14px 18px',
            color: '#fff',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.8px', color: '#94a3b8', fontWeight: 700 }}>
              Chuỗi chứng từ liên kết
            </span>
            <Tag
              color={record.status === 'approved' ? 'success' : (record.status === 'pending' ? 'warning' : 'default')}
              style={{ margin: 0, fontSize: 11, borderRadius: 4, fontWeight: 600, padding: '1px 8px' }}
            >
              {record.status_display || record.status}
            </Tag>
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: '#38bdf8', fontWeight: 600 }}>Đơn hàng:</span> {record.order_number || `DH-${record.id}`}
          </div>
        </div>

        {/* Body: Filtered Steps */}
        <div style={{ padding: '14px 16px', background: '#fff', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {steps.map((st) => {
            const hasDoc = !!st.doc
            const statusType = st.getStatusType(st.doc?.status)
            const theme = getStepBadgeTheme(statusType, hasDoc)

            return (
              <div
                key={st.key}
                onClick={(e) => {
                  if (hasDoc && st.doc.code) {
                    if (e.ctrlKey || e.metaKey) {
                      window.open(`${st.route}?search=${encodeURIComponent(st.doc.code)}`, '_blank')
                    } else {
                      navigate(`${st.route}?search=${encodeURIComponent(st.doc.code)}`)
                    }
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: hasDoc ? '#f8fafc' : '#ffffff',
                  border: `1px solid ${hasDoc ? '#e2e8f0' : '#f1f5f9'}`,
                  cursor: hasDoc ? 'pointer' : 'default',
                  transition: 'all 0.18s ease',
                }}
                onMouseEnter={(e) => {
                  if (hasDoc) {
                    e.currentTarget.style.background = '#f1f5f9'
                    e.currentTarget.style.borderColor = '#cbd5e1'
                    e.currentTarget.style.transform = 'translateX(2px)'
                  }
                }}
                onMouseLeave={(e) => {
                  if (hasDoc) {
                    e.currentTarget.style.background = '#f8fafc'
                    e.currentTarget.style.borderColor = '#e2e8f0'
                    e.currentTarget.style.transform = 'none'
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: '50%',
                      background: theme.bg,
                      color: theme.color,
                      border: `1px solid ${theme.border}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    {st.short}
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: '#64748b', lineHeight: 1.3, fontWeight: 500 }}>{st.label}</div>
                    {hasDoc ? (
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
                        {st.doc.code}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: '#94a3b8', fontStyle: 'italic' }}>
                        Chưa phát sinh
                      </div>
                    )}
                  </div>
                </div>

                {hasDoc ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Tag
                      style={{
                        margin: 0,
                        fontSize: 11,
                        fontWeight: 600,
                        background: theme.bg,
                        color: theme.color,
                        borderColor: theme.border,
                        borderRadius: 4,
                        padding: '1px 7px',
                      }}
                    >
                      {st.doc.status_display || st.doc.status}
                    </Tag>
                    <RightOutlined style={{ fontSize: 10, color: '#94a3b8' }} />
                  </div>
                ) : (
                  <span style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>—</span>
                )}
              </div>
            )
          })}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '10px 18px',
            background: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: 11, color: '#64748b', display: 'flex', alignItems: 'center', gap: 4 }}>
            <LinkOutlined style={{ color: '#94a3b8' }} /> Bấm vào mã để mở nhanh
          </span>
          <Button
            type="link"
            size="small"
            style={{ padding: 0, fontSize: 12, fontWeight: 600 }}
            onClick={() => {
              setSelectedOrder(record)
              setDrawerVisible(true)
            }}
          >
            Chi tiết đơn hàng →
          </Button>
        </div>
      </div>
    )
  }

  const columns = [
    {
      title: 'Mã đơn hàng',
      dataIndex: 'order_number',
      key: 'order_number',
      fixed: 'left',
      render: (val, record) => {
        const steps = getLifecycleSteps(record)
        const cellContent = (
          <Space align="start">
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: 'rgba(16, 185, 129, 0.1)',
                color: '#10b981',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                flexShrink: 0,
                marginTop: 2,
              }}
            >
              ĐH
            </div>
            <div>
              <Text
                strong
                style={{ color: '#2563eb', display: 'block', fontSize: 13, cursor: 'pointer' }}
                onClick={() => {
                  setSelectedOrder(record)
                  setDrawerVisible(true)
                }}
              >
                {val || `DH-${record.id}`}
              </Text>
              
              <Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 4 }}>
                {dayjs(record.created_at).format('DD/MM/YYYY')}
              </Text>

              {/* ── Mini-Badges Pipeline ── */}
              {steps.length > 0 && (
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  {steps.map((st) => {
                    const hasDoc = !!st.doc
                    const statusType = st.getStatusType(st.doc?.status)
                    const theme = getStepBadgeTheme(statusType, hasDoc)
                    return (
                      <span
                        key={st.key}
                        onClick={(e) => {
                          if (hasDoc && st.doc.code) {
                            e.stopPropagation()
                            navigate(`${st.route}?search=${encodeURIComponent(st.doc.code)}`)
                          }
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '2px 6px',
                          borderRadius: 4,
                          fontSize: 10,
                          fontWeight: 700,
                          lineHeight: '14px',
                          background: theme.bg,
                          color: theme.color,
                          border: `1px solid ${theme.border}`,
                          cursor: hasDoc ? 'pointer' : 'default',
                          transition: 'all 0.15s ease',
                          boxShadow: hasDoc ? '0 1px 2px rgba(0, 0, 0, 0.04)' : 'none',
                        }}
                        title={hasDoc ? `${st.label}: ${st.doc.code} (${st.doc.status_display || st.doc.status})` : `${st.label}: Chưa phát sinh`}
                      >
                        {st.short}
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
          </Space>
        )

        if (steps.length === 0) {
          return cellContent
        }

        return (
          <Popover
            placement="rightTop"
            content={renderLifecyclePopover(record, steps)}
            trigger={['hover']}
            overlayInnerStyle={{
              padding: 0,
              borderRadius: 12,
              overflow: 'hidden',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.15), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
              border: '1px solid #e2e8f0',
            }}
          >
            <div style={{ cursor: 'pointer' }}>
              {cellContent}
            </div>
          </Popover>
        )
      },
    },
    {
      title: 'Khách hàng',
      dataIndex: 'customer_name',
      key: 'customer_name',
      render: (val, r) => (
        <div>
          <Text strong style={{ display: 'block' }}>{val || '—'}</Text>
          {r.customer_phone && <Text type="secondary" style={{ fontSize: 12 }}>{r.customer_phone}</Text>}
        </div>
      ),
    },
    {
      title: 'Địa chỉ giao hàng',
      dataIndex: 'delivery_address',
      key: 'delivery_address',
      render: (val, r) => (
        <div style={{ maxWidth: 200, whiteSpace: 'normal', fontSize: 13 }}>
          {val || '-'}
          {r.delivery_map_link && (
            <div style={{ marginTop: 4 }}>
              <a href={r.delivery_map_link} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>
                <EnvironmentOutlined /> Xem bản đồ
              </a>
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Ngày GH dự kiến',
      dataIndex: 'installation_date',
      key: 'installation_date',
      render: (val) => val ? dayjs(val).format('DD/MM/YYYY') : '-',
    },
    {
      title: 'Số lượng SP',
      key: 'total_quantity',
      render: (_, record) => {
         return <Text strong>{Number(record.total_quantity || 0).toLocaleString()}</Text>;
      }
    },
    ...(isModuleActive('production') ? [{
      title: 'Nhà máy',
      dataIndex: 'factory_name',
      key: 'factory_name',
      render: (val) => val ? <Tag color="blue" style={{ whiteSpace: 'normal', maxWidth: 150 }}>{val}</Tag> : '-',
    }] : []),
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (st, r) => {
        const cfg = statusConfig[st] || { label: st, color: 'default' }
        const history = r.custom_data?.edit_history || []
        const latest = history.length > 0 ? history[history.length - 1] : null
        // Tìm bản ghi có diff_summary chi tiết hoặc lấy bản ghi mới nhất
        const lastWithDiff = [...history].reverse().find(h => h.diff_summary && !h.diff_summary.includes('Không đổi')) || latest
        const reason = latest?.reason || r.custom_data?.last_edit_reason || 'Cập nhật thông tin đơn hàng'
        const diffSummary = lastWithDiff?.diff_summary || r.custom_data?.last_edit_diff
        const editor = latest?.user_name || r.custom_data?.last_edit_user
        const editTime = latest?.timestamp || r.custom_data?.last_edit_time
        const hasEdit = Boolean(st === 'pending' && (r.custom_data?.last_edit_reason || latest))

        const tooltipContent = hasEdit ? (
          <div style={{ maxWidth: 360, padding: '4px 2px', lineHeight: 1.5 }}>
            <div style={{ fontWeight: 600, color: '#f59e0b', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6, borderBottom: '1px solid rgba(255,255,255,0.2)', paddingBottom: 4 }}>
              <EditOutlined /> Thông tin chỉnh sửa đơn hàng
            </div>
            {editor && (
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                <span style={{ color: '#94a3b8' }}>Người sửa:</span>{' '}
                <strong style={{ color: '#f8fafc' }}>{editor}</strong> {editTime && <span style={{ color: '#cbd5e1', fontSize: 11 }}>({editTime})</span>}
              </div>
            )}
            <div style={{ fontSize: 12, marginBottom: 4 }}>
              <span style={{ color: '#94a3b8' }}>Lý do sửa:</span>{' '}
              <span style={{ color: '#fbbf24', fontWeight: 600 }}>"{reason.replace(/^Trình duyệt lại:\s*/, '')}"</span>
            </div>
            {diffSummary && (
              <div style={{ fontSize: 12, color: '#f1f5f9', marginTop: 6, background: 'rgba(255,255,255,0.12)', padding: '6px 8px', borderRadius: 6, borderLeft: '3px solid #38bdf8' }}>
                <div style={{ color: '#38bdf8', fontWeight: 600, fontSize: 11, marginBottom: 2 }}>Biến động dữ liệu:</div>
                <div>{diffSummary}</div>
              </div>
            )}
            {history.length > 1 && (
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6, textAlign: 'right' }}>
                Đã sửa {history.length} lần (Bấm để xem chi tiết)
              </div>
            )}
          </div>
        ) : null

        return (
          <Space direction="vertical" size={2}>
            <Tag color={cfg.color} icon={cfg.icon}>{cfg.label}</Tag>
            {r.status === 'approved' && r.is_fulfillment_released === false && (
              <Tag
                color="gold"
                icon={<ClockCircleOutlined />}
                style={{ fontSize: 11, cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedOrder(r)
                  setDrawerVisible(true)
                }}
              >
                Chờ phát lệnh SX/XK
              </Tag>
            )}
            {r.has_missing_dimensions && ['pending', 'approved'].includes(r.status) && r.is_fulfillment_released === false && (
              <Tag color="orange" icon={<WarningOutlined />} style={{ fontSize: 11 }}>
                Thiếu kích thước ({(r.missing_dimensions_items || []).length})
              </Tag>
            )}
            {hasEdit && (
              <Tooltip title={tooltipContent} placement="topLeft" overlayStyle={{ maxWidth: 380 }}>
                <Tag
                  color="orange"
                  icon={<EditOutlined />}
                  style={{ fontSize: 11, cursor: 'pointer' }}
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelectedOrder(r)
                    setDrawerVisible(true)
                  }}
                >
                  {r.status === 'approved' && r.is_fulfillment_released === false ? 'Đã cập nhật thông số' : 'Đã sửa (Chờ duyệt lại)'}
                </Tag>
              </Tooltip>
            )}
            {r.is_fulfillment_released !== false && isModuleActive('inventory') && r.needs_export_request && ['fully_paid', 'deposit_paid', 'credit_approved'].includes(r.financial_status) && (
              <Tag color="error" icon={<WarningOutlined />} style={{ fontSize: 11, cursor: 'pointer' }} onClick={(e) => {
                e.stopPropagation()
                setSelectedOrder(r)
                setDrawerVisible(true)
              }}>
                Chưa có lệnh XK
              </Tag>
            )}
            {r.is_fulfillment_released !== false && isModuleActive('inventory') && r.has_pending_export && (
              <Tag color="error" icon={<WarningOutlined />} style={{ fontSize: 11, cursor: 'pointer' }} onClick={(e) => {
                e.stopPropagation()
                setSelectedOrder(r)
                setDrawerVisible(true)
              }}>
                Đang đợi duyệt xuất kho
              </Tag>
            )}
            {r.is_fulfillment_released !== false && isModuleActive('production') && !r.has_production_order && !r.has_pending_export && ['fully_paid', 'deposit_paid', 'credit_approved'].includes(r.financial_status) && ['approved', 'completed'].includes(r.status) && (
              <Tag color="error" icon={<WarningOutlined />} style={{ fontSize: 11, cursor: 'pointer' }} onClick={(e) => {
                e.stopPropagation()
                setSelectedOrder(r)
                setDrawerVisible(true)
              }}>
                Thiếu lệnh SX
              </Tag>
            )}
          </Space>
        )
      },
    },
    {
      title: 'Thanh toán & Công nợ',
      key: 'financial_status',
      render: (_, r) => {
        if (!r.financial_status) return '-'
        return (
          <Tag color={r.financial_status === 'fully_paid' ? 'success' : r.financial_status === 'deposit_paid' ? 'processing' : 'warning'} style={{ fontSize: 11 }}>
            {r.has_pending_credit_request 
              ? 'Chờ duyệt kho nợ' 
              : (r.financial_status === 'deposit_paid' && Number(r.paid_amount) > 0 
                  ? `Đã thu ${r.total_amount ? Math.round((Number(r.paid_amount) / Number(r.total_amount)) * 100) : 0}% (${Number(r.paid_amount).toLocaleString()}đ)` 
                  : r.financial_status_display || 'Chờ cọc')}
          </Tag>
        )
      }
    },
    {
      title: 'Đối tượng TT',
      dataIndex: 'payment_target',
      key: 'payment_target',
      render: (val) => val === 'company' ? 'Công ty' : (val === 'personal' ? 'Cá nhân' : '-'),
    },
    {
      title: 'Người tạo / duyệt',
      key: 'people',
      render: (_, r) => (
        <div>
          <div><Text type="secondary" style={{ fontSize: 12 }}>Tạo:</Text> <Tag color="blue">{r.created_by_name || '—'}</Tag></div>
          {r.status === 'pending' ? (
            <>
              <div style={{ marginTop: 2 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Chờ duyệt:</Text>{' '}
                <Tag color={r.pending_approver_name ? 'gold' : 'default'}>
                  {r.pending_approver_name || 'Duyệt chung'}
                </Tag>
              </div>
              {r.approved_by_name && (
                <div style={{ marginTop: 2 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>Duyệt trước:</Text>{' '}
                  <Tag color="default">{r.approved_by_name}</Tag>
                </div>
              )}
            </>
          ) : r.approved_by_name ? (
            <div style={{ marginTop: 2 }}><Text type="secondary" style={{ fontSize: 12 }}>Duyệt:</Text> <Tag color="green">{r.approved_by_name}</Tag></div>
          ) : null}
        </div>
      ),
    },
    {
      title: 'Tổng tiền',
      dataIndex: 'total_amount',
      key: 'total_amount',
      align: 'right',
      render: (val) => (
        <Text strong style={{ color: '#16a34a', fontSize: 15 }}>
          {Number(val || 0).toLocaleString('vi-VN')} đ
        </Text>
      ),
    },
    {
      title: 'Hành động',
      key: 'action',
      align: 'right',
      render: (_, record) => renderOrderActions(record),
    },
  ]

  return (
    <section>
      {contextHolder}

      {/* ── Page Header & Stats ────────────────────────────────────────── */}
      <Row justify="space-between" align="middle" gutter={[12, 12]} style={{ marginBottom: isMobile ? 14 : 24 }}>
        <Col xs={24} md={12}>
          <Title level={3} style={{ margin: 0, fontWeight: 800 }}>
            <FileDoneOutlined style={{ color: '#10b981', marginRight: 10 }} />
            Quản lý Đơn hàng
          </Title>
          <Text type="secondary">
            Điều phối đơn hàng, xét duyệt tự động kích hoạt xuất kho và phát lệnh sản xuất.
          </Text>
        </Col>
        <Col xs={24} md={12} style={{ textAlign: isMobile ? 'left' : 'right' }}>
          <Space wrap style={{ justifyContent: isMobile ? 'flex-start' : 'flex-end' }}>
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
                         const opt = ALL_COLUMNS_OPTIONS.find(o => o.value === colKey);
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
              <Button size="large" icon={<TableOutlined />} />
            </Popover>
            {isCompanyAdmin && (
              <Button 
                onClick={() => setGlobalColumnModalVisible(true)} 
                icon={<SettingOutlined />} 
                style={{ borderRadius: 10, height: 40 }} 
                title="Cấu hình cột hiển thị (Toàn Công ty)"
              />
            )}
            {canExportExcel && (
              <Button
                size={isMobile ? 'middle' : 'large'}
                icon={<FileExcelOutlined />}
                loading={exportingExcel}
                onClick={handleExportAccountingExcel}
                style={{
                  borderRadius: 10,
                  fontWeight: 600,
                  color: '#15803d',
                  borderColor: '#86efac',
                  background: '#f0fdf4',
                }}
              >
                {selectedRowKeys.length > 0 ? `Xuất Bảng Kê (${selectedRowKeys.length} đơn)` : 'Xuất Bảng Kê Excel'}
              </Button>
            )}
            {canCreate && (
              <Button
                type="primary"
                size="large"
                icon={<PlusOutlined />}
                onClick={() => openModal()}
                style={{
                  borderRadius: 10,
                  fontWeight: 600,
                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)',
                }}
              >
                Tạo Đơn Hàng Mới
              </Button>
            )}
          </Space>
        </Col>
      </Row>

      {/* ── Cards Thống Kê (Minimal Premium) ─────────────────────────────── */}
      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        {/* Card 1: Chờ xét duyệt */}
        <Col xs={24} sm={12} md={6}>
          <div style={{
            background: '#ffffff',
            borderRadius: 12,
            padding: '16px 20px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 2px 8px rgba(0,0,0,0.02)',
            display: 'flex',
            flexDirection: 'column',
            transition: 'all 0.2s ease',
            cursor: 'default',
          }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = '#fcd34d'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(245,158,11,0.08)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.02)'; }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>Chờ xét duyệt</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: '#fffbeb', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ClockCircleOutlined style={{ color: '#f59e0b', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#b45309', lineHeight: 1, fontFamily: "'Inter', sans-serif" }}>{totalPending}</div>
            </div>
          </div>
        </Col>

        {/* Card 2: Đã duyệt / Đang SX */}
        <Col xs={24} sm={12} md={6}>
          <div style={{
            background: '#ffffff',
            borderRadius: 12,
            padding: '16px 20px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 2px 8px rgba(0,0,0,0.02)',
            display: 'flex',
            flexDirection: 'column',
            transition: 'all 0.2s ease',
            cursor: 'default',
          }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = '#93c5fd'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(59,130,246,0.08)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.02)'; }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>Đã duyệt / Đang SX</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FileTextOutlined style={{ color: '#3b82f6', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#1d4ed8', lineHeight: 1, fontFamily: "'Inter', sans-serif" }}>{totalApproved}</div>
            </div>
          </div>
        </Col>

        {/* Card 3: Hoàn thành */}
        <Col xs={24} sm={12} md={6}>
          <div style={{
            background: '#ffffff',
            borderRadius: 12,
            padding: '16px 20px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 2px 8px rgba(0,0,0,0.02)',
            display: 'flex',
            flexDirection: 'column',
            transition: 'all 0.2s ease',
            cursor: 'default',
          }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = '#86efac'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(34,197,94,0.08)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.02)'; }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>Hoàn thành</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckCircleOutlined style={{ color: '#22c55e', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#15803d', lineHeight: 1, fontFamily: "'Inter', sans-serif" }}>{totalCompleted}</div>
            </div>
          </div>
        </Col>

        {/* Card 4: Doanh thu ghi nhận */}
        <Col xs={24} sm={12} md={6}>
          <div style={{
            background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
            borderRadius: 12,
            padding: '16px 20px',
            border: '1px solid #334155',
            boxShadow: '0 4px 12px rgba(15,23,42,0.15)',
            display: 'flex',
            flexDirection: 'column',
            transition: 'all 0.2s ease',
            cursor: 'default',
          }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 8px 16px rgba(15,23,42,0.25)'; }}
            onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(15,23,42,0.15)'; }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#94a3b8' }}>Doanh thu ghi nhận</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(245, 158, 11, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FileDoneOutlined style={{ color: '#f59e0b', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: totalRevenue >= 1e9 ? 22 : 26, fontWeight: 700, color: '#fbbf24', lineHeight: 1, fontFamily: "'Inter', sans-serif", letterSpacing: '-0.02em' }}>
                {totalRevenue.toLocaleString('vi-VN')} đ
              </div>
            </div>
          </div>
        </Col>
      </Row>

      {/* ── Pending Orders Notification ───────────────────────────────── */}
      {(stats.global_pending || 0) > 0 && (
        <div style={{ marginBottom: 16, padding: isMobile ? '12px 14px' : '16px 20px', background: 'linear-gradient(135deg, #fff1f2 0%, #ffe4e6 100%)', borderRadius: 12, border: '1px solid #fecdd3', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, boxShadow: '0 4px 12px rgba(225, 29, 72, 0.1)' }}>
          <Space size={16}>
            <div style={{ background: '#f43f5e', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 10px rgba(244, 63, 94, 0.3)' }}>
              <AlertOutlined style={{ color: '#fff', fontSize: 20 }} />
            </div>
            <Space direction="vertical" size={0}>
              <Text strong style={{ color: '#be123c', fontSize: 16 }}>
                Bạn có {stats.global_pending} đơn hàng đang chờ phê duyệt!
              </Text>
              <Text type="secondary" style={{ color: '#9f1239', fontSize: 13 }}>
                Vui lòng kiểm tra và phê duyệt để tiếp tục xử lý đơn hàng.
              </Text>
            </Space>
          </Space>
          <Button
            type="primary"
            danger
            size="middle"
            onClick={() => setStatusFilter('pending')}
            style={{ fontWeight: 600, borderRadius: 8, padding: '0 24px', height: 40 }}
          >
            Xem danh sách
          </Button>
        </div>
      )}

      {/* ── Search & Filter Bar ────────────────────────────────────────── */}
      <Card
        style={{
          borderRadius: 12,
          marginBottom: 24,
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
        }}
        bodyStyle={{ padding: 16 }}
      >
        <Row gutter={[16, 16]} align="middle">
          <Col xs={24} sm={12} md={5}>
            <Input
              placeholder="Tìm theo mã đơn hàng, tên khách hàng..."
              prefix={<SearchOutlined style={{ color: '#94a3b8' }} />}
              value={searchInput}
              onChange={handleSearchChange}
              allowClear
              style={{ borderRadius: 8 }}
            />
          </Col>
          <Col xs={24} sm={12} md={4}>
            <Select
              placeholder="Tình trạng Đơn hàng"
              value={statusFilter || undefined}
              onChange={(val) => setStatusFilter(val || '')}
              allowClear
              style={{ width: '100%' }}
            >
              <Option value="pending"><Badge status="warning" text="Chờ duyệt" /></Option>
              <Option value="approved"><Badge status="processing" text="Đã được duyệt" /></Option>
              <Option value="rejected"><Badge status="error" text="Đã từ chối" /></Option>
              <Option value="cancelled"><Badge status="default" text="Đã hủy" /></Option>
              <Option value="completed"><Badge status="success" text="Hoàn thành" /></Option>
            </Select>
          </Col>
          <Col xs={24} sm={12} md={4}>
            <Select
              placeholder="Thanh toán & Công nợ"
              value={financialFilter || undefined}
              onChange={(val) => setFinancialFilter(val || '')}
              allowClear
              style={{ width: '100%' }}
            >
              <Option value="unpaid"><Badge status="default" text="Chờ thanh toán / Chờ cọc" /></Option>
              <Option value="deposit_paid"><Badge status="processing" text="Đã cọc" /></Option>
              <Option value="fully_paid"><Badge status="success" text="Đã thanh toán đủ" /></Option>
              <Option value="credit_approved"><Badge status="warning" text="Duyệt xuất nợ ngoại lệ" /></Option>
              <Option value="pending_credit"><Badge status="error" text="Đang chờ duyệt kho nợ" /></Option>
            </Select>
          </Col>
          <Col xs={24} sm={12} md={3}>
            <Select
              placeholder="Đối tượng TT"
              value={paymentTargetFilter || undefined}
              onChange={(val) => setPaymentTargetFilter(val || '')}
              allowClear
              style={{ width: '100%' }}
            >
              <Option value="personal">Cá nhân</Option>
              <Option value="company">Công ty</Option>
            </Select>
          </Col>
          <Col xs={24} sm={12} md={4}>
            <Select
              placeholder="Vận hành Kho"
              value={exportFilter || undefined}
              onChange={(val) => setExportFilter(val || '')}
              allowClear
              style={{ width: '100%' }}
            >
              <Option value="pending_release"><Badge status="warning" text="Chờ phát lệnh SX/XK" /></Option>
              <Option value="rejected"><Badge status="error" text="Chưa có lệnh XK" /></Option>
              <Option value="pending_export"><Badge status="error" text="Đang đợi duyệt xuất kho" /></Option>
            </Select>
          </Col>
          <Col xs={24} sm={12} md={4}>
            <Select
              placeholder="Sale phụ trách"
              value={salesFilter || undefined}
              onChange={(val) => setSalesFilter(val || '')}
              allowClear
              showSearch
              filterOption={(input, option) =>
                (option?.children ?? '').toLowerCase().includes(input.toLowerCase())
              }
              style={{ width: '100%' }}
            >
              {salesUsers.map(u => (
                <Option key={u.id} value={u.id}>{u.full_name || u.email}</Option>
              ))}
            </Select>
          </Col>
        </Row>
      </Card>

      {/* ── Order Table ────────────────────────────────────────────────── */}
      <Card
        style={{
          borderRadius: 12,
          boxShadow: '0 4px 16px rgba(0,0,0,0.05)',
        }}
        bodyStyle={{ padding: 0 }}
      >
        {isMobile ? (
          <List
            dataSource={filteredOrders}
            loading={loading}
            pagination={{ 
              current: currentPage,
              pageSize: pageSize,
              total: totalCount,
              showSizeChanger: false,
              size: 'small', 
              showTotal: (total) => `Tổng cộng ${total} đơn hàng`,
              onChange: (page) => fetchOrders(page)
            }}
            renderItem={(record) => {
              const cfg = statusConfig[record.status] || { label: record.status, color: 'default' }
              return (
                <List.Item
                  style={{ padding: '16px', borderBottom: '1px solid #f0f0f0', display: 'block' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, alignItems: 'center' }}>
                    <div>
                      <Text strong style={{ color: '#2563eb', display: 'block' }}>{record.order_number}</Text>
                      {record.quotation_detail?.quotation_number && (
                        <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 2 }}>
                          Báo giá: <Text strong style={{ color: '#8b5cf6' }}>{record.quotation_detail.quotation_number}</Text>
                        </Text>
                      )}
                    </div>
                    <Space size={6} wrap style={{ justifyContent: 'flex-end' }}>
                      <Tag color={cfg.color} icon={cfg.icon} style={{ margin: 0 }}>{cfg.label}</Tag>
                      {record.status === 'approved' && record.is_fulfillment_released === false && (
                        <Tag color="gold" icon={<ClockCircleOutlined />} style={{ margin: 0 }}>Chờ phát lệnh SX/XK</Tag>
                      )}
                    </Space>
                  </div>
                  <div style={{ marginBottom: 4 }}>
                    <Text type="secondary" style={{ fontSize: 13 }}>Khách hàng: </Text>
                    <Text strong>{record.customer_name || 'Khách lẻ'}</Text>
                  </div>
                  <div style={{ marginBottom: 4 }}>
                    <Text type="secondary" style={{ fontSize: 13 }}>Ngày tạo: </Text>
                    <Text>{dayjs(record.created_at).format('DD/MM/YYYY')}</Text>
                  </div>
                  {record.status === 'pending' && (
                    <div style={{ marginBottom: 4 }}>
                      <Text type="secondary" style={{ fontSize: 13 }}>Chờ duyệt: </Text>
                      <Tag color={record.pending_approver_name ? 'gold' : 'default'} style={{ margin: 0 }}>
                        {record.pending_approver_name || 'Duyệt chung'}
                      </Tag>
                    </div>
                  )}
                  <div style={{ marginBottom: 12 }}>
                    <Text type="secondary" style={{ fontSize: 13 }}>Tổng tiền: </Text>
                    <Text strong style={{ color: '#16a34a', fontSize: 15 }}>{Number(record.total_amount || 0).toLocaleString('vi-VN')} đ</Text>
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {renderOrderActions(record)}
                  </div>
                </List.Item>
              )
            }}
          />
        ) : (
          <Table
            scroll={{ x: 'max-content' }}
            sticky={{ offsetHeader: 0, getContainer: () => document.getElementById('main-content-scroll') }}
            rowSelection={canExportExcel ? { selectedRowKeys, onChange: setSelectedRowKeys } : undefined}
            columns={effectiveAvailableOptionsOrder.filter(k => effectiveVisibleColumns.includes(k)).map(k => columns.find(c => c.key === k)).filter(Boolean)}
            dataSource={filteredOrders}
            rowKey="id"
            loading={loading}
            onChange={(pagination) => {
              if (pagination.current !== currentPage) {
                fetchOrders(pagination.current)
              }
            }}
            pagination={{
              current: currentPage,
              pageSize: pageSize,
              total: totalCount,
              showSizeChanger: false,
              showTotal: (total, range) => `${range[0]}-${range[1]} của ${total} đơn hàng`,
            }}
          />
        )}
      </Card>

      {/* ── Modal Add / Edit Order ─────────────────────────────────────── */}
      <Modal
        title={
          <Space>
            <FileDoneOutlined style={{ color: '#10b981' }} />
            <Text strong style={{ fontSize: 18 }}>
              {editingOrder ? `Chỉnh sửa Đơn hàng (${editingOrder.order_number})` : 'Tạo Đơn Hàng Mới'}
            </Text>
          </Space>
        }
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText="Lưu Đơn Hàng"
        cancelText="Hủy"
        width={(() => {
          const et = getEffectiveTemplate(editingOrder)
          const isLand = et?.code === 'production_landscape_a4' || et?.layout_config?.paper_orientation === 'landscape'
          return isLand ? 1050 : 850
        })()}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="customer"
                label="Khách hàng"
                rules={[{ required: companySettings?.require_order_customer, message: 'Vui lòng chọn khách hàng' }]}
              >
                <Select
                  showSearch
                  placeholder="Chọn hoặc tìm kiếm khách hàng..."
                  filterOption={false}
                  onSearch={handleCustomerSearch}
                  notFoundContent={fetchingCustomers ? null : 'No data'}
                  loading={fetchingCustomers}
                  onFocus={() => { if (customers.length === 0) fetchCustomerOptions() }}
                >
                  {customers.map((c) => (
                    <Option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''}
                    </Option>
                  ))}
                </Select>
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item 
                name="delivery_address" 
                label="Địa chỉ giao hàng" 
                rules={[{ required: companySettings?.require_order_delivery_address, message: 'Vui lòng nhập địa chỉ giao hàng' }]}
                style={{ marginBottom: showMapLink ? 8 : 24 }}
              >
                <Input placeholder="Nhập địa chỉ giao hàng cụ thể..." />
              </Form.Item>
              {!showMapLink ? (
                <div style={{ marginTop: -16, marginBottom: 24 }}>
                  <Button type="dashed" size="small" icon={<PlusOutlined />} onClick={() => setShowMapLink(true)}>
                    Thêm định vị giao hàng
                  </Button>
                </div>
              ) : (
                <Form.Item 
                  name="delivery_map_link" 
                  rules={[{ type: 'url', message: 'Vui lòng nhập đường dẫn hợp lệ' }]}
                >
                  <Input placeholder="Dán link Google Maps (tuỳ chọn)" allowClear />
                </Form.Item>
              )}
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={isModuleActive('production') ? 8 : 12}>
              <Form.Item name="status" label="Trạng thái">
                <Select disabled={!canApprove || ['pending', 'rejected'].includes(editingOrder?.status)}>
                  <Option value="pending">Chờ duyệt</Option>
                  <Option value="approved">Đã được duyệt</Option>
                  <Option value="rejected">Đã từ chối</Option>
                  <Option value="cancelled">Đã hủy</Option>
                  <Option value="completed">Hoàn thành</Option>
                </Select>
              </Form.Item>
            </Col>
            <Col xs={24} md={isModuleActive('production') ? 8 : 12}>
              <Form.Item name="installation_date" label="Ngày giao hàng dự kiến" rules={[{ required: companySettings?.require_order_installation_date, message: 'Vui lòng chọn ngày giao hàng' }]}>
                <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" />
              </Form.Item>
            </Col>
            {isModuleActive('production') && (
              <Col xs={24} md={8}>
                <Form.Item name="factory" label="Nhà máy sản xuất (Dự kiến)" rules={[{ required: companySettings?.require_order_factory, message: 'Vui lòng chọn nhà máy' }]}>
                  <Select placeholder="Chọn nhà máy (tùy chọn)..." allowClear>
                    {factories.map(f => (
                      <Option key={f.id} value={f.id}>{f.name}</Option>
                    ))}
                  </Select>
                </Form.Item>
              </Col>
            )}
          </Row>
          {(() => {
            const activeExportDoc = (editingOrder?.linked_documents?.export && editingOrder.linked_documents.export.status !== 'rejected')
              ? editingOrder.linked_documents.export
              : null
            const isExportLocked = !!activeExportDoc

            return (
              <>
                {isExportLocked && (
                  <Alert
                    type="warning"
                    showIcon
                    icon={<ExclamationCircleOutlined style={{ fontSize: 20, color: '#d97706', marginTop: 2 }} />}
                    style={{
                      margin: '16px 0',
                      border: '1px solid #fde68a',
                      background: '#fffbeb',
                      borderRadius: 10,
                      padding: '12px 16px',
                    }}
                    message={
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <Text strong style={{ color: '#92400e', fontSize: 14 }}>
                          Đơn hàng đã liên kết Phiếu xuất kho: {activeExportDoc.code} ({activeExportDoc.status_display})
                        </Text>
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          onClick={() => {
                            setModalVisible(false)
                            navigate(`/inventory?search=${activeExportDoc.code}`)
                          }}
                          style={{ fontWeight: 600, borderColor: '#d97706', color: '#b45309' }}
                        >
                          Mở phiếu xuất kho tại Kho vận →
                        </Button>
                      </div>
                    }
                    description={
                      <div style={{ color: '#b45309', fontSize: 13, marginTop: 4, lineHeight: 1.5 }}>
                        Danh mục sản phẩm, đơn vị tính và số lượng đã được <strong>khóa (chỉ đọc)</strong> để đảm bảo đồng bộ với Kho vận.
                        Nếu cần thay đổi danh mục hoặc số lượng sản phẩm, vui lòng liên hệ Thủ kho/Quản trị viên thực hiện <strong>Hủy phiếu xuất kho</strong> trước tại màn hình Quản lý Kho vận.
                      </div>
                    }
                  />
                )}

                <Divider style={{ margin: '12px 0' }}>
                  <Space>
                    <Text strong>Bảng Tính Chi Tiết Hạng Mục (Mẫu: {companyTemplate?.name || 'Tiêu chuẩn'})</Text>
                    <Tag color="blue">{formItems.length} dòng</Tag>
                    {isExportLocked && (
                      <Tag color="warning" icon={<LockOutlined />}>
                        Đang khóa chỉnh sửa do đã xuất kho
                      </Tag>
                    )}
                  </Space>
                </Divider>

                <div
                  style={{
                    marginBottom: 16,
                    border: isExportLocked ? '1px dashed #f59e0b' : '1px solid #e2e8f0',
                    borderRadius: 8,
                    overflow: 'hidden',
                    background: isExportLocked ? '#fcfbf7' : '#fff',
                  }}
                >
                  <div style={{ pointerEvents: isExportLocked ? 'none' : 'auto', opacity: isExportLocked ? 0.85 : 1 }}>
                    <DndContext sensors={sensors} modifiers={[restrictToVerticalAxis]} onDragEnd={(e) => !isExportLocked && handleDragEnd(e, formItems, setFormItems)}>
                      <SortableContext items={formItems.map(i => i.key)} strategy={verticalListSortingStrategy}>
                        <Table
                          components={{ body: { row: DraggableBodyRow } }}
                          dataSource={formItems}
                          columns={getItemColumns()}
                          rowKey="key"
                          pagination={false}
                          size="small"
                          scroll={{ x: 'max-content' }}
                        />
                      </SortableContext>
                    </DndContext>
                  </div>
                </div>

                <Button
                  type="dashed"
                  onClick={handleAddLine}
                  block
                  icon={<PlusOutlined />}
                  disabled={isExportLocked}
                  style={{ marginBottom: 20, opacity: isExportLocked ? 0.6 : 1 }}
                >
                  {isExportLocked ? 'Đã khóa thêm sản phẩm (Đơn hàng đã phát sinh xuất kho)' : 'Thêm dòng sản phẩm / hạng mục mới'}
                </Button>

                <Divider style={{ margin: '12px 0' }}>
                  <Space>
                    <Text strong>Dịch Vụ & Chi Phí Phát Sinh</Text>
                    <Tag color="blue">{serviceItems.length} dịch vụ</Tag>
                    {isExportLocked && (
                      <Tag color="warning" icon={<LockOutlined />}>
                        Chỉ đọc
                      </Tag>
                    )}
                  </Space>
                </Divider>

                <div
                  style={{
                    marginBottom: 16,
                    border: isExportLocked ? '1px dashed #f59e0b' : '1px solid #e2e8f0',
                    borderRadius: 8,
                    overflow: 'hidden',
                    background: isExportLocked ? '#fcfbf7' : '#fff',
                  }}
                >
                  <div style={{ pointerEvents: isExportLocked ? 'none' : 'auto', opacity: isExportLocked ? 0.85 : 1 }}>
                    <DndContext sensors={sensors} modifiers={[restrictToVerticalAxis]} onDragEnd={(e) => !isExportLocked && handleDragEnd(e, serviceItems, setServiceItems)}>
                      <SortableContext items={serviceItems.map(i => i.key)} strategy={verticalListSortingStrategy}>
                        <Table
                          components={{ body: { row: DraggableBodyRow } }}
                          dataSource={serviceItems}
                          columns={getServiceItemColumns()}
                          rowKey="key"
                          pagination={false}
                          size="small"
                          scroll={{ x: 'max-content' }}
                        />
                      </SortableContext>
                    </DndContext>
                  </div>
                </div>

                <Button
                  type="dashed"
                  onClick={handleAddServiceLine}
                  block
                  icon={<PlusOutlined />}
                  disabled={isExportLocked}
                  style={{ marginBottom: 20, opacity: isExportLocked ? 0.6 : 1 }}
                >
                  {isExportLocked ? 'Đã khóa thêm dịch vụ (Đơn hàng đã phát sinh xuất kho)' : 'Thêm dịch vụ / chi phí phát sinh'}
                </Button>
              </>
            )
          })()}

          <Card size="small" style={{ background: '#f8fafc', borderRadius: 8, marginBottom: 16 }}>
            {(() => {
              const effTmpl = getEffectiveTemplate(editingOrder);
              const totalsBlock = effTmpl?.layout_config?.blocks?.find(b => b.type === 'totals')?.props || {};
              const showShipping = totalsBlock.showShippingFee !== false;
              const showInstallation = totalsBlock.showInstallationFee !== false;
              const showDiscount = totalsBlock.showDiscount !== false;
              const showVAT = totalsBlock.showVAT !== false;
              return (
                <Row gutter={16} align="bottom" justify="end">
                  {showShipping && (
                    <Col xs={24} sm={4}>
                      <Form.Item name="shipping_fee" label="Phí vận chuyển" style={{ marginBottom: 8 }}>
                        <InputNumber min={0} step={50000} style={{ width: '100%' }} formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(v) => v.replace(/\$\s?|(,*)/g, '')} />
                      </Form.Item>
                    </Col>
                  )}
                  {showInstallation && (
                    <Col xs={24} sm={4}>
                      <Form.Item name="installation_fee" label="Phí thi công" style={{ marginBottom: 8 }}>
                        <InputNumber min={0} step={50000} style={{ width: '100%' }} formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(v) => v.replace(/\$\s?|(,*)/g, '')} />
                      </Form.Item>
                    </Col>
                  )}
                  {showDiscount && (
                    <Col xs={24} sm={4}>
                      <Form.Item name="discount_total" label="Chiết khấu" style={{ marginBottom: 8 }}>
                        <InputNumber min={0} step={10000} style={{ width: '100%' }} formatter={(val) => `${val}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(val) => val.replace(/\$\s?|(,*)/g, '')} />
                      </Form.Item>
                    </Col>
                  )}
                  {showVAT && (
                    <Col xs={24} sm={4}>
                      <Form.Item name="vat_rate" label="% VAT" style={{ marginBottom: 8 }}>
                        <InputNumber min={0} max={100} step={1} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                  )}
                  <Col xs={24} sm={8}>
                    <Form.Item shouldUpdate noStyle>
                      {() => {
                        const shipping = Number(form.getFieldValue('shipping_fee') || 0)
                        const install = Number(form.getFieldValue('installation_fee') || 0)
                        const discount = Number(form.getFieldValue('discount_total') || 0)
                        const vatRate = Number(form.getFieldValue('vat_rate') || 0)
                        const subtotal = calculateModalTotal()
                        const vatAmount = (subtotal * vatRate) / 100.0
                        const total = Math.max(0, subtotal + vatAmount + shipping + install - discount)
                        return (
                          <div style={{ textAlign: 'right', paddingRight: 8, marginBottom: 8 }}>
                            <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>Tổng Trước Thuế: {subtotal.toLocaleString('vi-VN')} đ</Text>
                            <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>Tiền VAT: {vatAmount.toLocaleString('vi-VN')} đ</Text>
                            <Text strong style={{ fontSize: 18, color: '#e11d48', display: 'block', marginTop: 4 }}>
                              Tổng: {total.toLocaleString('vi-VN')} đ
                            </Text>
                          </div>
                        )
                      }}
                    </Form.Item>
                  </Col>
                </Row>
              );
            })()}
          </Card>

          <Row gutter={16}>
            <Col xs={24} sm={6}>
              <Form.Item name="delivery_time" label="Thời gian giao hàng">
                <Input placeholder="9 - 10 ngày..." />
              </Form.Item>
            </Col>
            <Col xs={24} sm={6}>
              <Form.Item name="warranty_months" label="Bảo hành (tháng)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={6}>
              <Form.Item name="validity_days" label="Hiệu lực giá (ngày)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={6}>
              <Form.Item name="payment_target" label="Đối tượng thanh toán">
                <Radio.Group>
                  <Radio value="personal">Cá nhân</Radio>
                  <Radio value="company">Công ty</Radio>
                </Radio.Group>
              </Form.Item>
            </Col>
          </Row>

          <Card size="small" title="Tiến độ thanh toán (Tự động chuyển sang Công nợ)" style={{ marginBottom: 16 }}>
            <Form.List name="payment_terms_schedule">
              {(fields, { add, remove }) => (
                <>
                  {fields.map(({ key, name, ...restField }) => (
                    <Row key={key} gutter={16} align="middle" style={{ marginBottom: 8 }}>
                      <Col xs={24} sm={8}>
                        <Form.Item
                          {...restField}
                          name={[name, 'title']}
                          rules={[{ required: true, message: 'Nhập tên đợt' }]}
                          style={{ marginBottom: 0 }}
                        >
                          <Input placeholder="VD: Đặt cọc lần 1" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={6}>
                        <Form.Item
                          {...restField}
                          name={[name, 'percentage']}
                          rules={[{ required: true, message: 'Nhập %' }]}
                          style={{ marginBottom: 0 }}
                        >
                          <InputNumber placeholder="%" min={0} max={100} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={8}>
                        <Form.Item
                          {...restField}
                          name={[name, 'type']}
                          rules={[{ required: true, message: 'Chọn loại' }]}
                          style={{ marginBottom: 0 }}
                        >
                          <Select>
                            <Option value="deposit">Đặt cọc</Option>
                            <Option value="before_delivery">Trước giao hàng</Option>
                            <Option value="after_delivery">Sau giao hàng / Lắp đặt</Option>
                            <Option value="warranty">Bảo hành</Option>
                          </Select>
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={2}>
                        {fields.length > 1 && (
                          <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(name)} />
                        )}
                      </Col>
                    </Row>
                  ))}
                  <Button type="dashed" onClick={() => add({ title: '', percentage: 0, type: 'deposit' })} block icon={<PlusOutlined />} style={{ marginTop: 8 }}>
                    Thêm đợt thanh toán
                  </Button>
                  <Form.Item shouldUpdate noStyle>
                    {() => {
                      const pt = form.getFieldValue('payment_terms_schedule') || []
                      const totalPercentage = pt.reduce((sum, item) => sum + Number(item?.percentage || 0), 0)
                      if (pt.length > 0 && Math.abs(totalPercentage - 100) > 0.01) {
                        return (
                          <div style={{ marginTop: 12, padding: '8px 12px', background: '#fef2f2', border: '1px solid #f87171', borderRadius: 4 }}>
                            <Text type="danger" strong>
                              <AlertOutlined style={{ marginRight: 8 }} /> 
                              Cảnh báo: Tổng % các đợt thanh toán hiện tại là {totalPercentage}%. (Bắt buộc phải đúng 100%)
                            </Text>
                          </div>
                        )
                      }
                      return null
                    }}
                  </Form.Item>
                </>
              )}
            </Form.List>
          </Card>


          <Form.Item name="notes" label="Ghi chú thi công & giao hàng">
            <TextArea
              rows={3}
              placeholder="VD: Giao hàng tận công trình, kiểm tra số đo thực tế trước khi cắt nhôm..."
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* ── Modal Xác nhận Sửa Đơn Hàng & Nhập Lý Do (Phương án 3) ── */}
      <Modal
        title={
          <Space>
            <EditOutlined style={{ color: '#2563eb' }} />
            <span>Xác nhận cập nhật & Trình duyệt lại đơn hàng</span>
          </Space>
        }
        open={confirmEditModalVisible}
        onCancel={() => setConfirmEditModalVisible(false)}
        onOk={handleConfirmSaveWithReason}
        confirmLoading={submitting}
        okText="Xác nhận & Gửi duyệt"
        cancelText="Quay lại sửa tiếp"
        width={600}
        destroyOnClose
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="Đơn hàng sẽ chuyển sang trạng thái Chờ duyệt lại"
          description="Đơn hàng này đã từng được duyệt hoặc đang trong quy trình xét duyệt. Khi bạn lưu thay đổi, hệ thống sẽ tự động gửi yêu cầu phê duyệt mới tới Quản lý / Giám đốc kèm theo lý do bạn giải trình dưới đây."
        />

        {/* Thẻ tóm tắt biến động (Auto-Diff) */}
        <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', marginBottom: 16 }}>
          <div style={{ fontWeight: 600, color: '#334155', marginBottom: 10, fontSize: 13 }}>
            📊 Tóm tắt biến động dữ liệu:
          </div>
          <Row gutter={[16, 12]}>
            <Col xs={24} sm={12}>
              <div style={{ fontSize: 12, color: '#64748b' }}>Tổng tiền đơn hàng:</div>
              <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 13, marginTop: 2 }}>
                {editDiffStats.oldTotal.toLocaleString('vi-VN')} đ ➜ {editDiffStats.newTotal.toLocaleString('vi-VN')} đ
              </div>
              {editDiffStats.diffTotal !== 0 ? (
                <Tag color={editDiffStats.diffTotal > 0 ? 'green' : 'red'} style={{ marginTop: 4, fontWeight: 600 }}>
                  {editDiffStats.diffTotal > 0 ? `+${editDiffStats.diffTotal.toLocaleString('vi-VN')}` : editDiffStats.diffTotal.toLocaleString('vi-VN')} đ
                </Tag>
              ) : (
                <Tag style={{ marginTop: 4, color: '#64748b' }}>Không đổi</Tag>
              )}
            </Col>
            <Col xs={24} sm={12}>
              <div style={{ fontSize: 12, color: '#64748b' }}>Số lượng sản phẩm:</div>
              <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 13, marginTop: 2 }}>
                {editDiffStats.oldQty} SP ➜ {editDiffStats.newQty} SP
              </div>
              {editDiffStats.diffQty !== 0 ? (
                <Tag color={editDiffStats.diffQty > 0 ? 'blue' : 'orange'} style={{ marginTop: 4, fontWeight: 600 }}>
                  {editDiffStats.diffQty > 0 ? `+${editDiffStats.diffQty}` : editDiffStats.diffQty} SP
                </Tag>
              ) : (
                <Tag style={{ marginTop: 4, color: '#64748b' }}>Không đổi</Tag>
              )}
            </Col>
          </Row>
        </div>

        <Form form={editReasonForm} layout="vertical">
          <Form.Item
            name="edit_reason"
            label={<span style={{ fontWeight: 600 }}>Lý do chỉnh sửa đơn hàng <span style={{ color: '#ef4444' }}>*</span></span>}
            rules={[{ required: true, message: 'Vui lòng nhập lý do chỉnh sửa đơn hàng để quản lý nắm thông tin phê duyệt!' }]}
          >
            <Input.TextArea
              rows={3}
              placeholder="VD: Khách đổi kích thước cửa phòng ngủ từ 900x2200 sang 920x2200 theo số đo thực tế..."
              autoFocus
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* ── Drawer View Order Details ──────────────────────────────────── */}
      <Drawer
        title={
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', flexWrap: 'wrap', gap: isMobile ? 10 : 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: isMobile ? 'none' : 1, width: isMobile ? '100%' : 'auto' }}>
              <PrinterOutlined style={{ color: '#10b981', flexShrink: 0 }} />
              <Text strong style={{ fontSize: isMobile ? 15 : 16, wordBreak: 'break-word' }}>Chi tiết Đơn Hàng {selectedOrder?.order_number}</Text>
            </div>

            <Space wrap size={8} style={{ width: isMobile ? '100%' : 'auto' }}>
              {(isModuleActive('zalo') && hasPermission('zalo.send_zns')) && (
                <Button
                  type="primary"
                  size={isMobile ? 'small' : 'middle'}
                  icon={<MessageOutlined />}
                  onClick={() => setZnsModalVisible(true)}
                  style={{ background: '#10b981', borderColor: '#10b981' }}
                >
                  Gửi ZNS
                </Button>
              )}
              {canExportPdf && (
                <Button type="primary" size={isMobile ? 'small' : 'middle'} icon={<PrinterOutlined />} onClick={handlePrintOrPDF} style={{ background: '#10b981', borderColor: '#10b981' }}>
                  In Đơn Hàng
                </Button>
              )}
              {canExportSingleExcel && (
                <Button
                  size={isMobile ? 'small' : 'middle'}
                  icon={<FileExcelOutlined />}
                  loading={exportingExcel}
                  onClick={() => handleExportOrderExcel(selectedOrder)}
                  style={{ color: '#15803d', borderColor: '#86efac', background: '#f0fdf4', fontWeight: 600 }}
                >
                  Xuất Excel
                </Button>
              )}
            </Space>
          </div>
        }
        width={(() => {
          const et = getEffectiveTemplate(selectedOrder)
          const targetW = (et?.layout_config?.paper_orientation === 'landscape' || et?.code === 'production_landscape_a4') ? 1080 : 920
          return window.innerWidth < targetW ? '100%' : targetW
        })()}
        open={drawerVisible}
        onClose={() => setDrawerVisible(false)}
      >
        {selectedOrder && (
          <div>
            {/* ── Banner Chuỗi chứng từ liên kết trong Drawer ── */}
            {(() => {
              const drawerSteps = getLifecycleSteps(selectedOrder)
              if (drawerSteps.length === 0) return null
              return (
                <div
                  style={{
                    marginBottom: 16,
                    padding: '14px 18px',
                    background: '#ffffff',
                    borderRadius: 10,
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 6,
                          background: 'rgba(37, 99, 235, 0.1)',
                          color: '#2563eb',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 14,
                        }}
                      >
                        <LinkOutlined />
                      </div>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                          Chuỗi chứng từ liên kết
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>Hành trình vòng đời từ Báo giá tới Bảo hành của đơn hàng</div>
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: '#64748b' }}>Bấm vào thẻ để mở nhanh tại module tương ứng</span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                    {drawerSteps.map((st) => {
                      const hasDoc = !!st.doc
                      const statusType = st.getStatusType(st.doc?.status)
                      const theme = getStepBadgeTheme(statusType, hasDoc)

                      return (
                        <div
                          key={st.key}
                          onClick={() => {
                            if (hasDoc && st.doc.code) {
                              navigate(`${st.route}?search=${encodeURIComponent(st.doc.code)}`)
                            }
                          }}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 8,
                            background: hasDoc ? '#ffffff' : '#f8fafc',
                            border: `1px solid ${hasDoc ? theme.border : '#e2e8f0'}`,
                            cursor: hasDoc ? 'pointer' : 'default',
                            transition: 'all 0.18s ease',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 4,
                            boxShadow: hasDoc ? '0 1px 3px rgba(0,0,0,0.03)' : 'none',
                          }}
                          onMouseEnter={(e) => {
                            if (hasDoc) {
                              e.currentTarget.style.borderColor = '#2563eb'
                              e.currentTarget.style.transform = 'translateY(-2px)'
                              e.currentTarget.style.boxShadow = '0 4px 10px rgba(37, 99, 235, 0.12)'
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (hasDoc) {
                              e.currentTarget.style.borderColor = theme.border
                              e.currentTarget.style.transform = 'none'
                              e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.03)'
                            }
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>{st.label}</span>
                            <span
                              style={{
                                width: 20,
                                height: 20,
                                borderRadius: '50%',
                                background: theme.bg,
                                color: theme.color,
                                border: `1px solid ${theme.border}`,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 10,
                                fontWeight: 700,
                              }}
                            >
                              {st.short}
                            </span>
                          </div>
                          {hasDoc ? (
                            <>
                              <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
                                {st.doc.code}
                              </span>
                              <Tag
                                style={{
                                  alignSelf: 'flex-start',
                                  margin: 0,
                                  fontSize: 10,
                                  lineHeight: '16px',
                                  padding: '1px 6px',
                                  background: theme.bg,
                                  color: theme.color,
                                  borderColor: theme.border,
                                  borderRadius: 4,
                                  fontWeight: 600,
                                }}
                              >
                                {st.doc.status_display || st.doc.status}
                              </Tag>
                            </>
                          ) : (
                            <span style={{ fontSize: 11, color: '#94a3b8', fontStyle: 'italic', marginTop: 2 }}>
                              Chưa phát sinh
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })()}

            {/* ── Banner Lịch sử chỉnh sửa & Lý do sửa (Phương án 3: Lật nhanh + Modal Timeline) ── */}
            <OrderEditHistoryBanner order={selectedOrder} isMobile={isMobile} />

            <div style={{ marginBottom: isMobile ? 16 : 24, border: '1px solid #e2e8f0', borderRadius: isMobile ? 12 : 8, padding: isMobile ? 8 : 16, background: '#fff', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)' }}>
              <QuotationPrintView
                quotation={selectedOrder}
                type="order"
                effectiveTemplate={getEffectiveTemplate(selectedOrder)}
                isCompanyAdmin={isCompanyAdmin}
                products={products}
              />
            </div>

            <div style={{ padding: isMobile ? 12 : 16, background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)', borderRadius: '12px', border: '1px solid #bbf7d0', marginBottom: '16px', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)' }}>
              <Row align="middle" justify="space-between" gutter={[12, 12]}>
                <Col xs={24} md={8}>
                  <Space direction="vertical" size={0}>
                    <Text type="secondary" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Tình trạng thanh toán</Text>
                    <Tag color={selectedOrder.financial_status === 'fully_paid' ? 'green' : selectedOrder.financial_status === 'deposit_paid' ? 'blue' : 'orange'} style={{ marginTop: 4, fontWeight: 700, padding: '4px 12px', borderRadius: '6px', fontSize: 13, border: 'none', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                      {selectedOrder.has_pending_credit_request 
                        ? 'Chờ duyệt kho nợ' 
                        : (selectedOrder.financial_status === 'deposit_paid' && Number(selectedOrder.paid_amount) > 0 
                            ? `Đã thu ${selectedOrder.total_amount ? Math.round((Number(selectedOrder.paid_amount) / Number(selectedOrder.total_amount)) * 100) : 0}% (${Number(selectedOrder.paid_amount).toLocaleString()}đ)` 
                            : selectedOrder.financial_status_display || 'Chờ cọc')}
                    </Tag>
                  </Space>
                </Col>
                <Col xs={24} md={6}>
                  <Space direction="vertical" size={0}>
                    <Text type="secondary" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Đã thu</Text>
                    <Text strong style={{ color: '#15803d', fontSize: 18, textShadow: '0 1px 2px rgba(21, 128, 61, 0.1)' }}>
                      {Number(selectedOrder.paid_amount || 0).toLocaleString('vi-VN')} <span style={{fontSize: 14, fontWeight: 500}}>đ</span>
                    </Text>
                  </Space>
                </Col>
                <Col xs={24} md={6}>
                  <Space direction="vertical" size={0}>
                    <Text type="secondary" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Còn nợ</Text>
                    <Text strong style={{ color: selectedOrder.remaining_debt > 0 ? '#b91c1c' : '#15803d', fontSize: 18, textShadow: '0 1px 2px rgba(185, 28, 28, 0.1)' }}>
                      {Number(selectedOrder.remaining_debt || 0).toLocaleString('vi-VN')} <span style={{fontSize: 14, fontWeight: 500}}>đ</span>
                    </Text>
                    {Math.max(0, Number(selectedOrder.paid_amount || 0) - Number(selectedOrder.total_amount || 0)) > 0 && (
                      <Tag color="warning" style={{ fontSize: 11, marginTop: 2 }}>
                        Thu vượt: +{Math.max(0, Number(selectedOrder.paid_amount || 0) - Number(selectedOrder.total_amount || 0)).toLocaleString('vi-VN')} đ
                      </Tag>
                    )}
                  </Space>
                </Col>
                <Col xs={24} md={4} style={{ textAlign: isMobile ? 'left' : 'right' }}>
                  {hasPermission('finance.create_receipt') && (
                    <Button
                      type="primary"
                      icon={<PlusOutlined />}
                      style={{ background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)', borderColor: '#059669', fontWeight: 600, borderRadius: '8px', boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)' }}
                      onClick={openReceiptModal}
                    >
                      Thu tiền
                    </Button>
                  )}
                </Col>
              </Row>
            </div>

            {/* CỔNG PHÁT LỆNH SX & XUẤT KHO (NẾU ĐƠN ĐANG GIỮ ĐỂ TÍNH DOANH SỐ) */}
            {selectedOrder.status === 'approved' && selectedOrder.is_fulfillment_released === false && (
              <div style={{ padding: isMobile ? 12 : 16, background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)', borderRadius: '12px', border: '1px solid #fcd34d', marginBottom: '16px', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)' }}>
                <Row align="middle" justify="space-between" gutter={[12, 12]}>
                  <Col xs={24} md={16}>
                    <Space align="center" size={12}>
                      <div style={{ width: 40, height: 40, flexShrink: 0, borderRadius: '50%', background: '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 10px rgba(217,119,6,0.2)' }}>
                        <ClockCircleOutlined style={{ color: '#fff', fontSize: 20 }} />
                      </div>
                      <Space direction="vertical" size={2}>
                        <Text strong style={{ fontSize: 15, color: '#92400e' }}>
                          ĐƠN ĐÃ DUYỆT XÁC NHẬN & TÍNH DOANH SỐ — CHƯA PHÁT LỆNH SX / XUẤT KHO
                        </Text>
                        <Text type="secondary" style={{ fontSize: 13, color: '#78350f' }}>
                          Đơn hàng đang được giữ lại để bổ sung kích thước hoặc chờ lịch; Kho và Xưởng chưa nhận lệnh.
                        </Text>
                        {(selectedOrder.missing_dimensions_items || []).length > 0 && (
                          <Text type="danger" style={{ fontSize: 12.5, fontWeight: 600 }}>
                            <WarningOutlined style={{ marginRight: 4 }} />
                            Còn thiếu kích thước Cao/Rộng: {selectedOrder.missing_dimensions_items.map(i => i.label).join(', ')}
                          </Text>
                        )}
                      </Space>
                    </Space>
                  </Col>
                  <Col xs={24} md={8} style={{ textAlign: isMobile ? 'left' : 'right' }}>
                    {canReleaseFulfillment && (
                      <Button
                        type="primary"
                        icon={<RocketOutlined />}
                        size="middle"
                        onClick={() => openApproveOrReleaseModal(selectedOrder, 'release')}
                        style={{ background: '#d97706', borderColor: '#d97706', borderRadius: 8, fontWeight: 600 }}
                      >
                        Phát lệnh SX & Xuất kho
                      </Button>
                    )}
                  </Col>
                </Row>
              </div>
            )}

            {/* CỔNG XUẤT KHO (DO GATE) */}
            {isModuleActive('inventory') && (
              <div style={{ padding: isMobile ? 12 : 16, background: selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)' : 'linear-gradient(135deg, #fff1f2 0%, #ffe4e6 100%)', borderRadius: '12px', border: selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? '1px solid #bbf7d0' : '1px solid #fecdd3', marginBottom: '16px', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)' }}>
                <Row align="middle" justify="space-between" gutter={[12, 12]}>
                  <Col xs={24} md={16}>
                    <Space align="center" size={12}>
                      <div style={{ width: 40, height: 40, flexShrink: 0, borderRadius: '50%', background: selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? '#22c55e' : '#f43f5e', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 10px rgba(0,0,0,0.1)' }}>
                        {selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? <CheckCircleOutlined style={{color: '#fff', fontSize: 20}} /> : <CloseCircleOutlined style={{color: '#fff', fontSize: 20}} />}
                      </div>
                      <Space direction="vertical" size={0}>
                        <Text strong style={{ fontSize: 15, color: selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? '#15803d' : '#be123c' }}>
                          CỔNG WORKFLOW: {selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? 'ĐÃ MỞ' : 'ĐÃ KHÓA'}
                        </Text>
                        <Text type="secondary" style={{ fontSize: 13, color: selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? '#16a34a' : '#e11d48' }}>
                          {selectedOrder.financial_status === 'fully_paid' || selectedOrder.financial_status === 'credit_approved' ? 'Đơn hàng đủ điều kiện chuyển qua các bộ phận tiếp theo.' : 'Chờ thanh toán đủ hoặc cần Giám đốc phê duyệt nợ.'}
                        </Text>
                      </Space>
                    </Space>
                  </Col>
                  <Col xs={24} md={8} style={{ textAlign: isMobile ? 'left' : 'right' }}>
                    {selectedOrder.financial_status !== 'fully_paid' && selectedOrder.financial_status !== 'credit_approved' && canRequestCredit && (
                      <Button
                        danger={!selectedOrder.has_pending_credit_request}
                        type={selectedOrder.has_pending_credit_request ? 'default' : 'primary'}
                        size="middle"
                        disabled={selectedOrder.has_pending_credit_request}
                        onClick={openApproverModal}
                        style={{ borderRadius: '8px', fontWeight: 600, boxShadow: selectedOrder.has_pending_credit_request ? 'none' : '0 4px 12px rgba(225, 29, 72, 0.3)' }}
                      >
                        {selectedOrder.has_pending_credit_request ? '⏳ Đang chờ duyệt nợ' : '🛡️ Trình Duyệt Nợ'}
                      </Button>
                    )}
                  </Col>
                </Row>
              </div>
            )}

            {(hasPermission('orders.edit') || selectedOrder.created_by === user?.id) && selectedOrder.is_fulfillment_released !== false && isModuleActive('inventory') && selectedOrder.needs_export_request && ['fully_paid', 'deposit_paid', 'credit_approved'].includes(selectedOrder.financial_status) && (
              <div style={{ padding: isMobile ? 12 : 16, background: '#fef2f2', borderRadius: '12px', border: '1px solid #fca5a5', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <Space size={12}>
                  <AlertOutlined style={{ color: '#ef4444', fontSize: 20 }} />
                  <Space direction="vertical" size={0}>
                    <Text strong style={{ color: '#b91c1c' }}>Đơn hàng bị thiếu lệnh xuất kho!</Text>
                    <Text type="secondary" style={{ color: '#991b1b', fontSize: 13 }}>Kho đã từ chối xuất hàng hoặc dữ liệu giao dịch đã bị xóa. Vui lòng yêu cầu lại.</Text>
                  </Space>
                </Space>
                <Button 
                  type="primary" 
                  danger 
                  onClick={() => handleReRequestExport(selectedOrder.id)}
                  style={{ fontWeight: 600, borderRadius: '8px', boxShadow: '0 4px 12px rgba(239, 68, 68, 0.3)' }}
                >
                  Yêu cầu xuất lại
                </Button>
              </div>
            )}

            {(selectedOrder.created_by === user?.id || hasPermission('orders.approve')) && selectedOrder.is_fulfillment_released !== false && isModuleActive('production') && !selectedOrder.has_production_order && ['fully_paid', 'deposit_paid', 'credit_approved'].includes(selectedOrder.financial_status) && ['approved', 'completed'].includes(selectedOrder.status) && (
              <div style={{ padding: isMobile ? 12 : 16, background: '#fef2f2', borderRadius: '12px', border: '1px solid #fca5a5', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <Space size={12}>
                  <AlertOutlined style={{ color: '#ef4444', fontSize: 20 }} />
                  <Space direction="vertical" size={0}>
                    <Text strong style={{ color: '#b91c1c' }}>Đơn hàng bị thiếu lệnh sản xuất!</Text>
                    <Text type="secondary" style={{ color: '#991b1b', fontSize: 13 }}>Dữ liệu lệnh sản xuất đã bị xóa hoặc chưa được tạo. Vui lòng tạo lại.</Text>
                  </Space>
                </Space>
                <Button 
                  type="primary" 
                  danger 
                  onClick={async () => {
                    const orderFactory = selectedOrder.factory
                    if (orderFactory) {
                      // Đơn hàng đã có nhà máy → tạo lại ngay, không cần chọn lại
                      try {
                        await api.post(`/orders/orders/${selectedOrder.id}/trigger_production/`, {
                          factory_id: orderFactory
                        })
                        messageApi.success('Đã tạo lại lệnh sản xuất thành công.')
                        fetchOrders()
                        if (drawerVisible && selectedOrder) {
                          const res = await api.get(`/orders/orders/${selectedOrder.id}/`)
                          setSelectedOrder(res.data)
                        }
                      } catch (e) {
                        messageApi.error(e.response?.data?.detail || 'Lỗi khi tạo lệnh sản xuất.')
                      }
                      return
                    }
                    // Chưa có nhà máy → mở modal để chọn
                    if (factories.length === 0) {
                      try {
                        const res = await api.get('/production/factories/')
                        setFactories(Array.isArray(res.data) ? res.data : (res.data?.results || []))
                      } catch (e) {
                        messageApi.error('Lỗi khi tải danh sách nhà máy.')
                      }
                    }
                    setApproveOrderData({ id: selectedOrder.id, factory_id: null, order: selectedOrder })
                    setTriggerProductionMode(true)
                    setApproveFactoryModalVisible(true)
                  }}
                  style={{ fontWeight: 600, borderRadius: '8px', boxShadow: '0 4px 12px rgba(239, 68, 68, 0.3)' }}
                >
                  Tạo lệnh SX lại
                </Button>
              </div>
            )}

            {/* LỊCH SỬ THU TIỀN */}
            {(() => {
              const allReceipts = selectedOrder.payment_receipts?.length > 0
                ? selectedOrder.payment_receipts
                : (selectedOrder.payment_milestones?.flatMap(m => m.receipts || []) || []);
              if (allReceipts.length === 0) return null;
              const hasOver = allReceipts.some(r => r.is_over_payment || Number(r.over_payment_amount) > 0);
              return (
                <div style={{ marginTop: 16, marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <Text strong style={{ fontSize: 14, textTransform: 'uppercase', color: '#475569' }}>
                      Lịch sử thu tiền ({allReceipts.length} phiếu)
                    </Text>
                    {hasOver && (
                      <Tag color="warning" icon={<ExclamationCircleOutlined />}>
                        Có phiếu thu vượt công nợ
                      </Tag>
                    )}
                  </div>
                  {hasOver && (
                    <Alert
                      type="warning"
                      showIcon
                      icon={<ExclamationCircleOutlined style={{ color: '#d97706' }} />}
                      style={{ marginBottom: 10, borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a' }}
                      message={
                        <Text strong style={{ color: '#b45309', fontSize: 13 }}>
                          Đơn hàng có khoản thu vượt mức công nợ (phát sinh cước vận chuyển, phụ phí...)
                        </Text>
                      }
                      description={
                        <Text style={{ fontSize: 12, color: '#92400e' }}>
                          Kế toán có thể xem số tiền thu vượt và ghi chú lý do phát sinh tại cột <b>Số tiền</b> và <b>Ghi chú / Lý do</b> trong bảng dưới đây.
                        </Text>
                      }
                    />
                  )}
                  <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden' }}>
                    <Table scroll={{ x: 'max-content' }}
                      dataSource={allReceipts}
                      rowKey="id"
                      pagination={false}
                      size="small"
                      columns={[
                        { title: 'Ngày thu', dataIndex: 'payment_date', key: 'payment_date', render: d => dayjs(d).format('DD/MM/YYYY') },
                        { title: 'Số phiếu', dataIndex: 'receipt_code', key: 'receipt_code', render: c => <Text strong>{c}</Text> },
                        {
                          title: 'Số tiền',
                          dataIndex: 'amount',
                          key: 'amount',
                          render: (a, record) => (
                            <Space direction="vertical" size={2}>
                              <Text strong style={{color: '#15803d', fontSize: 14}}>
                                {Number(a).toLocaleString('vi-VN')} đ
                              </Text>
                              {(record.is_over_payment || Number(record.over_payment_amount) > 0) && (
                                <Tag color="warning" icon={<ExclamationCircleOutlined />} style={{ fontSize: 11, margin: 0, padding: '0 6px' }}>
                                  Vượt nợ: +{Number(record.over_payment_amount || 0).toLocaleString('vi-VN')} đ
                                </Tag>
                              )}
                            </Space>
                          )
                        },
                        { title: 'Hình thức', dataIndex: 'payment_method_display', key: 'payment_method' },
                        {
                          title: 'Ghi chú / Lý do',
                          key: 'notes_and_reason',
                          render: (_, record) => (
                            <div style={{ maxWidth: 280 }}>
                              {record.note && (
                                <div style={{ fontSize: 13, color: '#334155' }}>
                                  {record.note}
                                </div>
                              )}
                              {(record.is_over_payment || Number(record.over_payment_amount) > 0) && record.over_payment_reason && (
                                <div style={{
                                  marginTop: record.note ? 4 : 0,
                                  padding: '4px 8px',
                                  background: '#fffbeb',
                                  border: '1px solid #fde68a',
                                  borderRadius: 6,
                                  fontSize: 12,
                                  color: '#92400e',
                                  lineHeight: 1.4
                                }}>
                                  <Space size={4} align="start">
                                    <ExclamationCircleOutlined style={{ color: '#d97706', marginTop: 2, flexShrink: 0 }} />
                                    <div>
                                      <strong style={{ color: '#b45309' }}>Lý do thu vượt:</strong> {record.over_payment_reason}
                                    </div>
                                  </Space>
                                </div>
                              )}
                            </div>
                          )
                        },
                        {
                          title: '',
                          key: 'action',
                          render: (_, record) => (
                            <Space>
                              {hasPermission('finance.print_receipt') && (
                                <Button type="link" size="small" icon={<PrinterOutlined />} onClick={() => handlePrintReceipt(record)}>
                                  In phiếu
                                </Button>
                              )}
                              {record.attachments && record.attachments.length > 0 && (
                                <Button
                                  type="link"
                                  size="small"
                                  icon={<PictureOutlined />}
                                  onClick={() => {
                                    setPreviewAttachments(record.attachments)
                                    setPreviewVisible(true)
                                  }}
                                >
                                  Xem chứng từ ({record.attachments.length})
                                </Button>
                              )}
                              {hasPermission('finance.create_receipt') && (
                                <Button
                                  type="link"
                                  size="small"
                                  icon={<UploadOutlined />}
                                  onClick={() => {
                                    setUpdatingReceipt(record)
                                    const initialList = (record.attachments || []).map((url, idx) => ({
                                      uid: `existing_${idx}`,
                                      name: `Chung_tu_${idx + 1}`,
                                      status: 'done',
                                      url: getSafeMediaUrl(url)
                                    }))
                                    setUpdateReceiptFileList(initialList)
                                    setUpdateAttachmentModalVisible(true)
                                  }}
                                >
                                  Bổ sung chứng từ
                                </Button>
                              )}
                              {hasPermission('finance.delete') && (
                                <Popconfirm
                                  title="Xác nhận xóa phiếu thu này?"
                                  description="Thao tác này sẽ cập nhật lại công nợ của đơn hàng. Bạn có chắc chắn?"
                                  onConfirm={() => handleDeleteReceipt(record.id)}
                                  okText="Xóa"
                                  cancelText="Hủy"
                                  okButtonProps={{ danger: true }}
                                >
                                  <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                                    Xóa
                                  </Button>
                                </Popconfirm>
                              )}
                            </Space>
                          )
                        }
                      ]}
                    />
                  </div>
                </div>
              );
            })()}

            {selectedOrder.notes && (
              <div style={{ padding: '16px', background: 'linear-gradient(135deg, #fefce8 0%, #fef9c3 100%)', borderRadius: '12px', border: '1px solid #fde047', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)' }}>
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <Space align="center">
                    <div style={{ width: 32, height: 32, borderRadius: '8px', background: 'linear-gradient(135deg, #eab308 0%, #ca8a04 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 10px rgba(234, 179, 8, 0.3)' }}>
                      <FileTextOutlined style={{color: '#fff', fontSize: 16}} />
                    </div>
                    <Text strong style={{ color: '#854d0e', fontSize: 14, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Ghi chú thi công / Thanh toán</Text>
                  </Space>
                  <Paragraph style={{ margin: '4px 0 0 40px', color: '#713f12', fontSize: 14, lineHeight: '1.6' }}>
                    {selectedOrder.notes}
                  </Paragraph>
                </Space>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* ── Modal Lập Phiếu Thu Tiền ──────────────────────────────────── */}
      <Modal
        title={
          <Space>
            <Tag color="green">KẾ TOÁN</Tag>
            <Text strong>Lập Phiếu Thu Tiền - {selectedOrder?.order_number}</Text>
          </Space>
        }
        open={receiptModalVisible}
        onCancel={() => setReceiptModalVisible(false)}
        onOk={() => receiptForm.submit()}
        confirmLoading={receiptSubmitting}
        okText="Xác nhận thu tiền & Mở Cổng"
        cancelText="Hủy"
        okButtonProps={{ style: { background: '#10b981', borderColor: '#10b981' } }}
      >
        <Form form={receiptForm} layout="vertical" onFinish={handleCreateReceipt}>
          {selectedOrder?.payment_milestones?.length > 0 && (
            <Form.Item
              name="milestone"
              label="Kỳ thanh toán"
              rules={[
                {
                  required: selectedOrder.payment_milestones.some(m => Number(m.paid_amount || 0) < Number(m.amount || 0)),
                  message: 'Vui lòng chọn kỳ thanh toán'
                }
              ]}
            >
              <Select placeholder="Chọn kỳ thanh toán (hoặc để trống nếu thu ngoài kỳ)" onChange={handleMilestoneChange} allowClear>
                {getAdjustedMilestones(selectedOrder.payment_milestones).map(m => (
                  <Option key={m.id} value={m.id}>
                    {m.title} - Cần thu: {Number(m.adjusted_needed).toLocaleString('vi-VN')} đ {m.adjusted_needed <= 0 ? '(Đã đủ)' : ''}
                  </Option>
                ))}
              </Select>
            </Form.Item>
          )}
          <Form.Item
            name="amount"
            label="Số tiền thu (VNĐ)"
            rules={[{ required: true, message: 'Vui lòng nhập số tiền thu' }]}
          >
            <InputNumber
              min={1000}
              style={{ width: '100%' }}
              formatter={(value) => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
              parser={(value) => value.replace(/\$\s?|(,*)/g, '')}
            />
          </Form.Item>

          {/* CẢNH BÁO VÀ GHI CHÚ THU VƯỢT MỨC */}
          {(() => {
            const currentRemaining = Number(selectedOrder?.remaining_debt || 0);
            const isOver = Number(watchReceiptAmount || 0) > currentRemaining;
            const diff = isOver ? Number(watchReceiptAmount || 0) - currentRemaining : 0;
            if (!isOver) return null;
            return (
              <>
                <Alert
                  type="warning"
                  showIcon
                  icon={<ExclamationCircleOutlined style={{ color: '#d97706', fontSize: 18 }} />}
                  style={{
                    marginBottom: 16,
                    borderRadius: 8,
                    border: '1px solid #fde68a',
                    background: '#fffbeb'
                  }}
                  message={
                    <Text strong style={{ color: '#b45309' }}>
                      Số tiền thu đang vượt quá công nợ còn lại
                    </Text>
                  }
                  description={
                    <div style={{ color: '#92400e', fontSize: 13, marginTop: 4 }}>
                      <div>• Công nợ còn lại của đơn hàng: <b>{currentRemaining.toLocaleString('vi-VN')} đ</b></div>
                      <div>• Số tiền dự kiến thu: <b>{Number(watchReceiptAmount || 0).toLocaleString('vi-VN')} đ</b></div>
                      <div style={{ marginTop: 4, fontWeight: 700, color: '#b45309' }}>
                        👉 Mức thu vượt công nợ: +{diff.toLocaleString('vi-VN')} đ
                      </div>
                      <div style={{ marginTop: 4, fontSize: 12, fontStyle: 'italic', color: '#78350f' }}>
                        (Áp dụng khi thu thêm cước vận chuyển ngoài hợp đồng, phụ phí phát sinh... Vui lòng điền ghi chú thu vượt mức bên dưới để kế toán tiện theo dõi).
                      </div>
                    </div>
                  }
                />
                <Form.Item
                  name="over_payment_reason"
                  label={
                    <Space>
                      <Text strong style={{ color: '#b45309' }}>Ghi chú / Lý do thu vượt mức</Text>
                      <Tag color="warning">Bắt buộc khi thu vượt</Tag>
                    </Space>
                  }
                  rules={[
                    { required: true, message: 'Vui lòng nhập lý do/ghi chú cho khoản tiền thu vượt mức (VD: Thu thêm cước vận chuyển...)' }
                  ]}
                >
                  <TextArea
                    rows={2}
                    placeholder="Ví dụ: Thu thêm cước vận chuyển giao hàng tận nơi theo thỏa thuận với khách..."
                  />
                </Form.Item>
              </>
            );
          })()}
          <Form.Item
            name="payment_method"
            label="Hình thức thanh toán"
            rules={[{ required: true }]}
          >
            <Select>
              <Option value="transfer">Chuyển khoản ngân hàng</Option>
              <Option value="cash">Tiền mặt</Option>
              <Option value="card">Thẻ / POS</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="payment_target"
            label="Đối tượng thanh toán (Hóa đơn)"
            rules={[{ required: true, message: 'Vui lòng chọn Đối tượng thanh toán' }]}
          >
            <Radio.Group disabled={!!selectedOrder?.payment_target}>
              <Radio value="personal">Cá nhân</Radio>
              <Radio value="company">Công ty</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item name="note" label="Ghi chú Kế toán">
            <TextArea rows={2} placeholder="Nhập ghi chú giao dịch, số UNC..." />
          </Form.Item>
          <Form.Item label="Chứng từ đính kèm (Ảnh UNC, v.v...)">
            <div style={{ marginBottom: 16 }}>
              <input
                type="file"
                multiple
                accept="image/*,.pdf"
                style={{ display: 'none' }}
                ref={el => window._createReceiptUploadRef = el}
                onChange={(e) => {
                  const files = Array.from(e.target.files)
                  if (!files.length) return
                  
                  const newFiles = files.map(file => ({
                    uid: file.name + Math.random(),
                    name: file.name,
                    status: 'done',
                    url: URL.createObjectURL(file),
                    fileObj: file
                  }))
                  
                  setReceiptFileList(prev => [...prev, ...newFiles])
                  e.target.value = ''
                }}
              />
              <Button icon={<UploadOutlined />} onClick={() => window._createReceiptUploadRef?.click()} type="primary">
                Chọn hình ảnh / tài liệu
              </Button>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {receiptFileList.map((file, index) => (
                 <div key={file.uid || index} style={{ position: 'relative', width: 80, height: 80 }}>
                    <div style={{ width: '100%', height: '100%', border: '1px solid #d9d9d9', borderRadius: 8, padding: 4, display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'hidden' }}>
                      {file.url && file.url.endsWith('.pdf') ? (
                        <FileTextOutlined style={{ fontSize: 32, color: '#1677ff' }} />
                      ) : (
                        <Image src={getSafeMediaUrl(file.url)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      )}
                    </div>
                    <Button 
                       size="small" 
                       danger 
                       icon={<CloseCircleOutlined />} 
                       style={{ position: 'absolute', top: -8, right: -8, padding: 0, width: 20, height: 20, minWidth: 20, borderRadius: '50%', zIndex: 10 }}
                       onClick={() => setReceiptFileList(prev => prev.filter(f => f.uid !== file.uid))}
                    />
                 </div>
              ))}
            </div>
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal Chọn người duyệt nợ */}
      <Modal
        title="Chọn người duyệt nợ"
        open={approverModalVisible}
        onCancel={() => setApproverModalVisible(false)}
        onOk={() => approverForm.submit()}
        okText="Gửi yêu cầu"
        cancelText="Hủy"
      >
        <Form form={approverForm} layout="vertical" onFinish={handleRequestCreditApproval}>
          <Form.Item 
            name="approver_id" 
            label="Người duyệt (Giám đốc / Kế toán trưởng)"
            rules={[{ required: true, message: 'Vui lòng chọn người duyệt!' }]}
          >
            <Select placeholder="Chọn người duyệt...">
              {approvers.map(u => (
                <Option key={u.id} value={u.id}>{u.full_name ? `${u.full_name} (${u.username})` : u.username} {u.role_name ? `- ${u.role_name}` : ''}</Option>
              ))}
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      <div style={{ display: 'none' }}>
        <ReceiptPrintView
          ref={receiptPrintRef}
          receipt={selectedReceiptForPrint}
          company={selectedOrder?.company_info}
          order={selectedOrder}
        />
      </div>

      <div style={{ display: 'none' }}>
        <Image.PreviewGroup
          preview={{
            visible: previewVisible,
            onVisibleChange: (vis) => setPreviewVisible(vis),
          }}
        >
          {previewAttachments.map((url, i) => (
            <Image key={i} src={getSafeMediaUrl(url)} />
          ))}
        </Image.PreviewGroup>
      </div>

      {/* Modal Bổ sung chứng từ */}
      <Modal
        title={`Bổ sung chứng từ cho phiếu ${updatingReceipt?.receipt_code}`}
        open={updateAttachmentModalVisible}
        onCancel={() => {
          setUpdateAttachmentModalVisible(false)
          setUpdatingReceipt(null)
          setUpdateReceiptFileList([])
        }}
        onOk={handleSubmitUpdateAttachments}
        confirmLoading={receiptSubmitting}
        okText="Lưu lại"
        cancelText="Hủy"
      >
        <div style={{ marginBottom: 16 }}>
          <input
            type="file"
            multiple
            accept="image/*,.pdf"
            style={{ display: 'none' }}
            ref={el => window._updateReceiptUploadRef = el}
            onChange={(e) => {
              const files = Array.from(e.target.files)
              if (!files.length) return
              
              const newFiles = files.map(file => ({
                uid: file.name + Math.random(),
                name: file.name,
                status: 'done',
                url: URL.createObjectURL(file),
                fileObj: file
              }))
              
              setUpdateReceiptFileList(prev => [...prev, ...newFiles])
              e.target.value = ''
            }}
          />
          <Button icon={<UploadOutlined />} onClick={() => window._updateReceiptUploadRef?.click()} type="primary">
            Chọn hình ảnh / tài liệu
          </Button>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {updateReceiptFileList.map((file, index) => (
             <div key={file.uid || index} style={{ position: 'relative', width: 80, height: 80 }}>
                <div style={{ width: '100%', height: '100%', border: '1px solid #d9d9d9', borderRadius: 8, padding: 4, display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'hidden' }}>
                  {file.url && file.url.endsWith('.pdf') ? (
                    <FileTextOutlined style={{ fontSize: 32, color: '#1677ff' }} />
                  ) : (
                    <Image src={getSafeMediaUrl(file.url)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  )}
                </div>
                <Button 
                   size="small" 
                   danger 
                   icon={<CloseCircleOutlined />} 
                   style={{ position: 'absolute', top: -8, right: -8, padding: 0, width: 20, height: 20, minWidth: 20, borderRadius: '50%', zIndex: 10 }}
                   onClick={() => setUpdateReceiptFileList(prev => prev.filter(f => f.uid !== file.uid))}
                />
             </div>
          ))}
        </div>
      </Modal>

      {selectedOrder && selectedOrder.customer && (
        <ZnsSendModal
          visible={znsModalVisible}
          onCancel={() => setZnsModalVisible(false)}
          customer={customers.find(c => c.id === selectedOrder.customer) || { id: selectedOrder.customer, name: selectedOrder.customer_name, phone: selectedOrder.customer_phone }}
          defaultTemplateType="order_confirm"
          defaultParams={{
            ma_don_hang: selectedOrder.order_number,
            so_tien: selectedOrder.total_amount
          }}
        />
      )}

      {/* Modal Trình Duyệt Lại */}
      <Modal
        title="Trình duyệt lại Đơn hàng"
        open={resubmitModalVisible}
        onCancel={() => setResubmitModalVisible(false)}
        onOk={handleSubmitResubmit}
        confirmLoading={submittingResubmit}
        okText="Trình duyệt lại"
        cancelText="Hủy"
      >
        <div style={{ marginBottom: 16 }}>
            <Text type="secondary">
                Đơn hàng sẽ được chuyển lại trạng thái Chờ duyệt.
            </Text>
        </div>
        <Form form={resubmitForm} layout="vertical">
          <Form.Item
            name="approver_id"
            label="Chọn người duyệt đơn hàng"
            rules={[{ required: true, message: 'Vui lòng chọn người duyệt' }]}
          >
            <Select placeholder="Chọn quản lý / giám đốc..." showSearch optionFilterProp="children">
              {resubmitApprovers.map(a => (
                <Select.Option key={a.id} value={a.id}>
                  {a.full_name || a.username} ({a.username}) {a.is_company_admin ? ' - Giám đốc' : ''}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="description" label="Ghi chú trình duyệt lại (nếu có)">
            <Input.TextArea rows={3} placeholder="Ghi chú thêm khắc phục lỗi..." />
          </Form.Item>
        </Form>
      </Modal>

      {/* ── Smart Approve & Release Fulfillment Modal (Phương án 1 + Phương án 3) ── */}
      <Modal
        open={approveModalVisible}
        title={
          <Space>
            {approveModalMode === 'release' ? (
              <RocketOutlined style={{ color: '#d97706' }} />
            ) : (
              <CheckCircleOutlined style={{ color: '#16a34a' }} />
            )}
            <span>
              {approveModalMode === 'release'
                ? `Phát lệnh Sản xuất & Xuất kho — ${approveTargetOrder?.order_number || ''}`
                : `Phê duyệt Đơn hàng — ${approveTargetOrder?.order_number || ''}`}
            </span>
          </Space>
        }
        onOk={submitSmartApproveOrRelease}
        onCancel={() => setApproveModalVisible(false)}
        confirmLoading={approveSubmitting}
        okText={
          approveModalMode === 'release'
            ? 'Xác nhận Phát lệnh SX & XK'
            : (approveReleaseFlag ? 'Duyệt & Phát lệnh SX/XK' : 'Duyệt xác nhận & Tính doanh số')
        }
        okButtonProps={{
          style: {
            background: approveModalMode === 'release' || !approveReleaseFlag ? '#d97706' : '#16a34a',
            borderColor: approveModalMode === 'release' || !approveReleaseFlag ? '#d97706' : '#16a34a',
          },
        }}
        cancelText="Hủy"
        width={isMobile ? '96vw' : 580}
      >
        {approveTargetOrder && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
            {(approveTargetOrder.missing_dimensions_items || []).length > 0 && (
              <Alert
                type="warning"
                showIcon
                icon={<WarningOutlined />}
                message="Phát hiện sản phẩm chưa điền đủ kích thước (Cao / Rộng)"
                description={
                  <div>
                    <div>Các hạng mục sau đang để trống kích thước:</div>
                    <ul style={{ margin: '4px 0 6px', paddingLeft: 18 }}>
                      {approveTargetOrder.missing_dimensions_items.map((it, i) => (
                        <li key={it.id || i}><b>{it.label}</b></li>
                      ))}
                    </ul>
                    <div>
                      {approveModalMode === 'approve'
                        ? 'Hệ thống mặc định giữ lại ở chế độ "Chỉ duyệt xác nhận & Tính doanh số" để tránh đẩy lệnh thiếu kích thước xuống xưởng.'
                        : 'Bạn vẫn có thể xác nhận phát lệnh nếu đây là hàng bán sẵn không cần đo đạc, hoặc hủy để Sale bổ sung kích thước trước.'}
                    </div>
                  </div>
                }
                style={{ borderRadius: 8 }}
              />
            )}

            {approveModalMode === 'approve' && (
              <div>
                <Text strong style={{ display: 'block', marginBottom: 8 }}>Chọn hình thức phê duyệt đơn hàng:</Text>
                <Radio.Group
                  value={approveReleaseFlag}
                  onChange={e => setApproveReleaseFlag(e.target.value)}
                  style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <div
                    onClick={() => { if (canReleaseFulfillment) setApproveReleaseFlag(true) }}
                    style={{
                      padding: '10px 14px',
                      borderRadius: 8,
                      cursor: canReleaseFulfillment ? 'pointer' : 'not-allowed',
                      opacity: canReleaseFulfillment ? 1 : 0.6,
                      border: `1.5px solid ${approveReleaseFlag ? '#16a34a' : '#e2e8f0'}`,
                      background: approveReleaseFlag ? '#f0fdf4' : '#f8fafc',
                    }}
                  >
                    <Radio value={true} disabled={!canReleaseFulfillment}>
                      <Text strong>Duyệt đơn & Phát lệnh SX / Xuất kho luôn</Text>
                    </Radio>
                    <div style={{ marginLeft: 24, fontSize: 12, color: '#64748b' }}>
                      {canReleaseFulfillment
                        ? 'Đơn hàng đã đủ kích thước. Sau khi duyệt sẽ tự động sinh Phiếu xuất kho & Lệnh sản xuất (nếu đủ điều kiện tài chính).'
                        : 'Cần có quyền "Phát lệnh Sản xuất & Xuất kho đơn hàng" để chọn chế độ này.'}
                    </div>
                  </div>

                  <div
                    onClick={() => setApproveReleaseFlag(false)}
                    style={{
                      padding: '10px 14px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      border: `1.5px solid ${!approveReleaseFlag ? '#d97706' : '#e2e8f0'}`,
                      background: !approveReleaseFlag ? '#fffbeb' : '#fff',
                    }}
                  >
                    <Radio value={false}>
                      <Text strong>Chỉ duyệt xác nhận & Tính doanh số (Chưa SX / Xuất kho)</Text>
                    </Radio>
                    <div style={{ marginLeft: 24, fontSize: 12, color: '#64748b' }}>
                      Ghi nhận doanh số cho Sale & tạo công nợ ngay, chưa đẩy lệnh xuống Kho/Xưởng. Sale bổ sung kích thước không đổi giá trị sẽ không cần duyệt lại đơn.
                    </div>
                  </div>
                </Radio.Group>
              </div>
            )}

            {approveModalMode === 'release' && (
              <Alert
                type="info"
                showIcon
                message="Mở cổng Sản xuất & Xuất kho"
                description="Sau khi xác nhận, hệ thống sẽ tự động tạo Phiếu xuất kho và Lệnh sản xuất (theo điều kiện cọc/thanh toán của đơn hàng)."
                style={{ borderRadius: 8 }}
              />
            )}

            {(approveModalMode === 'release' || approveReleaseFlag) && isModuleActive('production') && !approveTargetOrder.factory && (
              <div>
                <Text strong style={{ display: 'block', marginBottom: 6 }}>
                  <ToolOutlined style={{ color: '#ea580c', marginRight: 6 }} />
                  Chọn Nhà máy sản xuất <Text type="danger">*</Text>
                </Text>
                <Select
                  style={{ width: '100%' }}
                  placeholder="--- Chọn nhà máy sản xuất ---"
                  options={factories.map(f => ({ label: f.name, value: f.id }))}
                  value={approveFactoryId}
                  onChange={val => setApproveFactoryId(val)}
                />
              </div>
            )}

            {(approveModalMode === 'release' || approveReleaseFlag) && approveTargetOrder.financial_status === 'unpaid' && (
              <Alert
                type="warning"
                showIcon
                message="Đơn hàng đang ở trạng thái Chờ thanh toán / Chờ cọc"
                description="Đã mở cổng cho phép phát lệnh, nhưng Lệnh SX & Xuất kho chỉ tự động sinh khi đơn hàng ghi nhận đã đặt cọc, thanh toán đủ hoặc được duyệt xuất nợ."
                style={{ borderRadius: 8 }}
              />
            )}
          </div>
        )}
      </Modal>

        <Modal
          title={triggerProductionMode ? <><ToolOutlined style={{ color: '#ea580c', marginRight: 8 }} /> Tạo lệnh sản xuất lại</> : <><ToolOutlined style={{ color: '#ea580c', marginRight: 8 }} /> Chọn Nhà máy sản xuất</>}
          open={approveFactoryModalVisible}
          onOk={submitApproveWithFactory}
          onCancel={() => {
            setApproveFactoryModalVisible(false)
            setTriggerProductionMode(false)
          }}
          okText={triggerProductionMode ? "Xác nhận Tạo Lệnh SX" : "Xác nhận Duyệt & Chuyển Sản Xuất"}
          cancelText="Hủy"
        >
          <div style={{ marginBottom: 16 }}>
            <Text type="secondary">
              Đơn hàng này không có vật tư qua kho nên sẽ chuyển thẳng sang Lệnh Sản Xuất. 
              Vui lòng chọn Nhà máy để gán cho Lệnh Sản Xuất này.
            </Text>
            {approveOrderData?.order?.financial_status === 'unpaid' && (
              <div style={{ marginTop: 12, padding: '8px 12px', background: '#fffbeb', border: '1px solid #fef08a', borderRadius: 6 }}>
                <Text style={{ color: '#b45309' }}>
                  <AlertOutlined style={{ marginRight: 8 }} />
                  Đơn hàng này đang <strong>chờ thanh toán / chờ cọc</strong>. Việc chọn Nhà máy sẽ được lưu lại, nhưng <strong>Lệnh Sản Xuất chỉ được kích hoạt tạo tự động sau khi đơn hàng đã thanh toán hoặc đặt cọc</strong> theo quy trình.
                </Text>
              </div>
            )}
          </div>
          <Select
            style={{ width: '100%' }}
            placeholder="--- Chọn nhà máy sản xuất ---"
            options={factories.map(f => ({ label: f.name, value: f.id }))}
            value={approveOrderData?.factory_id}
            onChange={(val) => setApproveOrderData(prev => ({ ...prev, factory_id: val }))}
          />
        </Modal>

        {/* Delete Order Security Modal */}
        <Modal
          title="Xác nhận xoá đơn hàng"
          open={deleteSecurityModalVisible}
          onOk={handleDelete}
          onCancel={() => setDeleteSecurityModalVisible(false)}
          okText="Xoá Đơn Hàng"
          cancelText="Hủy"
          okButtonProps={{ danger: true, disabled: deleteConfirmText !== 'XOA DON HANG' }}
        >
          <div style={{ marginBottom: 16 }}>
            <p>Thao tác này <strong style={{ color: '#dc2626' }}>không thể hoàn tác</strong>. Mọi dữ liệu liên quan đến đơn hàng này sẽ bị xoá vĩnh viễn.</p>
            <p>Vui lòng nhập <strong style={{ color: '#dc2626' }}>XOA DON HANG</strong> để xác nhận:</p>
          </div>
          <Input 
            placeholder="Nhập XOA DON HANG..." 
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            onPressEnter={() => {
              if (deleteConfirmText === 'XOA DON HANG') handleDelete()
            }}
          />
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
                 const opt = ALL_COLUMNS_OPTIONS.find(o => o.value === colKey);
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

