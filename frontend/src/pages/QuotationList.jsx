import { AlertOutlined, CheckCircleOutlined, ClockCircleOutlined, CloseCircleOutlined, DeleteOutlined, EditOutlined, FileDoneOutlined, FileExcelOutlined, FilePdfOutlined, FileTextOutlined, PlusOutlined, PrinterOutlined, SearchOutlined, SendOutlined, UserOutlined, CameraOutlined, TableOutlined , SettingOutlined } from '@ant-design/icons'
import { AutoComplete, Badge, Button, Card, Checkbox, Col, DatePicker, Divider, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Row, Select, Space, Table, Tag, Tooltip, Typography, message, theme, Upload, Avatar, Image, List, Popover } from 'antd' 
import dayjs from 'dayjs'
import React, { useCallback, useEffect, useState, useRef } from 'react'
import { useAuth } from '../contexts/AuthContext'
import useDebounce from '../hooks/useDebounce'
import { useLocation, useNavigate } from 'react-router-dom'
import { DndContext, PointerSensor, useSensor, useSensors, KeyboardSensor, closestCenter } from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import SortableColumnOption from '../components/SortableColumnOption';

import QuotationPrintView from '../components/QuotationPrintView'
import api from '../utils/api'
import { downloadExcelFile } from '../utils/exportExcel'
import { getSafeMediaUrl } from '../utils/mediaUtils'
import { useResponsive } from '../hooks/useResponsive'
import CustomInfoInput from '../components/CustomInfoInput'
import { DebouncedInput, DebouncedInputNumber, DebouncedTextArea } from '../components/DebouncedInput'
import { MenuOutlined } from '@ant-design/icons';

const getProductDisplayName = (p) => p.sku ? `[${p.sku}] ${p.name}` : p.name;

const { Title, Text, Paragraph } = Typography
const { Option } = Select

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

// Trạng thái báo giá
const statusConfig = {
  draft: { label: 'Nháp', color: 'default', icon: <ClockCircleOutlined /> },
  pending_approval: { label: 'Chờ duyệt', color: 'warning', icon: <ClockCircleOutlined /> },
  approved: { label: 'Đã duyệt', color: 'success', icon: <CheckCircleOutlined /> },
  sent: { label: 'Đã gửi', color: 'blue', icon: <SendOutlined /> },
  accepted: { label: 'Đã chấp nhận', color: 'success', icon: <CheckCircleOutlined /> },
  rejected: { label: 'Đã từ chối', color: 'error', icon: <CloseCircleOutlined /> },
}

export default function QuotationList() {
  const { isMobile } = useResponsive()
  const { token } = theme.useToken()
  const { user, isCompanyAdmin, hasPermission, checkMaintenance, isModuleActive, companySettings, refreshSettings } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [messageApi, contextHolder] = message.useMessage()

  // Data states
  const [quotations, setQuotations] = useState([])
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
  const [factories, setFactories] = useState([])
  const [companyTemplate, setCompanyTemplate] = useState(null)

  const [loading, setLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [totalCount, setTotalCount] = useState(0)
  const [stats, setStats] = useState({ total_draft: 0, total_sent: 0, total_accepted: 0, total_amount_accepted: 0 })

  const allColumnsOptions = [
    { label: 'Mã Báo Giá', value: 'quotation_number' },
    { label: 'Khách hàng', value: 'customer_name' },
    { label: 'SĐT', value: 'customer_phone' },
    { label: 'Trạng thái', value: 'status' },
    { label: 'Người tạo', value: 'created_by_name' },
    { label: 'Tổng tiền', value: 'total_amount' },
    { label: 'Hành động', value: 'action' },
  ];

  const DEFAULT_COLUMNS = ['quotation_number', 'customer_name', 'customer_phone', 'status', 'created_by_name', 'total_amount', 'action'];

  const [columnOrder, setColumnOrder] = useState(() => {
    const saved = localStorage.getItem('quotationListColumnOrder_v1');
    if (saved) return JSON.parse(saved);
    return DEFAULT_COLUMNS;
  });

  const [visibleColumns, setVisibleColumns] = useState(() => {
    const saved = localStorage.getItem('quotationListVisibleColumns_v3')
    return saved ? JSON.parse(saved) : DEFAULT_COLUMNS
  })

  useEffect(() => {
    localStorage.setItem('quotationListVisibleColumns_v3', JSON.stringify(visibleColumns))
  }, [visibleColumns])

  const [globalColumnModalVisible, setGlobalColumnModalVisible] = useState(false);
  const [globalColumnOrder, setGlobalColumnOrder] = useState(DEFAULT_COLUMNS);
  const [globalVisibleColumns, setGlobalVisibleColumns] = useState(DEFAULT_COLUMNS);
  const [savingGlobalColumns, setSavingGlobalColumns] = useState(false);

  useEffect(() => {
    if (globalColumnModalVisible && companySettings) {
      const allowed = companySettings.quotation_table_columns;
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
      await api.patch('users/company-settings/', { quotation_table_columns: columnsToSave });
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

  const allowedColsSetting = companySettings?.quotation_table_columns;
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
        localStorage.setItem('quotationListColumnOrder_v1', JSON.stringify(newOrder));
        return newOrder;
      });
    }
  };
  // Filters
  // Đọc search param từ URL ngay khi khởi tạo để fetch lần đầu đã đúng
  const _initSearch = new URLSearchParams(location.search).get('search') || ''
  const [searchInput, searchQuery, handleSearchChange] = useDebounce(_initSearch, 400)
  const [statusFilter, setStatusFilter] = useState('')

  // Modal Add / Edit
  const [modalVisible, setModalVisible] = useState(false)
  const [editingQuotation, setEditingQuotation] = useState(null)
  const [showMapLink, setShowMapLink] = useState(false)
  const [form] = Form.useForm()
  const [submitting, setSubmitting] = useState(false)

  // Dynamic products in form
  const [formItems, setFormItems] = useState(() => [
    { key: 'init-1', product: null, width: 0, height: 0, quantity: 1, unit_price: 0, discount_percent: 0 },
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
  const [selectedQuotation, setSelectedQuotation] = useState(null)

  // Create Order Modal
  const [createOrderModalVisible, setCreateOrderModalVisible] = useState(false)
  const [selectedQuotationForOrder, setSelectedQuotationForOrder] = useState(null)
  const [createOrderForm] = Form.useForm()

  // Approval Modal
  const [approvalModalVisible, setApprovalModalVisible] = useState(false)
  const [approvers, setApprovers] = useState([])
  const [submittingApproval, setSubmittingApproval] = useState(false)
  const [approvalForm] = Form.useForm()

  // Order Approval Modal
  const [orderModalVisible, setOrderModalVisible] = useState(false)
  const [orderApprovers, setOrderApprovers] = useState([])
  const [submittingOrder, setSubmittingOrder] = useState(false)
  const [orderForm] = Form.useForm()

  // Permissions
  const canCreate = hasPermission('sales.create')
  const canEdit = hasPermission('sales.edit')
  const canDelete = hasPermission('sales.delete')
  const requireApproval = hasPermission('sales.require_approval')
  const canExportPdf = hasPermission('sales.export_pdf')
  const canExportExcel = hasPermission('sales.export_excel')
  const [exportingExcel, setExportingExcel] = useState(false)

  const handleExportQuotationExcel = async (quotation) => {
    if (!quotation?.id) return
    setExportingExcel(true)
    const msgKey = `export-quotation-${quotation.id}`
    messageApi.open({ key: msgKey, type: 'loading', content: `Đang tạo file Excel báo giá ${quotation.quotation_number || ''}...`, duration: 0 })
    try {
      await downloadExcelFile(`/sales/quotations/${quotation.id}/export-excel/`, {
        fallbackFilename: `${quotation.quotation_number || `BaoGia_${quotation.id}`}.xlsx`,
      })
      messageApi.open({ key: msgKey, type: 'success', content: 'Đã xuất file Excel báo giá!', duration: 2.5 })
    } catch (err) {
      messageApi.open({ key: msgKey, type: 'error', content: err.message, duration: 4 })
    } finally {
      setExportingExcel(false)
    }
  }

  const fetchQuotations = useCallback(async (page = 1) => {
    await Promise.resolve()
    setLoading(true)
    try {
      const params = {
        page: page,
        page_size: pageSize
      }
      if (statusFilter) params.status = statusFilter
      if (searchQuery) params.search = searchQuery
      
      const res = await api.get('/sales/quotations/', { params })
      const data = res.data?.results ?? (Array.isArray(res.data) ? res.data : [])
      
      setTotalCount(res.data.count || data.length || 0)
      if (res.data.stats) {
        setStats(res.data.stats)
      }
      
      setQuotations(data)
      setCurrentPage(page)
    } catch {
      messageApi.error('Không thể tải danh sách báo giá.')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, searchQuery, pageSize, messageApi])

  const fetchCustomersAndProducts = useCallback(async () => {
    await Promise.resolve()
    try {
      const [custRes, prodRes, tmplRes, factoryRes] = await Promise.all([
        api.get('/crm/customers/').catch(() => ({ data: [] })),
        api.get('/inventory/products/').catch(() => ({ data: [] })),
        api.get('/sales/quotation-templates/my-company-template/').catch(() => ({ data: null })),
        api.get('/production/factories/').catch(() => ({ data: [] })),
      ])
      const custData = Array.isArray(custRes.data) ? custRes.data : custRes.data?.results ?? []
      if (injectedCustomerRef.current && !custData.find(c => c.id === injectedCustomerRef.current.id)) {
        custData.unshift(injectedCustomerRef.current);
      }
      const prodData = Array.isArray(prodRes.data) ? prodRes.data : prodRes.data?.results ?? []
      const factoryData = Array.isArray(factoryRes.data) ? factoryRes.data : factoryRes.data?.results ?? []
      setCustomers(custData)
      setProducts(prodData)
      setFactories(factoryData)
      if (tmplRes?.data) setCompanyTemplate(tmplRes.data)
    } catch {
      // ignore silently
    }
  }, [])

  useEffect(() => {
    fetchQuotations()
  }, [fetchQuotations])

  useEffect(() => {
    fetchCustomersAndProducts()
  }, [fetchCustomersAndProducts])

  useEffect(() => {
    const stateCustId = location.state?.createForCustomer
    const stateCustData = location.state?.customerData
    const params = new URLSearchParams(location.search)
    const queryCustId = params.get('customerId')
    const searchVal = params.get('search')

    if (searchVal) {
      handleSearchChange(searchVal)
    }

    const targetId = stateCustId || queryCustId
    if (targetId) {
      const numId = Number(targetId) || targetId
      openModal(null, numId, stateCustData)
      window.history.replaceState({}, '', '/quotations')
    }

    const viewData = location.state?.viewQuotationData
    if (viewData) {
      setSelectedQuotation(viewData)
      setDrawerVisible(true)
      // Xoá state để không tự mở lại khi refresh, nhưng giữ nguyên URL (có search param)
      navigate(location.pathname + location.search, { replace: true, state: {} })
    }
  }, [location.state, location.search])

  useEffect(() => {
    if (modalVisible && !editingQuotation) {
      const currentNotes = form.getFieldValue('notes')
      const fallback = 'Thanh toán 50% sau khi ký hợp đồng, 50% sau khi nghiệm thu thi công.'
      if (!currentNotes || currentNotes === fallback || currentNotes === companyTemplate?.footer_content || currentNotes === companyTemplate?.company_default_terms) {
        const newNotes = companySettings?.default_quotation_terms || companyTemplate?.company_default_terms || companyTemplate?.footer_content || fallback
        if (newNotes !== currentNotes) {
          form.setFieldsValue({ notes: newNotes })
        }
      }
    }
  }, [companySettings, companyTemplate, modalVisible, editingQuotation, form])

  // ── Filtered list ─────────────────────────────────────────────────────
  // Đã lọc bằng Server-side, không cần lọc local nữa
  const filteredQuotations = quotations

  // ── Stats (Server-side) ───────────────────────────────────────────────
  const totalDraft = stats.total_draft || 0
  const totalSent = stats.total_sent || 0
  const totalAccepted = stats.total_accepted || 0
  const totalAmountAccepted = stats.total_amount_accepted || 0

  // ── Helper to compute line total consistently ─────────────────────────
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
    
    // Default: calculate by quantity
    return Number((qty * price * (1 - discount / 100)).toFixed(0));
  }

  const computeServiceLineTotal = (item) => {
    const qty = Number(item.quantity || 1)
    const price = Number(item.unit_price || 0)
    const discount = Number(item.discount_percent || 0)
    return Number((qty * price * (1 - discount / 100)).toFixed(0))
  }

  // ── Helper for Excel rowSpan calculation ──────────────────────────────
  const computeRowSpan = (data, index, field = 'product') => {
    const currentItem = data[index];
    if (!currentItem) return 1;

    if (field === 'product') {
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

    if (index > 0 && data[index - 1][field] === currentItem[field]) return 0;
    let count = 1;
    for (let i = index + 1; i < data.length; i++) {
      if (data[i][field] === currentItem[field]) count++;
      else break;
    }
    return count;
  }

  const computeProductSTT = (data, index, field = 'product') => {
    let count = 0;
    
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

    for (let i = 0; i <= index; i++) {
      if (field === 'product') {
        if (i === 0 || !sameGroup(i, i - 1)) {
          count++;
        }
      } else {
        if (i === 0 || data[i][field] !== data[i - 1][field]) {
          count++;
        }
      }
    }
    return count;
  }

  // ── Template Snapshot Helper ───────────────────────────────────────────
  // Returns the effective template for a given quotation:
  // 1. If the quotation has a saved template_snapshot in custom_data → use it ("frozen" layout)
  // 2. Otherwise → fall back to the current company template
  const getEffectiveTemplate = (quotation) => {
    if (!quotation) return companyTemplate
    const snap = quotation?.custom_data?.template_snapshot
    if (snap && snap.code) return snap
    
    // Nếu là báo giá cũ không có snapshot, mặc định là STANDARD (Dọc)
    return {
      code: 'STANDARD',
      name: 'Tiêu chuẩn (Cũ)',
      layout_config: { paper_orientation: 'portrait' }
    }
  }

  // Backfill: when opening a quotation with no snapshot, silently save current template as snapshot
  const backfillTemplateSnapshot = async (quotation) => {
    if (!quotation) return
    if (quotation?.custom_data?.template_snapshot?.code) return // already has snapshot
    try {
      const snap = {
        code: 'STANDARD',
        name: 'Tiêu chuẩn (Cũ)',
        layout_config: { paper_orientation: 'portrait' }
      }
      const updated = {
        ...quotation,
        custom_data: { ...(quotation.custom_data || {}), template_snapshot: snap },
      }
      await api.patch(`/sales/quotations/${quotation.id}/`, {
        custom_data: updated.custom_data,
      })
      // Update local state so the current drawer session also benefits
      setSelectedQuotation(updated)
    } catch {
      // Non-critical — silently ignore
    }
  }

  // ── Handlers for modal form items ─────────────────────────────────────
  const handleAddLine = () => {
    setFormItems((prev) => [
      ...prev,
      { key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái', symbol: '', custom_data: {} },
    ])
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
      let rowSpan = 1;
      const matches = (item1, item2) => {
        if (item1.product && item2.product) return item1.product === item2.product;
        if (!item1.product && !item2.product) return item1.product_name === item2.product_name && (!!item1.product_name || item1.custom_data?.is_custom_size !== undefined || item1.custom_data?.is_child || item2.custom_data?.is_custom_size !== undefined || item2.custom_data?.is_child);
        return false;
      };
      for (let i = index + 1; i < prev.length; i++) {
        if (matches(prev[i], prev[i - 1])) {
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
        if (field === 'width' || field === 'height' || field === 'length') {
          const w = Number(field === 'width' ? value : currentItem.width || 0)
          const h = Number(field === 'height' ? value : currentItem.height || 0)
          const l = Number(field === 'length' ? value : currentItem.length || 0)
          if (w > 0 && h > 0) {
            currentItem.area = Number(((w * h) / 1000000).toFixed(4))
          } else if (l > 0 && w > 0) {
            currentItem.area = Number(((l * w) / 1000000).toFixed(4))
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

  // Calculate totals in modal
  const calculateModalTotal = () => {
    let subtotal = 0
    const effTmpl = getEffectiveTemplate(editingQuotation)
    formItems.forEach((item) => {
      subtotal += computeLineTotal(item, effTmpl) || 0
    })
    serviceItems.forEach((item) => {
      subtotal += computeServiceLineTotal(item)
    })
    return subtotal
  }

  // ── Open Modal ────────────────────────────────────────────────────────
  const openModal = (quotation = null, prefillCustomerId = null, prefillCustomerData = null) => {
    if (checkMaintenance()) return
    setEditingQuotation(quotation)
    if (quotation && quotation.customer) {
      if (quotation.customer_info?.name) {
        const injected = { id: quotation.customer, name: quotation.customer_info.name, phone: quotation.customer_info.phone || '' }
        injectedCustomerRef.current = injected
        setCustomers(prev => {
          if (!prev.find(c => c.id === quotation.customer)) {
            return [...prev, injected]
          }
          return prev
        })
      }
      // Đồng bộ thông tin mới nhất của khách hàng từ CRM
      api.get(`/crm/customers/${quotation.customer}/`).then(res => {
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
    const defaultTerms = companySettings?.default_quotation_terms || companyTemplate?.company_default_terms || companyTemplate?.footer_content || 'Thanh toán 50% sau khi ký hợp đồng, 50% sau khi nghiệm thu thi công.'
    const defaultPaymentTerms = 'Thanh toán 50% tạm ứng ngay sau khi xác nhận đơn hàng, 50% còn lại thanh toán sau khi bàn giao nghiệm thu.'
    if (quotation) {
      form.setFieldsValue({
        customer: quotation.customer,
        delivery_address: quotation.delivery_address || '',
        delivery_map_link: quotation.delivery_map_link || '',
        factory: quotation.factory,
        status: quotation.status,
        installation_date: quotation.installation_date ? dayjs(quotation.installation_date) : null,
        shipping_fee: Number(quotation.shipping_fee || 0),
        installation_fee: Number(quotation.installation_fee || 0),
        delivery_time: quotation.delivery_time !== undefined && quotation.delivery_time !== null ? quotation.delivery_time : '',
        warranty_months: quotation.warranty_months !== undefined && quotation.warranty_months !== null && String(quotation.warranty_months).trim() !== '' && Number(quotation.warranty_months) > 0 ? Number(quotation.warranty_months) : null,
        payment_terms: quotation.payment_terms || defaultPaymentTerms,
        payment_terms_schedule: quotation.payment_terms_schedule && quotation.payment_terms_schedule.length > 0 
          ? quotation.payment_terms_schedule 
          : [{ title: 'Thanh toán đợt 1', percentage: 100, type: 'deposit' }],
        vat_rate: Number(quotation.vat_rate || 0),
        validity_days: quotation.validity_days !== undefined && quotation.validity_days !== null && String(quotation.validity_days).trim() !== '' && Number(quotation.validity_days) > 0 ? Number(quotation.validity_days) : null,
        notes: quotation.notes,
        discount_total: Number(quotation.discount_total || 0),
      })
      setShowMapLink(!!quotation.delivery_map_link)
      if (quotation.items && quotation.items.length > 0) {
        // Sort items by id to ensure they are displayed in the exact order they were inserted
        const sortedItems = [...quotation.items].sort((a, b) => a.id - b.id)
        const mainItems = sortedItems.filter(it => it.item_type !== 'service')
        const srvItems = sortedItems.filter(it => it.item_type === 'service')

        if (mainItems.length > 0) {
          setFormItems(
            mainItems.map((it, idx) => {
              const prodObj = products.find((p) => p.id === it.product)
              return {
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
                product_image: it.product_image || (prodObj ? (prodObj.image_url || prodObj.image) : '') || '',
                unit: it.unit !== undefined && it.unit !== '' ? it.unit : (it.custom_data?.unit || (prodObj ? prodObj.unit : 'cái')),
                symbol: it.symbol !== undefined && it.symbol !== '' ? it.symbol : (it.custom_data?.symbol ?? ''),
                custom_data: {
                  ...(it.custom_data || {}),
                  symbol: it.symbol !== undefined && it.symbol !== '' ? it.symbol : (it.custom_data?.symbol ?? ''),
                },
                product_name: it.product_name || (prodObj ? prodObj.name : ''),
              }
            })
          )
        } else {
          setFormItems([{ key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái', symbol: '', custom_data: {} }])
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
          { key: Date.now(), product: null, width: 0, height: 0, length: 0, thickness: 0, area: 0, spec: '', warranty: '12 tháng', quantity: 1, unit_price: 0, discount_percent: 0, note: '', product_image: '', unit: 'cái', symbol: '', custom_data: {} },
        ])
        setServiceItems([])
      }
    } else {
      form.resetFields()
      form.setFieldsValue({
        customer: prefillCustomerId || undefined,
        status: 'draft',
        discount_total: 0,
        shipping_fee: 0,
        installation_fee: 0,
        delivery_time: '9 - 10 ngày',
        warranty_months: 36,
        payment_terms: defaultPaymentTerms,
        payment_terms_schedule: [{ title: 'Thanh toán đợt 1', percentage: 100, type: 'deposit' }],
        validity_days: 15,
        notes: defaultTerms,
      })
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

      // Validate items
      const validItems = formItems.filter((it) => it.product || it.product_name)
      const validServiceItems = serviceItems.filter((it) => it.product_name)
      if (validItems.length === 0 && validServiceItems.length === 0) {
        messageApi.error('Vui lòng chọn ít nhất 1 sản phẩm hoặc 1 dịch vụ/chi phí cho báo giá.')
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

      // Build template snapshot to freeze the current layout with this quotation
      const effTmpl = getEffectiveTemplate(editingQuotation)
      const templateSnapshot = effTmpl ? {
        id: effTmpl.id,
        code: effTmpl.code,
        name: effTmpl.name,
        layout_config: effTmpl.layout_config,
        layout_style: effTmpl.layout_style,
        footer_content: effTmpl.footer_content,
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
        installation_fee: Number(values.installation_fee || 0),
        delivery_time: values.delivery_time ? String(values.delivery_time).trim() : '',
        warranty_months: values.warranty_months !== undefined && values.warranty_months !== null && String(values.warranty_months).trim() !== '' ? Number(values.warranty_months) : 0,
        payment_terms: values.payment_terms || '',
        payment_terms_schedule: values.payment_terms_schedule || [],
        validity_days: values.validity_days !== undefined && values.validity_days !== null && String(values.validity_days).trim() !== '' ? Number(values.validity_days) : 0,
        subtotal: subtotal,
        vat_rate: Number(values.vat_rate || 0),
        vat_amount: vatAmount,
        discount_total: Number(values.discount_total || 0),
        total_amount: Math.max(0, totalAmt),
        custom_data: {
          ...(editingQuotation?.custom_data || {}),
          delivery_time: values.delivery_time ? String(values.delivery_time).trim() : '',
          warranty_months: values.warranty_months !== undefined && values.warranty_months !== null && String(values.warranty_months).trim() !== '' ? Number(values.warranty_months) : 0,
          validity_days: values.validity_days !== undefined && values.validity_days !== null && String(values.validity_days).trim() !== '' ? Number(values.validity_days) : 0,
          ...(templateSnapshot ? { template_snapshot: templateSnapshot } : {}),
        },
        items: [
          ...validItems.map((it) => {
            const prodObj = products.find((p) => p.id === it.product)
            return {
              product: it.product,
              product_name: it.product_name || (prodObj ? prodObj.name : 'Sản phẩm'),
              unit_price: Number(it.unit_price || 0),
              width: Math.round(Number(it.width || 0)),
              height: Math.round(Number(it.height || 0)),
              length: Math.round(Number(it.length || 0)),
              thickness: Math.round(Number(it.thickness || 0)),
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
              note: srv.note || '',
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
            }
          })
        ]
      }

      if (editingQuotation) {
        const patchRes = await api.patch(`/sales/quotations/${editingQuotation.id}/`, payload)
        messageApi.success('Cập nhật báo giá thành công!')
        if (selectedQuotation && selectedQuotation.id === editingQuotation.id) {
          setSelectedQuotation(patchRes.data)
        }
      } else {
        await api.post('/sales/quotations/', payload)
        messageApi.success('Tạo báo giá mới thành công!')
      }

      setModalVisible(false)
      fetchQuotations()
    } catch (error) {
      if (error.errorFields) {
        messageApi.error('Vui lòng điền đầy đủ các thông tin bắt buộc.')
        return
      }
      let detailMsg = error.response?.data?.detail || error.response?.data?.message
      if (!detailMsg && typeof error.response?.data === 'string') {
        detailMsg = error.response.data
      }
      if (!detailMsg && error.response?.data && typeof error.response.data === 'object') {
        const errList = []
        for (const [k, v] of Object.entries(error.response.data)) {
          const valStr = Array.isArray(v) ? v.join(', ') : (typeof v === 'object' ? JSON.stringify(v) : String(v))
          errList.push(`${k}: ${valStr}`)
        }
        if (errList.length > 0) detailMsg = errList.join('; ')
      }
      console.error('Lỗi khi lưu báo giá:', error.response?.data || error)
      messageApi.error(detailMsg || 'Lưu báo giá thất bại. Vui lòng thử lại.')
    } finally {
      setSubmitting(false)
    }
  }

  // ── Delete Quotation ──────────────────────────────────────────────────
  const handleDelete = async (id) => {
    if (checkMaintenance()) return
    try {
      await api.delete(`/sales/quotations/${id}/`)
      messageApi.success('Đã xoá báo giá.')
      fetchQuotations()
    } catch {
      messageApi.error('Không thể xoá báo giá này.')
    }
  }

  const loadApprovers = async () => {
    try {
      const res = await api.get('/users/users/')
      const userList = Array.isArray(res.data) ? res.data : (res.data?.results || [])
      const myDeptId = user?.department
      // Chỉ chọn Giám đốc (admin công ty) hoặc Trưởng phòng phụ trách trực tiếp CÓ QUYỀN DUYỆT BÁO GIÁ
      const validApprovers = userList.filter(u => {
        if (u.is_superuser) return true
        if (u.permissions && u.permissions.includes('sales.approve')) return true
        
        if (myDeptId && u.managed_department_ids && u.managed_department_ids.includes(myDeptId)) return true
        if (myDeptId && u.department === myDeptId && u.id !== user?.id && u.role_name && u.role_name.toLowerCase().includes('trưởng')) return true
        
        return false
      })
      setApprovers(validApprovers.length > 0 ? validApprovers : userList.filter(u => u.is_superuser))
    } catch {
      messageApi.error('Lỗi tải danh sách người duyệt.')
    }
  }

  // ── Submit Approval ────────────────────────────────────────────────────
  const openApprovalModal = async (record) => {
    setSelectedQuotation(record)
    setApprovalModalVisible(true)
    approvalForm.resetFields()
    await loadApprovers()
  }

  const handleSubmitApproval = async () => {
    try {
      const values = await approvalForm.validateFields()
      setSubmittingApproval(true)
      await api.post(`/sales/quotations/${selectedQuotation.id}/submit-approval/`, {
        approver_id: values.approver_id,
        description: values.description
      })
      messageApi.success('Đã gửi yêu cầu phê duyệt thành công!')
      setApprovalModalVisible(false)
      fetchQuotations()
    } catch (err) {
      if (err.errorFields) return
      messageApi.error(err.response?.data?.detail || 'Lỗi gửi duyệt.')
    } finally {
      setSubmittingApproval(false)
    }
  }

  // ── Convert Quotation to Order ────────────────────────────────────────
  const openCreateOrderModal = async (record) => {
    setSelectedQuotationForOrder(record)
    createOrderForm.resetFields()
    setCreateOrderModalVisible(true)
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
      setOrderApprovers(validApprovers.length > 0 ? validApprovers : userList.filter(u => u.is_superuser))
    } catch {
      messageApi.error('Lỗi tải danh sách người duyệt đơn hàng.')
    }
  }

  const handleConfirmCreateOrder = async () => {
    if (checkMaintenance()) return
    try {
      const values = await createOrderForm.validateFields()
      await api.post(`/sales/quotations/${selectedQuotationForOrder.id}/create-order/`, values)
      messageApi.success('🎉 Đã chuyển báo giá thành Đơn hàng chính thức và gửi duyệt!')
      setCreateOrderModalVisible(false)
      fetchQuotations()
    } catch (error) {
      if (error.name === 'ValidationError') return
      const msg = error.response?.data?.detail || 'Không thể tạo đơn hàng từ báo giá này.'
      messageApi.error(msg)
    }
  }

  // ── Copy Link & Activate Expiration ─────────────────────────────────────
  const handleCopyLink = async (quotation, isExtending = false) => {
    if (checkMaintenance()) return
    const isExpired = quotation.public_link_expires_at && dayjs(quotation.public_link_expires_at).isBefore(dayjs())
    const needsActivation = !quotation.public_link_expires_at || isExpired || isExtending
    
    try {
      let expires_at = quotation.public_link_expires_at
      if (needsActivation) {
        const res = await api.post(`/sales/quotations/${quotation.id}/activate-link/`)
        expires_at = res.data.public_link_expires_at
        if (selectedQuotation && selectedQuotation.id === quotation.id) {
          setSelectedQuotation({ ...selectedQuotation, public_link_expires_at: expires_at })
        }
        fetchQuotations() // Update list
      }
      const link = `${window.location.origin}/quote/${quotation.public_token}`
      navigator.clipboard.writeText(link)
      messageApi.success(needsActivation ? 'Đã copy link! Hệ thống bắt đầu đếm ngược 24h.' : 'Đã copy link gửi khách hàng!')
    } catch (err) {
      messageApi.error('Lỗi khi kích hoạt link chia sẻ.')
    }
  }

  // ── Print or Export Quotation to PDF (Clean Window with Exact Title) ────
  const handlePrintOrPDF = () => {
    if (!selectedQuotation) return
    if (!canExportPdf) {
      messageApi.warning('Bạn chưa được cấp quyền "Xuất PDF báo giá".')
      return
    }
    const contentEl = document.querySelector('.printable-quotation-content')
    const qNum = selectedQuotation.quotation_number || 'Bao_Gia'

    if (!contentEl) {
      const oldTitle = document.title
      document.title = qNum
      window.print()
      document.title = oldTitle
      return
    }

    const effectiveTmpl = getEffectiveTemplate(selectedQuotation)
    const rawConfig = effectiveTmpl?.layout_config || {}
    const isLand = rawConfig.paper_orientation === 'landscape'
      || effectiveTmpl?.layout_style === 'A4_Landscape'
      || effectiveTmpl?.code === 'production_landscape_a4'
      || selectedQuotation?.layout_style === 'A4_Landscape'

    // A4 kích thước thực (px at 96dpi): Portrait=794x1123, Landscape=1123x794
    const winW = isLand ? 1170 : 840
    const winH = isLand ? 860 : 1160

    // Collect all existing stylesheets from the current document
    const styleTags = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((el) => el.outerHTML)
      .join('\n')

    // Open dedicated printable window sized to A4
    const printWin = window.open('', '_blank', `width=${winW},height=${winH},toolbar=0,menubar=0,scrollbars=1`)
    if (!printWin) {
      const oldTitle = document.title
      document.title = qNum
      window.print()
      document.title = oldTitle
      return
    }

    // Đọc giá trị zoom/scale hiện tại từ DOM (được set bởi QuotationPrintView)
    const currentZoom = parseFloat(contentEl.style.zoom) || 1

    printWin.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>${qNum}</title>
        <!-- Preload Inter font để tránh lệch layout do fallback font -->
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
        ${styleTags}
        <style>
          /* ==== PRINT-WINDOW RESET ==== */
          * { box-sizing: border-box; }
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            color: #0f172a !important;
            font-family: 'Inter', ui-sans-serif, system-ui, Arial, sans-serif !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          /* Áp dụng đúng zoom mà user đã chọn */
          .printable-quotation-content {
            zoom: ${currentZoom} !important;
            transform: none !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          /* Ẩn các nút, thanh toolbar không cần thiết */
          button, .ant-btn, .no-print, .ant-drawer-header,
          .ant-drawer-close, .ant-drawer-mask { display: none !important; }
          /* Bảng */
          .ant-table-wrapper, .ant-spin-nested-loading,
          .ant-spin-container, .ant-table,
          .ant-table-container, .ant-table-content {
            overflow: visible !important;
            height: auto !important;
          }
          table {
            width: 100% !important;
            border-collapse: collapse !important;
          }
          thead { display: table-header-group !important; }
          tfoot { display: table-footer-group !important; }
          /* Giữ layout lưới khi in */
          .ant-col-md-16 { flex: 0 0 66.666666% !important; max-width: 66.666666% !important; }
          .ant-col-md-12 { flex: 0 0 50% !important; max-width: 50% !important; }
          .ant-col-md-8  { flex: 0 0 33.333333% !important; max-width: 33.333333% !important; }
          .ant-col-md-6  { flex: 0 0 25% !important; max-width: 25% !important; }
          .ant-col-md-24 { flex: 0 0 100% !important; max-width: 100% !important; }
          /* Khối ký tên */
          .signature-block {
            display: flex !important;
            flex-direction: row !important;
            justify-content: space-between !important;
            align-items: flex-start !important;
            width: 100% !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            margin-top: 24px !important;
          }
          .signature-block > div,
          .signature-block > .ant-col {
            width: 45% !important;
            max-width: 45% !important;
            flex: 0 0 45% !important;
          }
          /* ==== @PAGE ==== 
             Để có lề ở tất cả các trang, bắt buộc phải dùng @page margin.
             Người dùng sẽ phải tắt "Header and footers" trong Print Dialog để ẩn ngày/URL. */
          @page {
            size: A4 ${isLand ? 'landscape' : 'portrait'};
            margin: ${isLand ? '10mm 12mm' : '15mm 20mm'};
          }
          @media print {
            tr { page-break-inside: avoid !important; break-inside: avoid !important; }
          }
        </style>
      </head>
      <body>
        ${contentEl.outerHTML}
      </body>
      </html>
    `)

    printWin.document.close()
    printWin.focus()

    // Đợi 1200ms để font Inter load xong → tránh lệch layout logo/thông tin
    setTimeout(() => {
      printWin.print()
      printWin.close()
    }, 1200)
  }

  // ── Convert Quotation to Order ────────────────────────────────────────
  const openOrderModal = async (record) => {
    if (checkMaintenance()) return
    setSelectedQuotation(record)
    
    // Check if bypass is used but status is not accepted (for warning alert if needed)
    const requireSignature = hasPermission('sales.require_customer_signature');
    const hasBypass = !requireSignature;
    const isBypassingSignature = hasBypass && record.status !== 'accepted';
    
    setOrderModalVisible(true)
    orderForm.resetFields()
    
    // Default description
    orderForm.setFieldsValue({
        description: isBypassingSignature 
            ? `Tạo đơn hàng (Bỏ qua chữ ký khách hàng)`
            : `Đề xuất phê duyệt đơn hàng`
    })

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
      setOrderApprovers(validApprovers.length > 0 ? validApprovers : userList.filter(u => u.is_superuser))
    } catch {
      messageApi.error('Lỗi tải danh sách người duyệt đơn hàng.')
    }
  }

  const handleSubmitOrder = async () => {
    if (checkMaintenance()) return
    try {
      const values = await orderForm.validateFields()
      setSubmittingOrder(true)
      await api.post(`/sales/quotations/${selectedQuotation.id}/create-order/`, {
        approver_id: values.approver_id,
        description: values.description
      })
      messageApi.success('✅ Đã tạo đơn hàng và gửi yêu cầu phê duyệt thành công!')
      setOrderModalVisible(false)
      fetchQuotations()
    } catch (error) {
      if (error.errorFields) return
      const msg = error.response?.data?.detail || 'Không thể tạo đơn hàng từ báo giá này.'
      messageApi.error(msg)
    } finally {
      setSubmittingOrder(false)
    }
  }

  const canActOnPendingQuotation = (record) => {
    if (user?.is_superuser) return true
    if (companySettings?.allow_delegate_approval !== false) return true
    if (record.pending_approver_id) return record.pending_approver_id === user?.id
    if (record.pending_approver_role_id) return record.pending_approver_role_id === user?.role
    return true
  }

  const handleQuickApprove = async (id) => {
    try {
      await api.post(`/sales/quotations/${id}/quick-approve/`)
      messageApi.success('Đã duyệt báo giá thành công!')
      fetchQuotations()
    } catch (err) {
      messageApi.error(err.response?.data?.detail || 'Lỗi khi duyệt báo giá.')
    }
  }

  const handleQuickReject = async (id) => {
    try {
      await api.post(`/sales/quotations/${id}/quick-reject/`)
      messageApi.success('Đã từ chối báo giá!')
      fetchQuotations()
    } catch (err) {
      messageApi.error(err.response?.data?.detail || 'Lỗi khi từ chối báo giá.')
    }
  }

  const handleEditClick = (record) => {
    if (record.status === 'approved' || record.status === 'pending_approval') {
      Modal.confirm({
        title: 'Cảnh báo sửa Báo giá',
        content: 'Báo giá này đã được duyệt (hoặc đang chờ duyệt). Nếu bạn thay đổi dữ liệu, hệ thống sẽ tự động đưa báo giá về trạng thái "Nháp" và bạn phải trình duyệt lại. Bạn có chắc chắn muốn sửa không?',
        okText: 'Sửa Báo Giá',
        cancelText: 'Hủy',
        onOk: () => {
          openModal(record)
        }
      })
    } else {
      openModal(record)
    }
  }

  // ── Table Columns ─────────────────────────────────────────────────────
  const renderQuotationActions = (record) => (
    <Space wrap size={8}>
      {(() => {
        const requireSignature = hasPermission('sales.require_customer_signature');
        const hasBypass = !requireSignature;
        
        const canCreateOrder = record.status === 'accepted' || 
          (hasBypass && ['approved', 'sent'].includes(record.status)) ||
          (hasBypass && record.status === 'draft' && !requireApproval);
        
        if (!canCreateOrder) return null;

        if (record.order_status === 'pending') {
          return (
            <Tooltip title="Đơn hàng đang chờ quản lý phê duyệt">
              <Button size="small" disabled style={{ background: '#f1f5f9', color: '#64748b' }}>
                <ClockCircleOutlined /> Đang chờ duyệt ĐH
              </Button>
            </Tooltip>
          )
        }
        if (record.order_status === 'approved' || record.order_status === 'in_production' || record.order_status === 'shipping' || record.order_status === 'completed') {
          return (
            <Tooltip title="Đơn hàng đã được duyệt chính thức">
              <Button size="small" disabled style={{ background: '#dcfce7', color: '#15803d', borderColor: '#86efac' }}>
                <CheckCircleOutlined /> Đã tạo ĐH
              </Button>
            </Tooltip>
          )
        }
        if (record.order_status === 'rejected') {
          return (
            <Tooltip title="Đơn hàng đã bị từ chối. Vui lòng sang phần Đơn hàng để sửa lại.">
              <Button size="small" disabled style={{ background: '#fee2e2', color: '#b91c1c', borderColor: '#fca5a5' }}>
                <CloseCircleOutlined /> ĐH bị từ chối
              </Button>
            </Tooltip>
          )
        }
        return (
          <Popconfirm
            title="Xác nhận tạo đơn hàng?"
            description={hasBypass && record.status !== 'accepted' 
              ? "Khách hàng chưa ký xác nhận nhưng bạn có quyền Bỏ qua. Xác nhận tạo Đơn hàng?" 
              : "Bạn có chắc chắn muốn chuyển đổi báo giá này thành Đơn hàng chính thức không?"}
            onConfirm={() => openCreateOrderModal(record)}
            okText="Xác nhận"
            cancelText="Hủy"
          >
            <Button
              type="primary"
              size="small"
              icon={<FileDoneOutlined />}
              style={{ background: '#16a34a', borderColor: '#16a34a' }}
            >
              Tạo Đơn Hàng
            </Button>
          </Popconfirm>
        )
      })()}
      <Tooltip title={canExportPdf ? 'Xem chi tiết & In PDF' : 'Xem chi tiết'}>
        <Button
          type="text"
          shape="circle"
          icon={<FileTextOutlined style={{ color: '#2563eb' }} />}
          onClick={() => {
            setSelectedQuotation(record)
            setDrawerVisible(true)
            if (!record?.custom_data?.template_snapshot?.code) {
              setTimeout(() => backfillTemplateSnapshot(record), 500)
            }
          }}
        />
      </Tooltip>
      {canExportExcel && (
        <Tooltip title="Xuất Excel báo giá (.xlsx)">
          <Button
            type="text"
            shape="circle"
            icon={<FileExcelOutlined style={{ color: '#16a34a' }} />}
            onClick={() => handleExportQuotationExcel(record)}
          />
        </Tooltip>
      )}
      {(record.status === 'draft' || record.status === 'rejected') && hasPermission('sales.require_approval') ? (
        <Button
          type="default"
          size="small"
          onClick={() => openApprovalModal(record)}
        >
          Trình duyệt
        </Button>
      ) : null}
      {record.status === 'pending_approval' && hasPermission('sales.approve') && canActOnPendingQuotation(record) && (
        <Space size={4}>
          <Tooltip title="Duyệt báo giá">
            <Button
              type="primary"
              size="small"
              icon={<CheckCircleOutlined />}
              style={{ background: '#16a34a', borderColor: '#16a34a' }}
              onClick={() => handleQuickApprove(record.id)}
            >
              Duyệt
            </Button>
          </Tooltip>
          <Tooltip title="Từ chối">
            <Button
              danger
              type="primary"
              size="small"
              icon={<CloseCircleOutlined />}
              onClick={() => handleQuickReject(record.id)}
            >
              Từ chối
            </Button>
          </Tooltip>
        </Space>
      )}
      {canEdit && (user?.is_superuser || record.status !== 'accepted') && (
        <Tooltip title="Sửa báo giá">
          <Button
            type="text"
            shape="circle"
            icon={<EditOutlined style={{ color: '#d97706' }} />}
            onClick={() => handleEditClick(record)}
          />
        </Tooltip>
      )}
      {canDelete && record.status !== 'pending_approval' && (user?.is_superuser || record.status !== 'accepted') && (
        <Popconfirm
          title="Xoá báo giá?"
          description="Bạn có chắc chắn muốn xoá báo giá này không?"
          onConfirm={() => handleDelete(record.id)}
          okText="Xoá"
          cancelText="Hủy"
          okButtonProps={{ danger: true }}
        >
          <Tooltip title="Xoá"><Button type="text" danger shape="circle" icon={<DeleteOutlined />} /></Tooltip>
        </Popconfirm>
      )}
    </Space>
  )

  const columns = [
    {
      title: 'Mã báo giá',
      dataIndex: 'quotation_number',
      key: 'quotation_number',
      fixed: 'left',
      render: (val, record) => (
        <Space>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: 'rgba(37, 99, 235, 0.1)',
              color: '#2563eb',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
            }}
          >
            BG
          </div>
          <div>
            <Text
              strong
              style={{ color: '#2563eb', cursor: 'pointer', display: 'block' }}
              onClick={() => {
                setSelectedQuotation(record)
                setDrawerVisible(true)
                // Backfill snapshot for old quotations (non-blocking)
                if (!record?.custom_data?.template_snapshot?.code) {
                  setTimeout(() => backfillTemplateSnapshot(record), 500)
                }
              }}
            >
              {val || `BG-${record.id}`}
            </Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {dayjs(record.created_at).format('DD/MM/YYYY')}
            </Text>
          </div>
        </Space>
      ),
    },
    {
      title: 'Khách hàng',
      dataIndex: 'customer_name',
      key: 'customer_name',
      render: (val) => <Text strong>{val || '—'}</Text>,
    },
    {
      title: 'SĐT khách hàng',
      dataIndex: 'customer_phone',
      key: 'customer_phone',
      render: (val) => <Text>{val || '—'}</Text>,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (st) => {
        const cfg = statusConfig[st] || { label: st, color: 'default' }
        return <Tag color={cfg.color} icon={cfg.icon}>{cfg.label}</Tag>
      },
    },
    {
      title: 'Người tạo',
      dataIndex: 'created_by_name',
      key: 'created_by_name',
      render: (val, record) => (
        <div>
          <Tag color="blue">{val || 'Hệ thống'}</Tag>
          {record.status === 'pending_approval' && (
            <div style={{ marginTop: 2 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>Chờ duyệt:</Text>{' '}
              <Tag color={record.pending_approver_name ? 'gold' : 'default'}>
                {record.pending_approver_name || 'Duyệt chung'}
              </Tag>
            </div>
          )}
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
      render: (_, record) => renderQuotationActions(record),
    },
  ]

  // ── Dynamic Editable Table Columns based on Template ──────────────────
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
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center' }} value={val ?? 'lần'} onChange={(e) => handleServiceLineChange(idx, 'unit', e.target.value)} />,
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
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center' }} value={val ?? 'lần'} onChange={(e) => handleServiceLineChange(idx, 'unit', e.target.value)} />,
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

  const getItemColumns = () => {
    const effectiveTmpl = getEffectiveTemplate(editingQuotation)
    const productTableBlock = effectiveTmpl?.layout_config?.blocks?.find(b => b.type === 'product_table')
    const tmplCode = effectiveTmpl?.code || 'STANDARD'
    const isLandscape = tmplCode === 'production_landscape_a4' || effectiveTmpl?.layout_config?.paper_orientation === 'landscape'
    
    const productBlock = effectiveTmpl?.layout_config?.blocks?.find(b => b.type === 'product_table');
    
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
    // Only enable image features if explicitly configured in template (default: off)
    const hasTemplate = !!effectiveTmpl?.layout_config;
    const nameColCfg = hasTemplate
      ? (productBlock?.props?.columns || []).find(c => (typeof c === 'object' ? c.id : c) === 'name')
      : null;
    const noteColCfg = hasTemplate
      ? (productBlock?.props?.columns || []).find(c => (typeof c === 'object' ? c.id : c) === 'note')
      : null;
    const specColCfg = hasTemplate
      ? (productBlock?.props?.columns || []).find(c => (typeof c === 'object' ? c.id : c) === 'spec')
      : null;
    const nameAllowedCategories = (nameColCfg && typeof nameColCfg === 'object') ? (nameColCfg.allowedCategories || []) : [];
    const hasCategoryFilter = nameAllowedCategories && nameAllowedCategories.length > 0;
    const noteAllowedCategories = (noteColCfg && typeof noteColCfg === 'object') ? (noteColCfg.allowedCategories || []) : [];
    const hasNoteCategoryFilter = noteAllowedCategories && noteAllowedCategories.length > 0;
    const specAllowedCategories = (specColCfg && typeof specColCfg === 'object') ? (specColCfg.allowedCategories || []) : [];
    const hasSpecCategoryFilter = specAllowedCategories && specAllowedCategories.length > 0;
    
    // enableProductSuggest: "Bật tính năng Ghi nhớ / Lưu mẫu chữ" - independent of category filter
    // If nameColCfg not found (old template), default to true
    const enableProductSuggest = nameColCfg && typeof nameColCfg === 'object' ? nameColCfg.enableTemplate !== false : true;
    // Priority for name column input:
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
    const useComplexDimensions = productBlock?.props?.useComplexDimensions !== false;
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
          const fieldVal = getDimVal(record, field);
          return (
            <InputNumber
              min={0}
              step={1}
              precision={0}
              style={{ width: '100%', textAlign: 'center' }}
              value={fieldVal !== undefined && fieldVal !== null && fieldVal !== '' ? Math.round(Number(fieldVal)) : undefined}
              onChange={(v) => setDimVal(idx, record, field, v)}
              placeholder="0"
            />
          );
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
                            for (let i = idx + 1; i < prev.length; i++) {
                              const ni = prev[i];
                              const isSameGroup = (ni.product && ni.product === prev[idx].product) ||
                                (!ni.product && !prev[idx].product && ni.product_name === prev[idx].product_name && (!!ni.product_name || ni.custom_data?.is_custom_size !== undefined || ni.custom_data?.is_child));
                              if (!isSameGroup) break;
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
                        { id: 'btn_add_merged', label: 'Thêm gộp ô chờ', mergeColumns: ['height', 'width', 'thickness'] }
                      ]).map((btn, bidx) => (
                        <Button 
                          key={btn.id || bidx}
                          type="dashed" 
                          size="small" 
                          icon={<PlusOutlined />} 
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
          render: (val, record, idx) => {
            if (hasNoteCategoryFilter) {
              const noteOptions = groupProducts(products.filter(p => noteAllowedCategories.includes(p.category_name)), false);
              return (
                <AutoComplete
                  style={{ textAlign: 'center', width: '100%' }}
                  placeholder="Khóa, bản lề, kính..."
                  value={val || ''}
                  onChange={(v) => handleLineChange(idx, 'note', v)}
                  options={noteOptions}
                  filterOption={(inputValue, option) => (option?.value || '').toUpperCase().includes(inputValue.toUpperCase())}
                />
              );
            }
            return <CustomInfoInput templateKey="note" style={{ textAlign: 'center' }} placeholder="Khóa, bản lề, kính..." value={val || ''} onChange={(v) => handleLineChange(idx, 'note', v)} enableTemplate={noteColCfg?.enableTemplate !== false} />;
          },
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
          render: (val, record, idx) => <DebouncedInput style={{ textAlign: 'center' }} value={val ?? 'bộ'} onChange={(e) => handleLineChange(idx, 'unit', e.target.value)} />,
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
            const total = computeLineTotal(record, effectiveTmpl)
            return <Text strong style={{ color: '#16a34a', fontSize: 14 }}>{total !== null ? `${total.toLocaleString('vi-VN')} đ` : ''}</Text>
          },
        },
        {
          title: '',
          key: 'action',
          width: 50,
          render: (_, __, idx) => formItems.length > 1 ? (
            <Tooltip title="Xoá dòng"><Button type="text" danger shape="circle" icon={<DeleteOutlined />} onClick={() => handleRemoveLine(idx)} /></Tooltip>
          ) : null,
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
                          for (let i = idx + 1; i < prev.length; i++) {
                            const ni = prev[i];
                            const sameGroup = (ni.product && ni.product === prev[idx].product) ||
                              (!ni.product && !prev[idx].product && ni.product_name === prev[idx].product_name && (!!ni.product_name || ni.custom_data?.is_custom_size !== undefined || ni.custom_data?.is_child));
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
                      placeholder="Nhập sản phẩm..."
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
                        type="dashed" 
                        size="small" 
                        icon={<PlusOutlined />} 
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
              const noteOptions = groupProducts(products.filter(p => noteAllowedCategories.includes(p.category_name)), false);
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
                  options={noteOptions}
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
        } else if (col.id.startsWith('custom_')) {
          baseCols.push({
            title: col.title,
            dataIndex: col.id,
            key: col.id,
            id: col.id,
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
          const total = computeLineTotal(record, effectiveTmpl)
          return <Text strong style={{ color: '#16a34a' }}>{total !== null ? `${total.toLocaleString('vi-VN')} đ` : ''}</Text>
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
      
      // legacy support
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
      for (const c of (productTableBlock?.props?.columns || [])) {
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
        
        const canUpload = colCfg.allowImageUpload === true;
        
        let finalWidth = col.width;
        if (canUpload && colId !== 'action' && colId !== 'name') {
          if (!finalWidth || finalWidth < 125) finalWidth = 125;
        }

        return {
          ...col,
          title: finalTitle,
          width: finalWidth,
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

            // Image Upload Feature - only enable if explicitly set in column config (no legacy fallback)
            // colCfg và canUpload đã được khai báo ở outer scope (dòng 2107-2119), dùng trực tiếp
            if (canUpload && colId !== 'action' && colId !== 'name') { // Ensure not interfering with existing Product/Action logic
              const imgKey = colId === 'note' ? 'note_image' : `img_${colId}`;
              const imgUrl = record.custom_data?.[imgKey];
              
              innerChildren = (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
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
                        handleLineChange(idx, 'custom_data', { ...cd, [imgKey]: res.data.url });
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

            return { children: innerChildren, props: finalProps };
          }
        };
      });
    };

    return applyColFeatures(baseCols);
  }

  return (
    <section>
      {contextHolder}

      {/* ── Page Header & Stats ────────────────────────────────────────── */}
      <Row justify="space-between" align="middle" gutter={[12, 12]} style={{ marginBottom: isMobile ? 14 : 24 }}>
        <Col xs={24} md={12}>
          <Title level={3} style={{ margin: 0, fontWeight: 800 }}>
            <FileTextOutlined style={{ color: '#2563eb', marginRight: 10 }} />
            Quản lý Bán hàng & Báo giá
          </Title>
          <Text type="secondary">
            Tạo, theo dõi và chuyển đổi báo giá thành đơn hàng chính thức một cách chuyên nghiệp.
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
              <Button icon={<TableOutlined />} style={{ borderRadius: 10, height: 40 }} />
            </Popover>
            {isCompanyAdmin && (
              <Button 
                onClick={() => setGlobalColumnModalVisible(true)} 
                icon={<SettingOutlined />} 
                style={{ borderRadius: 10, height: 40 }} 
                title="Cấu hình cột hiển thị (Toàn Công ty)"
              />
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
                  background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                  boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)',
                }}
              >
                Tạo Báo Giá Mới
              </Button>
            )}
          </Space>
        </Col>
      </Row>

      {/* ── Cards Thống Kê (Minimal Premium) ─────────────────────────────── */}
      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        {/* Card 1: Nháp */}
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
            onMouseEnter={e => { e.currentTarget.style.borderColor = '#cbd5e1'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.05)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.02)'; }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>Báo giá nháp</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FileTextOutlined style={{ color: '#94a3b8', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#0f172a', lineHeight: 1, fontFamily: "'Inter', sans-serif" }}>{totalDraft}</div>
            </div>
          </div>
        </Col>

        {/* Card 2: Đã gửi */}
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
              <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>Đã gửi khách hàng</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <SendOutlined style={{ color: '#3b82f6', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#1d4ed8', lineHeight: 1, fontFamily: "'Inter', sans-serif" }}>{totalSent}</div>
            </div>
          </div>
        </Col>

        {/* Card 3: Đã chấp nhận */}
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
              <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>Đã chấp nhận</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckCircleOutlined style={{ color: '#22c55e', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#15803d', lineHeight: 1, fontFamily: "'Inter', sans-serif" }}>{totalAccepted}</div>
            </div>
          </div>
        </Col>

        {/* Card 4: Tổng doanh số */}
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
              <span style={{ fontSize: 13, fontWeight: 600, color: '#94a3b8' }}>Doanh số chốt</span>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(245, 158, 11, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FileDoneOutlined style={{ color: '#f59e0b', fontSize: 15 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: totalAmountAccepted >= 1e9 ? 22 : 26, fontWeight: 700, color: '#fbbf24', lineHeight: 1, fontFamily: "'Inter', sans-serif", letterSpacing: '-0.02em' }}>
                {totalAmountAccepted.toLocaleString('vi-VN')} đ
              </div>
            </div>
          </div>
        </Col>
      </Row>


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
          <Col xs={24} sm={12} md={8}>
            <Input
              placeholder="Tìm theo mã báo giá, tên, SĐT khách hàng..."
              prefix={<SearchOutlined style={{ color: '#94a3b8' }} />}
              value={searchInput}
              onChange={handleSearchChange}
              allowClear
              style={{ borderRadius: 8 }}
            />
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Select
              placeholder="Lọc theo trạng thái"
              value={statusFilter || undefined}
              onChange={(val) => setStatusFilter(val || '')}
              allowClear
              style={{ width: '100%' }}
            >
              <Option value="draft"><Badge status="default" text="Nháp" /></Option>
              <Option value="sent"><Badge status="processing" text="Đã gửi" /></Option>
              <Option value="accepted"><Badge status="success" text="Đã chấp nhận" /></Option>
              <Option value="rejected"><Badge status="error" text="Đã từ chối" /></Option>
            </Select>
          </Col>
        </Row>
      </Card>

      {/* ── Quotation Table ────────────────────────────────────────────── */}
      <Card
        style={{
          borderRadius: 12,
          boxShadow: '0 4px 16px rgba(0,0,0,0.05)',
        }}
        bodyStyle={{ padding: 0 }}
      >
        {isMobile ? (
          <List
            dataSource={filteredQuotations}
            loading={loading}
            pagination={{
              current: currentPage,
              pageSize: pageSize,
              total: totalCount,
              showSizeChanger: false,
              size: 'small',
              showTotal: (total) => `Tổng cộng ${total} báo giá`,
              onChange: (page) => fetchQuotations(page)
            }}
            renderItem={(record) => {
              const cfg = statusConfig[record.status] || statusConfig.draft
              return (
                <List.Item
                  style={{ padding: '16px', borderBottom: '1px solid #f0f0f0', display: 'block' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, alignItems: 'center' }}>
                    <Text strong style={{ color: '#2563eb' }}>{record.quotation_number}</Text>
                    <Tag color={cfg.color} icon={cfg.icon} style={{ margin: 0 }}>{cfg.label}</Tag>
                  </div>
                  <div style={{ marginBottom: 4 }}>
                    <Text type="secondary" style={{ fontSize: 13 }}>Khách hàng: </Text>
                    <Text strong>{record.customer_name || 'Khách lẻ'}</Text>
                  </div>
                  <div style={{ marginBottom: 4 }}>
                    <Text type="secondary" style={{ fontSize: 13 }}>Ngày tạo: </Text>
                    <Text>{dayjs(record.created_at).format('DD/MM/YYYY')}</Text>
                  </div>
                  {record.status === 'pending_approval' && (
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
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
                    {renderQuotationActions(record)}
                  </div>
                </List.Item>
              )
            }}
          />
        ) : (
          <Table scroll={{ x: 'max-content' }}
            sticky={{ offsetHeader: 0, getContainer: () => document.getElementById('main-content-scroll') }}
            columns={effectiveAvailableOptionsOrder.filter(k => effectiveVisibleColumns.includes(k)).map(k => columns.find(c => c.key === k)).filter(Boolean)}
            dataSource={filteredQuotations}
            rowKey="id"
            loading={loading}
            onChange={(pagination) => {
              if (pagination.current !== currentPage) {
                fetchQuotations(pagination.current)
              }
            }}
            pagination={{
              current: currentPage,
              pageSize: pageSize,
              total: totalCount,
              showSizeChanger: false,
              showTotal: (total, range) => `${range[0]}-${range[1]} của ${total} báo giá`,
            }}
          />
        )}
      </Card>

      {/* ── Modal Add / Edit Quotation ─────────────────────────────────── */}
      <Modal
        title={
          <Space>
            <FileTextOutlined style={{ color: '#2563eb' }} />
            <Text strong style={{ fontSize: 18 }}>
              {editingQuotation ? `Chỉnh sửa Báo giá (${editingQuotation.quotation_number})` : 'Tạo Báo Giá Mới'}
            </Text>
          </Space>
        }
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText="Lưu Báo Giá"
        cancelText="Hủy"
        width={1050}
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
                <Select disabled={requireApproval && !['approved', 'sent', 'accepted'].includes(editingQuotation?.status)}>
                  <Option value="draft">Nháp</Option>
                  {(!requireApproval || ['approved', 'sent', 'accepted'].includes(editingQuotation?.status)) && (
                    <Option value="sent">Đã gửi</Option>
                  )}
                  {user?.is_superuser && <Option value="accepted">Đã chấp nhận</Option>}
                  <Option value="rejected">Đã từ chối</Option>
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
          <Divider style={{ margin: '12px 0' }}>
            <Space>
              <Text strong>Bảng Tính Chi Tiết Hạng Mục (Mẫu: {getEffectiveTemplate(editingQuotation)?.name || 'Tiêu chuẩn'})</Text>
              <Tag color="blue">{formItems.length} dòng</Tag>
            </Space>
          </Divider>

          <div style={{ marginBottom: 16, border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
            <DndContext sensors={sensors} modifiers={[restrictToVerticalAxis]} onDragEnd={(e) => handleDragEnd(e, formItems, setFormItems)}>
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

          <Button type="dashed" onClick={handleAddLine} block icon={<PlusOutlined />} style={{ marginBottom: 20 }}>
            Thêm dòng sản phẩm / hạng mục mới
          </Button>

          <Divider style={{ margin: '12px 0' }}>
            <Space>
              <Text strong>Dịch Vụ & Chi Phí Phát Sinh</Text>
              <Tag color="blue">{serviceItems.length} dịch vụ</Tag>
            </Space>
          </Divider>

          <div style={{ marginBottom: 16, border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
            <DndContext sensors={sensors} modifiers={[restrictToVerticalAxis]} onDragEnd={(e) => handleDragEnd(e, serviceItems, setServiceItems)}>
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

          <Button type="dashed" onClick={handleAddServiceLine} block icon={<PlusOutlined />} style={{ marginBottom: 20 }}>
            Thêm dịch vụ / chi phí phát sinh
          </Button>

          <Card size="small" style={{ background: '#f8fafc', borderRadius: 8, marginBottom: 16 }}>
            {(() => {
              const effTmpl = getEffectiveTemplate(editingQuotation);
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
            <Col xs={24} sm={8}>
              <Form.Item name="delivery_time" label="Thời gian giao hàng / thi công">
                <Input placeholder="9 - 10 ngày..." />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="warranty_months" label="Thời hạn bảo hành (tháng)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="validity_days" label="Hiệu lực báo giá (ngày)">
                <InputNumber min={0} style={{ width: '100%' }} />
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

          <Form.Item name="notes" label="Ghi chú & Điều khoản chung">
            <TextArea
              rows={3}
              placeholder="VD: Báo giá có hiệu lực trong vòng 15 ngày. Chưa bao gồm thuế VAT..."
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal Tạo Đơn Hàng từ Báo giá */}
      <Modal
        title={`Tạo đơn hàng từ báo giá ${selectedQuotationForOrder?.quotation_number || ''}`}
        open={createOrderModalVisible}
        onCancel={() => setCreateOrderModalVisible(false)}
        onOk={handleConfirmCreateOrder}
        okText="Tạo đơn hàng"
        cancelText="Hủy"
      >
        <div style={{ marginBottom: 16 }}>
          <Text type="secondary">
            Đơn hàng mới sẽ được tự động gửi trình duyệt. Vui lòng chọn người duyệt cho đơn hàng.
          </Text>
        </div>
        <Form form={createOrderForm} layout="vertical">
          <Form.Item 
            name="approver_id" 
            label="Chọn người duyệt đơn hàng" 
            rules={[{ required: true, message: 'Vui lòng chọn người duyệt' }]}
          >
            <Select placeholder="Chọn quản lý / giám đốc..." showSearch optionFilterProp="children">
              {orderApprovers.map(u => (
                <Option key={u.id} value={u.id}>
                  {u.full_name ? `${u.full_name} (${u.username})` : u.username} {u.role_name ? `- ${u.role_name}` : ''}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="description" label="Ghi chú trình duyệt (nếu có)">
            <TextArea rows={3} placeholder="VD: Đơn hàng tạo từ báo giá, xin sếp duyệt giúp em..." />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal Trình Duyệt */}
      <Modal
        title="Trình duyệt báo giá"
        open={approvalModalVisible}
        onCancel={() => setApprovalModalVisible(false)}
        onOk={handleSubmitApproval}
        confirmLoading={submittingApproval}
        okText="Gửi duyệt"
        cancelText="Hủy"
      >
        <div style={{ marginBottom: 16 }}>
          <Text type="secondary">
            Báo giá sẽ được chuyển sang trạng thái <strong>Chờ duyệt</strong>. Bạn không thể chỉnh sửa hay gửi báo giá cho khách cho đến khi được duyệt.
          </Text>
        </div>
        <Form form={approvalForm} layout="vertical">
          <Form.Item 
            name="approver_id" 
            label="Chọn người duyệt" 
            rules={[{ required: true, message: 'Vui lòng chọn người duyệt' }]}
          >
            <Select placeholder="Chọn quản lý / giám đốc..." showSearch optionFilterProp="children">
              {approvers.map(u => (
                <Option key={u.id} value={u.id}>
                  {u.full_name ? `${u.full_name} (${u.username})` : u.username} {u.role_name ? `- ${u.role_name}` : ''}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="description" label="Ghi chú trình duyệt (nếu có)">
            <TextArea rows={3} placeholder="VD: Báo giá này có chiết khấu 15% cho khách hàng VIP, xin sếp duyệt giúp em..." />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal Chọn Người Duyệt Đơn Hàng */}
      <Modal
        title="Tạo đơn hàng & Chọn người duyệt"
        open={orderModalVisible}
        onCancel={() => setOrderModalVisible(false)}
        onOk={handleSubmitOrder}
        confirmLoading={submittingOrder}
        okText="Tạo đơn hàng"
        cancelText="Hủy"
      >
        <div style={{ marginBottom: 16 }}>
            <Text type="secondary">
                Báo giá sẽ được chuyển thành Đơn hàng và gửi phê duyệt. Bạn không thể chỉnh sửa báo giá sau khi đã tạo đơn.
            </Text>
        </div>
        <Form form={orderForm} layout="vertical">
          <Form.Item
            name="approver_id"
            label="Chọn người duyệt đơn hàng"
            rules={[{ required: true, message: 'Vui lòng chọn người duyệt' }]}
          >
            <Select placeholder="Chọn quản lý / giám đốc..." showSearch optionFilterProp="children">
              {orderApprovers.map(a => (
                <Option key={a.id} value={a.id}>
                  {a.full_name || a.username} ({a.username}) {a.is_company_admin ? ' - Giám đốc' : ''}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="description" label="Ghi chú thêm cho người duyệt (nếu có)">
            <TextArea rows={3} placeholder="VD: Xin sếp duyệt gấp đơn hàng này..." />
          </Form.Item>
        </Form>
      </Modal>

      {/* ── Drawer View Quotation Details ──────────────────────────────── */}
      <Drawer
        title={(() => {
          const et = getEffectiveTemplate(selectedQuotation)
          const isLandEt = et?.layout_config?.paper_orientation === 'landscape' || et?.code === 'production_landscape_a4'
          const expiresAt = selectedQuotation?.public_link_expires_at
          const isExpired = expiresAt && dayjs(expiresAt).isBefore(dayjs())
          const hoursLeft = expiresAt && !isExpired ? dayjs(expiresAt).diff(dayjs(), 'hour') : 0
          
          return (
            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'flex-start', flexWrap: 'wrap', gap: isMobile ? 10 : 16 }}>
              <Space direction="vertical" size={0} style={{ flex: isMobile ? 'none' : 1, width: isMobile ? '100%' : 'auto', minWidth: 0 }}>
                <Space wrap size={6}>
                  <PrinterOutlined style={{ color: '#2563eb' }} />
                  <Text strong style={{ fontSize: isMobile ? 15 : 16 }}>Chi tiết Báo Giá {selectedQuotation?.quotation_number}</Text>
                  {isLandEt && <Tag color="purple">Khổ Ngang A4</Tag>}
                  {selectedQuotation?.custom_data?.template_snapshot?.code && (
                    <Tag color="cyan" style={{ fontSize: 11 }}>{selectedQuotation.custom_data.template_snapshot.name}</Tag>
                  )}
                </Space>
                {expiresAt && (
                  <div style={{ marginTop: 4 }}>
                    {isExpired ? (
                      <Text type="danger" style={{ fontSize: 13, fontWeight: 600 }}>
                        <CloseCircleOutlined /> Link gửi khách đã HẾT HẠN. Vui lòng bấm "Gia hạn" để khách có thể xem lại!
                      </Text>
                    ) : (
                      <Text type={hoursLeft <= 6 ? 'danger' : 'warning'} style={{ fontSize: 13, fontWeight: 600 }}>
                        <ClockCircleOutlined /> Link hết hạn lúc {dayjs(expiresAt).format('HH:mm DD/MM/YYYY')} (Còn {hoursLeft} tiếng) - Hãy gọi điện giục khách ký!
                      </Text>
                    )}
                  </div>
                )}
              </Space>

              <Space wrap size={8} style={{ width: isMobile ? '100%' : 'auto' }}>
                {selectedQuotation?.public_token && hasPermission('sales.require_customer_signature') && selectedQuotation?.status !== 'pending_approval' && (!requireApproval || ['approved', 'sent', 'accepted'].includes(selectedQuotation?.status)) && (() => {
                  if (isExpired) {
                    return (
                      <Button
                        type="primary"
                        danger
                        size={isMobile ? 'small' : 'middle'}
                        icon={<ClockCircleOutlined />}
                        style={{ fontWeight: 600 }}
                        onClick={() => handleCopyLink(selectedQuotation, true)}
                      >
                        Gia hạn Link 24h
                      </Button>
                    )
                  }
                  return (
                    <Button
                      type="dashed"
                      size={isMobile ? 'small' : 'middle'}
                      icon={<SendOutlined />}
                      style={{ color: '#059669', borderColor: '#059669', fontWeight: 600 }}
                      onClick={() => handleCopyLink(selectedQuotation, false)}
                    >
                      Copy Link Gửi Khách
                    </Button>
                  )
                })()}
                {canExportPdf && (
                  <Button
                    type="primary"
                    size={isMobile ? 'small' : 'middle'}
                    icon={<PrinterOutlined />}
                    style={{ background: '#1d4ed8', fontWeight: 600, padding: isMobile ? '0 14px' : '0 20px' }}
                    onClick={handlePrintOrPDF}
                  >
                    In / Xuất PDF Báo Giá
                  </Button>
                )}
                {canExportExcel && (
                  <Button
                    size={isMobile ? 'small' : 'middle'}
                    icon={<FileExcelOutlined />}
                    loading={exportingExcel}
                    style={{ color: '#15803d', borderColor: '#86efac', background: '#f0fdf4', fontWeight: 600 }}
                    onClick={() => handleExportQuotationExcel(selectedQuotation)}
                  >
                    Xuất Excel
                  </Button>
                )}
              </Space>
            </div>
          )
        })()}
        width={(() => {
          const et = getEffectiveTemplate(selectedQuotation)
          const targetW = (et?.layout_config?.paper_orientation === 'landscape' || et?.code === 'production_landscape_a4') ? 1080 : 920
          return window.innerWidth < targetW ? '100%' : targetW
        })()}
        open={drawerVisible}
        onClose={() => setDrawerVisible(false)}
      >
        {selectedQuotation && (() => {
          // Use snapshot template frozen at creation time, fallback to current company template
          const effectiveTemplate = getEffectiveTemplate(selectedQuotation)
          const isLand = effectiveTemplate?.layout_config?.paper_orientation === 'landscape' || effectiveTemplate?.code === 'production_landscape_a4'
          const themeColor = effectiveTemplate?.layout_config?.theme_color || '#1649c9'
          return (
          <QuotationPrintView 
            quotation={selectedQuotation} 
            effectiveTemplate={effectiveTemplate} 
            isCompanyAdmin={isCompanyAdmin} 
            products={products} 
            documentType="quotation"
          />
          )
        })()}
      </Drawer>
    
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

