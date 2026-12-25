import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BankOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  ColumnWidthOutlined,
  EyeOutlined,
  FileTextOutlined,
  SaveOutlined,
  SettingOutlined,
  TagOutlined,
  ThunderboltOutlined,
  UploadOutlined,
  UserOutlined,
  SafetyCertificateOutlined,
  PartitionOutlined,
  ProfileOutlined,
  CopyOutlined,
  FormatPainterOutlined,
  DeleteOutlined,
} from '@ant-design/icons'
import {
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message,
  theme,
  Switch,
  Popconfirm,
  Alert,
} from 'antd'
import api from '../../utils/api'
import { getSafeMediaUrl } from '../../utils/mediaUtils'
import { useAuth } from '../../contexts/AuthContext'
import { useResponsive } from '../../hooks/useResponsive'
import QuotationRenderer from '../../components/QuotationRenderer'

const { Title, Text, Paragraph } = Typography
const { Option } = Select

export default function CompanyGeneralSettings() {
  const navigate = useNavigate()
  const { token } = theme.useToken()
  const { checkMaintenance, hasPermission, isCompanyAdmin, refreshSettings } = useAuth()
  const { isMobile } = useResponsive()
  const canEditSettings = isCompanyAdmin || hasPermission('settings.company')
  const [messageApi, contextHolder] = message.useMessage()
  const [loading, setLoading] = useState(false)

  const [settings, setSettings] = useState(null)
  const [templates, setTemplates] = useState([])
  const [companyInfo, setCompanyInfo] = useState(null)
  const [logoFile, setLogoFile] = useState(null)
  const [stampFile, setStampFile] = useState(null)
  const [signatureFile, setSignatureFile] = useState(null)

  const [nextSequence, setNextSequence] = useState(null)
  const [updatingSequence, setUpdatingSequence] = useState(false)
  const [syncModalVisible, setSyncModalVisible] = useState(false)
  const [syncType, setSyncType] = useState('DH')
  const [syncConfirmText, setSyncConfirmText] = useState('')
  const [syncing, setSyncing] = useState(false)

  const [form] = Form.useForm()
  const [companyForm] = Form.useForm()

  // Preview modal
  const [previewModalVisible, setPreviewModalVisible] = useState(false)
  const [selectedTemplate, setSelectedTemplate] = useState(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const [settingsRes, templatesRes, compRes] = await Promise.all([
        api.get('users/company-settings/'),
        api.get('sales/quotation-templates/active/'),
        api.get('users/my-company/').catch(() => ({ data: null })),
      ])
      setSettings(settingsRes.data)
      setTemplates(templatesRes.data || [])
      if (compRes?.data) {
        setCompanyInfo(compRes.data)
        companyForm.setFieldsValue({
          name: compRes.data.name || '',
          tax_code: compRes.data.tax_code || '',
          phone: compRes.data.phone || '',
          address: compRes.data.address || '',
          director_name: compRes.data.director_name || '',
          director_title: compRes.data.director_title || 'Giám đốc',
        })
      }
      form.setFieldsValue({
        order_prefix: settingsRes.data.order_prefix || 'DH',
        code_include_company_prefix: settingsRes.data.code_include_company_prefix !== false,
        code_include_doc_type: true, // Bắt buộc luôn bằng true
        code_include_date: settingsRes.data.code_include_date !== false,
        continuous_sequence_numbering: settingsRes.data.continuous_sequence_numbering || false,
        independent_sequence_on_derived: settingsRes.data.independent_sequence_on_derived || false,
        lead_routing: settingsRes.data.lead_routing || 'manual',
        timezone: settingsRes.data.timezone || 'Asia/Ho_Chi_Minh',
        list_page_size: settingsRes.data.list_page_size || 1000,
        inactive_days_threshold: settingsRes.data.inactive_days_threshold || 0,
        follow_up_remind_before_hours: settingsRes.data.follow_up_remind_before_hours || 24,
        require_order_customer: settingsRes.data.require_order_customer || false,
        require_order_installation_date: settingsRes.data.require_order_installation_date || false,
        require_order_factory: settingsRes.data.require_order_factory || false,
        require_order_delivery_address: settingsRes.data.require_order_delivery_address || false,
        allow_delegate_approval: settingsRes.data.allow_delegate_approval !== false,
        quotation_template: settingsRes.data.quotation_template || null,
        default_quotation_terms: settingsRes.data.default_quotation_terms || '',
        custom_quotation_title: settingsRes.data.custom_quotation_title || '',
        custom_order_title: settingsRes.data.custom_order_title || '',
        default_warranty_content: settingsRes.data.default_warranty_content || '',
        default_warranty_rules: settingsRes.data.default_warranty_rules || '',
        pipeline_status_labels: settingsRes.data.pipeline_status_labels || {
          new: 'Khách mới',
          potential: 'Tiềm năng',
          active: 'Đang hoạt động',
          has_order: 'Đã có đơn hàng',
          repeat_order: 'Mua thêm đơn hàng',
          lost: 'Đã mất',
        },
      })
    } catch (err) {
      console.error('Failed to fetch company settings:', err)
      messageApi.error('Không thể tải cài đặt công ty.')
    } finally {
      setLoading(false)
    }
  }, [form, companyForm, messageApi])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const handleSaveCompany = async (values) => {
    if (checkMaintenance()) return
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('name', values.name || '')
      formData.append('tax_code', values.tax_code || '')
      formData.append('phone', values.phone || '')
      formData.append('address', values.address || '')
      formData.append('director_name', values.director_name || '')
      formData.append('director_title', values.director_title || 'Giám đốc')
      if (logoFile) {
        formData.append('logo', logoFile)
      }
      if (stampFile) {
        formData.append('stamp_image', stampFile)
      }
      if (signatureFile) {
        formData.append('director_signature', signatureFile)
      }
      const res = await api.patchForm('users/my-company/', formData)
      setCompanyInfo(res.data)
      setLogoFile(null)
      setStampFile(null)
      setSignatureFile(null)
      messageApi.success('Cập nhật thông tin, Logo, Con dấu và Chữ ký thành công!')
      fetchData()
    } catch {
      messageApi.error('Lỗi khi cập nhật thông tin công ty.')
    } finally {
      setLoading(false)
    }
  }

  const handleCloneTemplate = async (id) => {
    try {
      setLoading(true)
      const res = await api.post(`sales/quotation-templates/${id}/clone/`)
      messageApi.success('Đã tạo bản sao thành công!')
      fetchData()
      navigate(`/admin/quotation-templates/${res.data.id}/builder`)
    } catch (err) {
      messageApi.error('Lỗi khi tạo bản sao.')
      setLoading(false)
    }
  }

  const handleDeleteTemplate = async (id) => {
    try {
      setLoading(true)
      await api.delete(`sales/quotation-templates/${id}/`)
      messageApi.success('Đã xóa mẫu báo giá!')
      fetchData()
    } catch (err) {
      messageApi.error('Lỗi khi xóa mẫu báo giá.')
      setLoading(false)
    }
  }

  const handleSaveGeneral = async (values) => {
    if (checkMaintenance()) return
    setLoading(true)
    try {
      await api.patch('users/company-settings/', values)
      messageApi.success('Cập nhật cài đặt chung thành công!')
      if (refreshSettings) await refreshSettings()
      fetchData()
    } catch {
      messageApi.error('Lỗi khi lưu cài đặt.')
    } finally {
      setLoading(false)
    }
  }

  const handleUpdateSequence = async () => {
    if (checkMaintenance()) return
    if (!nextSequence) {
      messageApi.warning('Vui lòng nhập số thứ tự tiếp theo.')
      return
    }
    const currentPrefix = form.getFieldValue('order_prefix') || 'DH'
    setUpdatingSequence(true)
    try {
      const res = await api.post('users/company-settings/update-sequence/', {
        prefix: 'DH', // Backend expects doc_type ('DH'), not company prefix
        next_sequence: nextSequence
      })
      messageApi.success(res.data.message)
      setNextSequence(null)
      fetchData()
    } catch (err) {
      messageApi.error(err.response?.data?.error || 'Lỗi khi cập nhật số thứ tự.')
    } finally {
      setUpdatingSequence(false)
    }
  }

  const handleSyncSequence = async () => {
    if (syncConfirmText !== 'RESET') {
      messageApi.error('Vui lòng gõ chữ RESET để xác nhận.')
      return
    }
    setSyncing(true)
    try {
      const res = await api.post('/users/company-settings/sync-sequence/', { prefix: syncType })
      messageApi.success(res.data.message)
      setSyncModalVisible(false)
      setSyncConfirmText('')
      fetchData()
    } catch (err) {
      console.error(err)
      messageApi.error(err.response?.data?.error || 'Đồng bộ thất bại.')
    } finally {
      setSyncing(false)
    }
  }


  const handleApplyTemplate = async (templateId) => {
    if (checkMaintenance()) return
    setLoading(true)
    try {
      await api.patch('users/company-settings/', { quotation_template: templateId })
      const tmpl = templates.find((t) => t.id === templateId)
      messageApi.success(`Đã áp dụng mẫu báo giá "${tmpl?.name || ''}" cho doanh nghiệp!`)
      fetchData()
    } catch {
      messageApi.error('Lỗi khi áp dụng mẫu báo giá.')
    } finally {
      setLoading(false)
    }
  }

  const handlePreview = (template) => {
    setSelectedTemplate(template)
    setPreviewModalVisible(true)
  }

  // Xác định ID mẫu đang áp dụng (nếu null thì mẫu có is_default là mẫu áp dụng)
  const activeTemplateId =
    settings?.quotation_template ||
    templates.find((t) => t.is_default)?.id ||
    null

  const renderMediaUploader = (label, existingUrl, altText, file, setFile, btnText, emptyText) => {
    const uploadNode = (
      <Upload
        fileList={file ? [{ uid: '-1', name: file.name, status: 'done' }] : []}
        beforeUpload={(nextFile) => { setFile(nextFile); return false }}
        maxCount={1}
        accept="image/*"
        showUploadList={true}
        onRemove={() => setFile(null)}
      >
        <Button size={isMobile ? 'middle' : 'small'} icon={<UploadOutlined />} style={{ borderRadius: 8 }}>
          {btnText}
        </Button>
      </Upload>
    )

    if (isMobile) {
      return (
        <Col xs={24} key={altText}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: 10,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 12,
              textAlign: 'left',
            }}
          >
            {existingUrl ? (
              <img
                src={getSafeMediaUrl(existingUrl)}
                alt={altText}
                style={{
                  width: 64,
                  height: 52,
                  objectFit: 'contain',
                  background: '#fff',
                  border: '1px solid #e2e8f0',
                  padding: 4,
                  borderRadius: 8,
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 64,
                  height: 52,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: '#fff',
                  border: '1px dashed #cbd5e1',
                  borderRadius: 8,
                  flexShrink: 0,
                  textAlign: 'center',
                  padding: 4,
                }}
              >
                <Text type="secondary" style={{ fontSize: 10, lineHeight: 1.2 }}>{emptyText}</Text>
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 13 }}>{label}</Text>
              {uploadNode}
            </div>
          </div>
        </Col>
      )
    }

    return (
      <Col xs={24} sm={8} style={{ textAlign: 'center', marginBottom: 16 }} key={altText}>
        <Text strong style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>{label}</Text>
        {existingUrl ? (
          <img
            src={getSafeMediaUrl(existingUrl)}
            alt={altText}
            style={{ display: 'block', margin: '0 auto', maxHeight: 70, maxWidth: '100%', objectFit: 'contain', marginBottom: 8, border: '1px solid #e2e8f0', padding: 4, borderRadius: 6 }}
          />
        ) : (
          <div style={{ padding: 12, background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: 8, marginBottom: 8 }}>
            <Text type="secondary" style={{ fontSize: 11 }}>{emptyText}</Text>
          </div>
        )}
        {uploadNode}
      </Col>
    )
  }

  return (
    <div style={{ width: '100%', minWidth: 0 }}>
      {contextHolder}

      {isMobile ? (
        <div style={{ marginBottom: 12, padding: '0 2px' }}>
          <Text type="secondary" style={{ fontSize: 13, lineHeight: 1.45, display: 'block' }}>
            Cấu hình thông tin công ty, quy tắc chứng từ và lựa chọn Mẫu báo giá áp dụng khi in ấn
          </Text>
        </div>
      ) : (
        <div style={{ marginBottom: 24 }}>
          <Title level={2} style={{ margin: 0 }}>
            <SettingOutlined style={{ marginRight: 12, color: token.colorPrimary }} />
            Cài đặt chung & Mẫu Báo Giá
          </Title>
          <Text type="secondary">
            Cấu hình quy tắc nghiệp vụ, tiền tố đơn hàng và lựa chọn Mẫu báo giá hiển thị khi in ấn cho doanh nghiệp
          </Text>
        </div>
      )}

      {/* ── Section 0: Company Info & Logo ──────────────────────────────── */}
      <Card
        title={
          <Space>
            <BankOutlined style={{ color: '#16a34a' }} />
            <Text strong>Thông Tin Tài Khoản Công Ty & Logo</Text>
          </Space>
        }
        style={{ marginBottom: isMobile ? 14 : 32, borderRadius: isMobile ? 14 : 10, borderTop: '3px solid #16a34a' }}
      >
        <Form
          form={companyForm}
          layout="vertical"
          onFinish={handleSaveCompany}
        >
          <Row gutter={isMobile ? [12, 12] : 24}>
            <Col xs={24} md={12}>
              <Row gutter={isMobile ? 12 : 16}>
                <Col xs={24} md={24}>
                  <Form.Item
                    name="name"
                    label="Tên doanh nghiệp / Công ty"
                    rules={[{ required: true, message: 'Vui lòng nhập tên công ty' }]}
                  >
                    <Input placeholder="CÔNG TY CỔ PHẦN..." />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="tax_code" label="Mã số thuế (MST)">
                    <Input placeholder="0101234567" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="phone" label="Số điện thoại / Hotline">
                    <Input placeholder="0243.888.9999 / 0988.xxx.xxx" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={24}>
                  <Form.Item name="address" label="Địa chỉ trụ sở">
                    <Input placeholder="Số 1, Đại Cồ Việt, Hà Nội..." />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="director_name" label="Họ tên Người đại diện / Giám đốc">
                    <Input placeholder="Ví dụ: Nguyễn Văn A..." />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="director_title" label="Chức danh ký báo giá">
                    <Input placeholder="Ví dụ: Giám đốc / Tổng Giám đốc..." />
                  </Form.Item>
                </Col>
              </Row>
            </Col>
            <Col
              xs={24}
              md={12}
              style={isMobile
                ? { borderTop: '1px solid #f0f0f0', paddingTop: 14, marginTop: 2 }
                : { borderLeft: '1px solid #f0f0f0', paddingLeft: 24 }}
            >
              <Row gutter={isMobile ? [10, 10] : 16}>
                {renderMediaUploader('Logo Công Ty', companyInfo?.logo, 'Logo', logoFile, setLogoFile, 'Chọn Logo', 'Chưa có logo')}
                {renderMediaUploader('Con Dấu Công Ty', companyInfo?.stamp_image, 'Stamp', stampFile, setStampFile, 'Chọn Con Dấu', 'Chưa tải dấu')}
                {renderMediaUploader('Chữ Ký Giám Đốc', companyInfo?.director_signature, 'Signature', signatureFile, setSignatureFile, 'Chọn Chữ Ký', 'Chưa có chữ ký')}
              </Row>
              <div style={{ marginTop: isMobile ? 10 : 8, fontSize: 12, color: '#64748b', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <BulbOutlined style={{ color: '#f59e0b', flexShrink: 0 }} />
                <span>Gợi ý: Ảnh con dấu và chữ ký nên dùng nền trong suốt (định dạng PNG).</span>
              </div>
            </Col>
          </Row>

          <Divider style={{ margin: '16px 0' }} />

          {canEditSettings && (
            <Button
              type="primary"
              block={isMobile}
              size={isMobile ? 'large' : 'middle'}
              style={{
                background: '#16a34a',
                borderColor: '#16a34a',
                borderRadius: isMobile ? 10 : undefined,
                height: isMobile ? 'auto' : undefined,
                minHeight: isMobile ? 42 : undefined,
                padding: isMobile ? '8px 14px' : undefined,
                whiteSpace: 'normal',
                fontWeight: 600,
              }}
              icon={<SaveOutlined />}
              htmlType="submit"
              loading={loading}
            >
              Lưu Thông Tin, Logo, Con Dấu & Chữ Ký
            </Button>
          )}
        </Form>
      </Card>

      {/* ── Section 1: General Settings ─────────────────────────────────── */}
      <Card
        title={
          <Space>
            <TagOutlined style={{ color: '#1677ff' }} />
            <Text strong>Cấu Hình Nghiệp Vụ Công Ty</Text>
          </Space>
        }
        style={{ marginBottom: isMobile ? 16 : 32, borderRadius: isMobile ? 14 : 10 }}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSaveGeneral}
          onValuesChange={(changedValues) => {
            if (changedValues.code_include_date === false) {
              form.setFieldsValue({ continuous_sequence_numbering: true });
            }
            if (changedValues.continuous_sequence_numbering === false) {
              form.setFieldsValue({ independent_sequence_on_derived: false });
            }
          }}
        >
          <Row gutter={isMobile ? 12 : 16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="order_prefix"
                label="Tiền tố mã chứng từ công ty (Prefix chung)"
                rules={[{ required: true, message: 'Vui lòng nhập tiền tố' }]}
                help="Ví dụ: 'ABC' → Mã Đơn: ABC-DH-..., Báo Giá: ABC-BG-..., Xuất Kho: ABC-EXP-..., Phiếu Thu: ABC-PT-..."
              >
                <Input placeholder="VD: ABC hoặc CTY1" maxLength={10} style={{ textTransform: 'uppercase' }} />
              </Form.Item>

              <div style={isMobile
                ? { marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }
                : { marginBottom: 8, display: 'flex', alignItems: 'center' }}
              >
                {!isMobile && (
                  <Form.Item name="code_include_company_prefix" valuePropName="checked" noStyle>
                    <Switch size="small" />
                  </Form.Item>
                )}
                <Text style={{ marginLeft: isMobile ? 0 : 8, flex: isMobile ? 1 : 'none', fontSize: isMobile ? 13.5 : undefined }}>Bao gồm Tiền tố công ty</Text>
                {isMobile && (
                  <Form.Item name="code_include_company_prefix" valuePropName="checked" noStyle>
                    <Switch size="small" />
                  </Form.Item>
                )}
              </div>

              <div style={isMobile
                ? { marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }
                : { marginBottom: 8, display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}
              >
                {!isMobile && (
                  <Form.Item name="code_include_doc_type" valuePropName="checked" noStyle>
                    <Switch size="small" disabled />
                  </Form.Item>
                )}
                <div style={{ marginLeft: isMobile ? 0 : 8, flex: isMobile ? 1 : 'none' }}>
                  <Text style={{ fontSize: isMobile ? 13.5 : undefined }}>Bao gồm Ký hiệu loại phiếu (DH, BG, LSX...)</Text>
                  <Text type="secondary" style={{ marginLeft: isMobile ? 0 : 8, display: isMobile ? 'block' : 'inline', fontSize: 12 }}>
                    (Bắt buộc để tránh trùng lặp mã)
                  </Text>
                </div>
                {isMobile && (
                  <Form.Item name="code_include_doc_type" valuePropName="checked" noStyle>
                    <Switch size="small" disabled />
                  </Form.Item>
                )}
              </div>

              <div style={isMobile
                ? { marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }
                : { marginBottom: 16, display: 'flex', alignItems: 'center' }}
              >
                {!isMobile && (
                  <Form.Item name="code_include_date" valuePropName="checked" noStyle>
                    <Switch size="small" />
                  </Form.Item>
                )}
                <Text style={{ marginLeft: isMobile ? 0 : 8, flex: isMobile ? 1 : 'none', fontSize: isMobile ? 13.5 : undefined }}>Bao gồm Ngày tháng tạo phiếu</Text>
                {isMobile && (
                  <Form.Item name="code_include_date" valuePropName="checked" noStyle>
                    <Switch size="small" />
                  </Form.Item>
                )}
              </div>

              <Form.Item shouldUpdate style={{ marginBottom: 16 }}>
                {() => {
                  const vals = form.getFieldsValue();
                  const parts = [];
                  if (vals.code_include_company_prefix && vals.order_prefix) parts.push(vals.order_prefix.toUpperCase());
                  if (vals.code_include_doc_type) parts.push("DH");
                  if (vals.code_include_date) {
                    const d = new Date();
                    parts.push(`${String(d.getDate()).padStart(2,'0')}${String(d.getMonth()+1).padStart(2,'0')}${d.getFullYear()}`);
                  }
                  parts.push("001");
                  return <Alert message={`Mẫu sinh ra (Đơn hàng): ${parts.join("-")}`} type="info" showIcon />;
                }}
              </Form.Item>

              <Divider dashed style={{ margin: '12px 0' }} />
                <div style={{ marginBottom: 16 }}>
                  {settings?.current_quotation_sequence !== undefined && (
                    <div
                      style={isMobile
                        ? { marginTop: 4, marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }
                        : { marginTop: 4, marginBottom: 8, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
                    >
                      <Text type="secondary" style={{ flex: isMobile ? '1 1 180px' : 'none', marginRight: isMobile ? 0 : 12, fontSize: isMobile ? 13 : undefined }}>
                        [Báo giá] Đã cấp đến số: <Text strong style={{ color: '#16a34a' }}>{settings.current_quotation_sequence}</Text>{' '}
                        (Tiếp theo: <Text strong>{settings.current_quotation_sequence + 1}</Text>)
                      </Text>
                      <Button size="small" onClick={() => { setSyncType('BG'); setSyncModalVisible(true) }} style={{ borderRadius: 6 }}>
                        Đồng bộ lại
                      </Button>
                    </div>
                  )}
                  {settings?.current_order_sequence !== undefined && (
                    <div
                      style={isMobile
                        ? { marginTop: 4, marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }
                        : { marginTop: 4, marginBottom: 8, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
                    >
                      <Text type="secondary" style={{ flex: isMobile ? '1 1 180px' : 'none', marginRight: isMobile ? 0 : 12, fontSize: isMobile ? 13 : undefined }}>
                        [Đơn hàng] Đã cấp đến số: <Text strong style={{ color: '#16a34a' }}>{settings.current_order_sequence}</Text>{' '}
                        (Tiếp theo: <Text strong>{settings.current_order_sequence + 1}</Text>)
                      </Text>
                      <Button size="small" onClick={() => { setSyncType('DH'); setSyncModalVisible(true) }} style={{ borderRadius: 6 }}>
                        Đồng bộ lại
                      </Button>
                    </div>
                  )}
                  <Text strong style={{ display: 'block', marginTop: isMobile ? 12 : 16 }}>Thiết lập số thứ tự Đơn hàng tiếp theo</Text>
                  <div style={{ display: 'flex', flexWrap: 'wrap', marginTop: 8, gap: 8 }}>
                    <InputNumber
                      min={1}
                      placeholder="VD: 1000"
                      value={nextSequence}
                      onChange={setNextSequence}
                      style={{ width: isMobile ? 'auto' : 150, flex: isMobile ? 1 : 'none', minWidth: 120 }}
                    />
                    <Button type="default" onClick={handleUpdateSequence} loading={updatingSequence} style={{ borderRadius: 8 }}>
                      Cập nhật nhảy số
                    </Button>
                  </div>
                  <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>Chỉ áp dụng khi cần nhảy cóc. Số mới nhập phải lớn hơn số đã cấp hiện tại.</Text>
                </div>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="timezone" label="Múi giờ hệ thống">
                <Select>
                  <Option value="Asia/Ho_Chi_Minh">(GMT+07:00) Hà Nội, Bangkok, Jakarta</Option>
                  <Option value="Asia/Singapore">(GMT+08:00) Singapore, Kuala Lumpur</Option>
                  <Option value="UTC">(GMT+00:00) UTC Universal Time</Option>
                </Select>
              </Form.Item>

              <Form.Item shouldUpdate={(prev, curr) => prev.code_include_date !== curr.code_include_date}>
                {({ getFieldValue }) => {
                  const includeDate = getFieldValue('code_include_date');
                  
                  return (
                    <Form.Item
                      name="continuous_sequence_numbering"
                      valuePropName="checked"
                      label="Số thứ tự tăng liên tục (Không reset theo ngày)"
                      help={!includeDate ? "Cài đặt này bắt buộc BẬT do bạn đã TẮT thành phần Ngày tháng." : "Nếu tắt (mặc định), mỗi ngày hệ thống sẽ đếm lại từ 001. Nếu BẬT, số thứ tự sẽ tăng liên tục mãi mãi (001, 002...) bất kể ngày tháng."}
                    >
                      <Switch checkedChildren="Bật" unCheckedChildren="Tắt" disabled={!includeDate} />
                    </Form.Item>
                  );
                }}
              </Form.Item>

              <Form.Item shouldUpdate={(prev, curr) => prev.continuous_sequence_numbering !== curr.continuous_sequence_numbering}>
                {({ getFieldValue }) => {
                  const continuousSeq = getFieldValue('continuous_sequence_numbering');
                  return (
                    <Form.Item
                      name="independent_sequence_on_derived"
                      valuePropName="checked"
                      label="Đánh số thứ tự mới độc lập khi kế thừa phiếu"
                      help={!continuousSeq ? "Bắt buộc TẮT vì tính năng Tăng liên tục đang bị tắt (số thứ tự sẽ reset theo ngày, do đó Đơn hàng phải kế thừa số của Báo giá để đồng bộ)." : "Nếu BẬT: Đơn hàng tạo từ Báo giá sẽ tự lấy số tiếp theo của riêng nó, đảm bảo liền mạch không bị trống số. Nếu TẮT: Đơn hàng sẽ copy phần đuôi số thứ tự của Báo giá gốc (BG-005 -> DH-005) để dễ đối chiếu."}
                    >
                      <Switch checkedChildren="Bật" unCheckedChildren="Tắt" disabled={!continuousSeq} />
                    </Form.Item>
                  );
                }}
              </Form.Item>
            </Col>
          </Row>

          <Divider dashed style={{ margin: '16px 0' }} />
          <Title level={5} style={{ marginTop: 0, marginBottom: 16 }}>Quy tắc Báo giá / Đơn hàng</Title>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="require_order_customer" valuePropName="checked" label="Bắt buộc chọn Khách hàng" help="Ngăn chặn lưu báo giá/đơn hàng nếu chưa chọn khách.">
                <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="require_order_installation_date" valuePropName="checked" label="Bắt buộc chọn Ngày giao hàng" help="Áp dụng cho trường Ngày giao hàng dự kiến.">
                <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="require_order_factory" valuePropName="checked" label="Bắt buộc chọn Nhà máy" help="Áp dụng cho trường Nhà máy sản xuất (Dự kiến).">
                <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="require_order_delivery_address" valuePropName="checked" label="Bắt buộc nhập Địa chỉ giao hàng" help="Áp dụng cho trường Địa chỉ giao hàng.">
                <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
              </Form.Item>
            </Col>
          </Row>

          <div style={{ marginTop: 12, marginBottom: 16, padding: '14px 16px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }}>
            <Row gutter={[16, 12]} align="middle">
              <Col xs={24} md={8}>
                <Form.Item
                  name="allow_delegate_approval"
                  valuePropName="checked"
                  label={<Text strong>Cho phép duyệt hộ Đơn hàng & Báo giá</Text>}
                  style={{ marginBottom: 0 }}
                >
                  <Switch checkedChildren="Bật (Duyệt hộ)" unCheckedChildren="Tắt (Đúng người)" />
                </Form.Item>
              </Col>
              <Col xs={24} md={16}>
                <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
                  <div><strong>Khi Bật:</strong> Tất cả tài khoản có quyền duyệt Đơn hàng / Báo giá đều nhìn thấy yêu cầu ở mục <em>Phê duyệt → Cần tôi duyệt</em> và bấm duyệt hộ được cho nhau (kể cả khi sale đã chọn tên một người duyệt khác).</div>
                  <div style={{ marginTop: 4 }}><strong>Khi Tắt:</strong> Chỉ đúng người (hoặc vai trò) được sale chỉ định khi trình duyệt mới thấy ở <em>Cần tôi duyệt</em> và mới bấm được nút Duyệt / Từ chối (trừ đơn/báo giá để chế độ <em>Duyệt chung</em>).</div>
                </div>
              </Col>
            </Row>
          </div>

          <Form.Item
            name="default_quotation_terms"
            label={
              <Space wrap>
                <Text strong style={{ color: '#1e293b' }}>
                  <FileTextOutlined style={{ marginRight: 6, color: '#2563eb' }} />
                  Ghi Chú & Điều Khoản Báo Giá Mặc Định Của Công Ty
                </Text>
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0 }}
                  onClick={() => {
                    const activeTmpl = templates.find((t) => t.id === activeTemplateId) || templates.find((t) => t.is_default)
                    if (activeTmpl?.footer_content) {
                      form.setFieldsValue({ default_quotation_terms: activeTmpl.footer_content })
                      messageApi.info('Đã tải nội dung gợi ý từ mẫu hệ thống!')
                    } else {
                      messageApi.warning('Mẫu hiện tại không có văn bản gợi ý.')
                    }
                  }}
                >
                  <BulbOutlined /> Lấy gợi ý từ mẫu hệ thống
                </Button>
              </Space>
            }
            help="Đoạn văn bản này (thông tin tài khoản ngân hàng, thời hạn báo giá, bảo hành...) sẽ được tự động điền vào các tờ báo giá mới do nhân viên kinh doanh tạo ra."
          >
            <Input.TextArea
              rows={isMobile ? 6 : 8}
              placeholder="Nhập ghi chú, điều khoản thanh toán, bảo hành, số tài khoản ngân hàng của công ty bạn..."
            />
          </Form.Item>

          <Divider dashed />

          <div style={{ padding: isMobile ? '10px 12px' : '12px 16px', background: '#f6ffed', borderLeft: '4px solid #16a34a', borderRadius: 8, marginBottom: isMobile ? 14 : 24, marginTop: isMobile ? 8 : 16 }}>
            <Space>
              <SafetyCertificateOutlined style={{ fontSize: 18, color: '#16a34a' }} />
              <Text strong style={{ fontSize: isMobile ? 14.5 : 16, color: '#16a34a' }}>Cấu Hình Phiếu Bảo Hành Mặc Định</Text>
            </Space>
            <div style={{ marginTop: 4 }}>
              <Text type="secondary" style={{ fontSize: isMobile ? 12.5 : 13 }}>Nội dung ở đây sẽ tự động được sử dụng khi hệ thống sinh ra Phiếu bảo hành mới từ Đơn hàng/Giao hàng.</Text>
            </div>
          </div>

          <Row gutter={24}>
            <Col xs={24} md={24}>
              <Form.Item
                name="default_warranty_content"
                label={
                  <Space>
                    <FileTextOutlined style={{ color: '#16a34a' }} />
                    <Text strong>Nội dung bảo hành (Hiển thị bên cột trái)</Text>
                  </Space>
                }
              >
                <Input.TextArea
                  rows={6}
                  placeholder={`Ví dụ:\n- Thực hiện bảo hành công trình khi sử dụng sản phẩm...\n- Chính sách bảo hành: Bộ cửa Composite bảo hành 36 tháng...\n- Lưu ý: Thời gian xem xét...`}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={24}>
              <Form.Item
                name="default_warranty_rules"
                label={
                  <Space>
                    <ProfileOutlined style={{ color: '#16a34a' }} />
                    <Text strong>Quy định bảo hành (Hiển thị bên cột phải)</Text>
                  </Space>
                }
              >
                <Input.TextArea
                  rows={8}
                  placeholder={`Ví dụ:\n1. Trường hợp được bảo hành:\n- Sản phẩm còn trong thời hạn bảo hành.\n\n2. Các trường hợp không bảo hành:\n- Lỗi sản phẩm phát sinh do khách hàng...`}
                />
              </Form.Item>
            </Col>
          </Row>



          <Divider dashed />

          <div style={{ padding: isMobile ? '10px 12px' : '12px 16px', background: '#e6f4ff', borderLeft: '4px solid #1677ff', borderRadius: 8, marginBottom: isMobile ? 14 : 24, marginTop: isMobile ? 8 : 16 }}>
            <Space>
              <PartitionOutlined style={{ fontSize: 18, color: '#1677ff' }} />
              <Text strong style={{ fontSize: isMobile ? 14.5 : 16, color: '#1677ff' }}>Tùy Chỉnh Tên Trạng Thái Quy Trình (Pipeline CRM)</Text>
            </Space>
            <div style={{ marginTop: 4 }}>
              <Text type="secondary" style={{ fontSize: isMobile ? 12.5 : 13 }}>Admin có thể đổi tên hiển thị các trạng thái quy trình bán hàng cho phù hợp với đặc thù nghiệp vụ doanh nghiệp. Tên mới sẽ hiển thị cho toàn bộ nhân viên.</Text>
            </div>
          </div>

          <Row gutter={isMobile ? 12 : 16}>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name={['pipeline_status_labels', 'new']} label="Khách mới (new)">
                <Input placeholder="VD: Khách mới" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name={['pipeline_status_labels', 'potential']} label="Tiềm năng (potential)">
                <Input placeholder="VD: Tìm hiểu nhu cầu" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name={['pipeline_status_labels', 'active']} label="Đang hoạt động (active)">
                <Input placeholder="VD: Sắp chốt" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name={['pipeline_status_labels', 'lost']} label="Đã mất (lost)">
                <Input placeholder="VD: Không còn nhu cầu" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name={['pipeline_status_labels', 'has_order']} label={<Space size={4}><span>Đã có đơn hàng (has_order)</span><ThunderboltOutlined style={{ color: '#f59e0b' }} /></Space>}>
                <Input placeholder="VD: Đã có đơn hàng" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name={['pipeline_status_labels', 'repeat_order']} label={<Space size={4}><span>Mua thêm đơn hàng (repeat_order)</span><ThunderboltOutlined style={{ color: '#f59e0b' }} /></Space>}>
                <Input placeholder="VD: Mua thêm đơn hàng" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={isMobile ? 12 : 16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="list_page_size"
                label="Giới hạn bản ghi tải về (Danh mục & Cài đặt)"
                help="Số lượng dữ liệu kéo về đối với các module tĩnh (VD: Danh sách Sản phẩm, Tồn kho). Các module giao dịch (Đơn hàng, Kho vận, v.v) đã được tự động phân trang."
                rules={[{ required: true, message: 'Vui lòng nhập số lượng' }]}
              >
                <InputNumber min={20} max={100000} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="inactive_days_threshold"
                label="Số ngày tính là khách ngủ đông"
                help="Tính từ ngày mua hàng gần nhất (hoặc ngày tạo khách). Điền 0 để tắt tự động đánh dấu."
              >
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="follow_up_remind_before_hours"
                label="Thời gian nhắc trước lịch hẹn chăm sóc (giờ)"
                help="VD: Điền 24 để hệ thống báo trước 24 giờ. Điền 0 để tắt thông báo."
              >
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>

          {canEditSettings && (
            <Button
              type="primary"
              block={isMobile}
              size={isMobile ? 'large' : 'middle'}
              icon={<SaveOutlined />}
              htmlType="submit"
              loading={loading}
              style={{ borderRadius: isMobile ? 10 : undefined, height: isMobile ? 42 : undefined, fontWeight: 600 }}
            >
              Lưu cài đặt nghiệp vụ
            </Button>
          )}
        </Form>
      </Card>

      {/* ── Section 2: Quotation Templates Gallery ───────────────────────── */}
      <div style={{ marginBottom: isMobile ? 12 : 16 }}>
        <Title level={4} style={{ margin: 0 }}>
          <FileTextOutlined style={{ marginRight: 8, color: '#16a34a' }} />
          Kho Mẫu Báo Giá Hệ Thống
        </Title>
        <Text type="secondary" style={{ fontSize: isMobile ? 13 : undefined }}>
          Lựa chọn giao diện và cấu trúc điều khoản báo giá áp dụng cho toàn bộ nhân viên kinh doanh của doanh nghiệp
        </Text>
      </div>

      <Row gutter={isMobile ? [12, 12] : [24, 24]}>
        {templates.map((tmpl) => {
          const isCurrent = tmpl.id === activeTemplateId
          const isLand = tmpl.layout_config?.paper_orientation === 'landscape' || tmpl.code?.includes('landscape') || tmpl.name?.toLowerCase()?.includes('khổ ngang')
          const themeClr = tmpl.layout_config?.theme_color || '#1649c9'

          return (
            <Col xs={24} md={12} lg={8} key={tmpl.id}>
              <Card
                hoverable
                style={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  borderRadius: isMobile ? 14 : 16,
                  border: isCurrent ? '2px solid #16a34a' : '1px solid #e2e8f0',
                  background: '#fff',
                  boxShadow: isCurrent ? '0 10px 25px -5px rgba(22, 163, 74, 0.15)' : '0 4px 12px rgba(0,0,0,0.03)',
                  overflow: 'hidden',
                  transition: 'all 0.3s ease',
                }}
                styles={{ body: { padding: 0, flex: 1, display: 'flex', flexDirection: 'column' } }}
              >
                {/* ── Top Status Bar / Header Banner ── */}
                <div
                  style={{
                    padding: isMobile ? '10px 14px' : '12px 18px',
                    background: isCurrent ? 'linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%)' : '#f8fafc',
                    borderBottom: isCurrent ? '1px solid #86efac' : '1px solid #f1f5f9',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    {isCurrent ? (
                      <Tag color="green" icon={<CheckCircleOutlined />} style={{ fontWeight: 700, fontSize: 12, padding: '2px 8px', borderRadius: 12, margin: 0 }}>
                        ĐANG ÁP DỤNG
                      </Tag>
                    ) : tmpl.is_default ? (
                      <Tag color="blue" style={{ fontWeight: 600, fontSize: 11, padding: '1px 8px', borderRadius: 10, margin: 0 }}>
                        MẶC ĐỊNH SAAS
                      </Tag>
                    ) : (
                      <Tag color="default" style={{ fontSize: 11, padding: '1px 8px', borderRadius: 10, margin: 0 }}>
                        TÙY CHỌN
                      </Tag>
                    )}
                  </div>

                  <Space size={6}>
                    <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: '50%', background: themeClr, border: '2px solid #fff', boxShadow: '0 0 0 1px #cbd5e1' }} />
                    {isLand ? (
                      <Tag color="purple" icon={<ColumnWidthOutlined />} style={{ margin: 0, fontWeight: 600, borderRadius: 6 }}>Khổ Ngang</Tag>
                    ) : (
                      <Tag color="cyan" icon={<FileTextOutlined />} style={{ margin: 0, fontWeight: 600, borderRadius: 6 }}>Khổ Dọc</Tag>
                    )}
                  </Space>
                </div>

                {/* ── Card Content Body ── */}
                <div style={{ padding: isMobile ? '14px' : '20px 20px 16px', flex: 1, display: 'flex', flexDirection: 'column' }}>
                  <Title level={5} style={{ margin: '0 0 10px 0', color: isCurrent ? '#15803d' : '#0f172a', fontWeight: 700, fontSize: isMobile ? 16 : 17, lineHeight: 1.4 }}>
                    {tmpl.name}
                  </Title>

                  <div style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <Tag style={{ background: '#f1f5f9', border: '1px solid #e2e8f0', color: '#475569', fontWeight: 500, margin: 0, borderRadius: 6 }}>
                      Mã: {tmpl.code}
                    </Tag>
                    {tmpl.layout_style && (
                      <Tag style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontWeight: 500, margin: 0, borderRadius: 6 }}>
                        Layout: {tmpl.layout_style}
                      </Tag>
                    )}
                  </div>

                  <div
                    style={{
                      background: '#f8fafc',
                      padding: isMobile ? '10px 12px' : '12px 14px',
                      borderRadius: 10,
                      border: '1px solid #f1f5f9',
                      flex: 1,
                    }}
                  >
                    <Paragraph
                      type="secondary"
                      style={{ fontSize: 13, margin: 0, color: '#64748b', lineHeight: 1.55 }}
                    >
                      {tmpl.description || 'Mẫu báo giá chuẩn hệ thống phù hợp cho các doanh nghiệp vừa và nhỏ.'}
                    </Paragraph>
                  </div>
                </div>

                {/* ── Card Footer Action Buttons ── */}
                <div
                  style={{
                    padding: isMobile ? '12px 14px' : '14px 16px',
                    background: '#fafbfc',
                    borderTop: '1px solid #f1f5f9',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <Button
                      type="default"
                      icon={<EyeOutlined />}
                      style={{ borderRadius: 8, fontWeight: 500, flexShrink: 0 }}
                      onClick={() => handlePreview(tmpl)}
                    >
                      Xem mẫu
                    </Button>
                    <Button
                      type={isCurrent ? 'default' : 'primary'}
                      icon={<CheckCircleOutlined />}
                      disabled={isCurrent}
                      style={
                        isCurrent
                          ? { background: '#dcfce7', borderColor: '#86efac', color: '#15803d', borderRadius: 8, fontWeight: 600, flex: 1, whiteSpace: 'nowrap' }
                          : { background: 'linear-gradient(90deg, #1649c9 0%, #2563eb 100%)', border: 'none', borderRadius: 8, fontWeight: 600, flex: 1, boxShadow: '0 4px 10px rgba(37, 99, 235, 0.2)', whiteSpace: 'nowrap' }
                      }
                      onClick={() => handleApplyTemplate(tmpl.id)}
                    >
                      {isCurrent ? 'Đang áp dụng' : 'Áp dụng'}
                    </Button>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    {tmpl.is_system_template ? (
                      <Button size="small" type="primary" ghost icon={<CopyOutlined />} onClick={() => handleCloneTemplate(tmpl.id)}>
                        Tạo bản sao
                      </Button>
                    ) : (
                      <>
                        <Button 
                          size="small" 
                          type="primary" 
                          style={{ background: '#722ed1' }} 
                          icon={<FormatPainterOutlined />} 
                          onClick={() => navigate(`/admin/quotation-templates/${tmpl.id}/builder`)}
                        >
                          Thiết kế
                        </Button>
                        <Popconfirm title="Xóa mẫu này?" onConfirm={() => handleDeleteTemplate(tmpl.id)} okText="Xóa" cancelText="Hủy">
                          <Button size="small" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            </Col>
          )
        })}
      </Row>

      {/* ── Modal Preview Quotation Template ────────────────────────────── */}
      <Modal
        title={
          <Space>
            <EyeOutlined style={{ color: '#2563eb' }} />
            <Text strong>Xem Trước Mẫu Báo Giá: {selectedTemplate?.name}</Text>
          </Space>
        }
        open={previewModalVisible}
        onClose={() => setPreviewModalVisible(false)}
        onCancel={() => setPreviewModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setPreviewModalVisible(false)}>
            Đóng
          </Button>,
          selectedTemplate?.id !== activeTemplateId && (
            <Button
              key="apply"
              type="primary"
              style={{ background: '#16a34a', borderColor: '#16a34a' }}
              onClick={() => {
                setPreviewModalVisible(false)
                handleApplyTemplate(selectedTemplate?.id)
              }}
            >
              Áp Dụng Mẫu Này Ngay
            </Button>
          ),
        ]}
        width={
          isMobile
            ? '96vw'
            : ((selectedTemplate?.layout_config?.paper_orientation === 'landscape' ||
                selectedTemplate?.code?.includes('landscape') ||
                selectedTemplate?.name?.toLowerCase()?.includes('khổ ngang'))
                ? 1150
                : 920)
        }
        styles={{
          body: {
            padding: isMobile ? 0 : undefined,
            maxHeight: isMobile ? '74vh' : '80vh',
            overflow: 'auto',
            WebkitOverflowScrolling: 'touch',
          },
        }}
      >
        {selectedTemplate && (
          <div
            style={{
              background: '#f0f2f5',
              padding: isMobile ? 8 : 24,
              display: 'flex',
              justifyContent: isMobile ? 'flex-start' : 'center',
              overflowX: 'auto',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            <div 
              style={{
                width: selectedTemplate.layout_config?.paper_orientation === 'landscape' ? '297mm' : '210mm',
                minWidth: selectedTemplate.layout_config?.paper_orientation === 'landscape' ? '297mm' : '210mm',
                minHeight: selectedTemplate.layout_config?.paper_orientation === 'landscape' ? '210mm' : '297mm',
                background: 'white',
                padding: isMobile ? '12mm' : '20mm',
                boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                transform: isMobile
                  ? 'none'
                  : (selectedTemplate.layout_config?.paper_orientation === 'landscape' ? 'scale(0.85)' : 'scale(0.95)'),
                transformOrigin: isMobile ? 'top left' : 'top center',
              }}
            >
              <QuotationRenderer 
                layoutConfig={selectedTemplate.layout_config || {}}
                layoutStyle={selectedTemplate.layout_style}
                data={{
                  customer: { name: 'CÔNG TY KHÁCH HÀNG', phone: '0912345678', address: 'Tòa nhà văn phòng XYZ', tax_code: '0109999999' },
                  company: { 
                    name: companyInfo?.name || 'CÔNG TY CỦA BẠN', 
                    phone: companyInfo?.phone || '0912345678', 
                    address: companyInfo?.address || 'Hà Nội', 
                    tax_code: companyInfo?.tax_code || '0101234567',
                    logo: companyInfo?.logo,
                    stamp_image: companyInfo?.stamp_image || companyInfo?.stamp,
                    director_signature: companyInfo?.director_signature || companyInfo?.signature,
                    director_name: companyInfo?.director_name || 'Nguyễn Anh Tuấn',
                    director_title: companyInfo?.director_title || 'Giám đốc'
                  },
                  items: [
                    { id: 1, product: 'Sản phẩm Demo 1', unit: 'Bộ', quantity: 2, unit_price: 1500000, discount_percent: 0, line_total: 3000000, item_type: 'product', height: 2200, width: 900, thickness: 45, symbol: 'D1', note: 'Kính trắng 8mm cường lực', custom_data: { custom_1786962666909: 'Màu vân gỗ' } },
                    { id: 2, product: 'Sản phẩm Demo 2', unit: 'Bộ', quantity: 1, unit_price: 3500000, discount_percent: 10, line_total: 3150000, item_type: 'product', height: 2400, width: 1200, thickness: 50, symbol: 'D2', note: 'Phụ kiện đồng bộ', custom_data: { custom_1786962666909: 'Màu trắng sứ' } },
                    { id: 3, product: 'Dịch vụ thi công lắp đặt', unit: 'Gói', quantity: 1, unit_price: 500000, discount_percent: 0, line_total: 500000, item_type: 'service', symbol: 'SV1', specs: 'Bao gồm vật tư phụ', note: 'Thi công trong ngày' },
                  ],
                  totals: {
                    subtotal: 3850000,
                    discount: 0,
                    tax_percent: 10,
                    tax: 385000,
                    total: 4235000,
                  }
                }}
              />
            </div>
          </div>
        )}
      </Modal>

      <Modal
        title={
          <Space>
            <SettingOutlined />
            <span>Xác nhận đồng bộ lại bộ đếm</span>
          </Space>
        }
        open={syncModalVisible}
        onCancel={() => { setSyncModalVisible(false); setSyncConfirmText('') }}
        onOk={handleSyncSequence}
        confirmLoading={syncing}
        okText="Đồng bộ ngay"
        okButtonProps={{ danger: true, disabled: syncConfirmText !== 'RESET' }}
      >
        <Alert
          type="error"
          showIcon
          message="Cảnh báo an toàn"
          description={
            <>
              Hệ thống sẽ quét toàn bộ dữ liệu {syncType === 'DH' ? 'Đơn hàng' : 'Báo giá'} và kéo lùi bộ đếm về khớp với mã lớn nhất đang tồn tại. 
              Việc tái sử dụng mã có thể gây rủi ro nhầm lẫn nếu chứng từ cũ đã được in/gửi cho khách hàng. 
              <br/><br/>
              <b>Vui lòng gõ chữ RESET vào ô bên dưới để xác nhận:</b>
            </>
          }
          style={{ marginBottom: 16 }}
        />
        <Input 
          placeholder="Nhập chữ RESET" 
          value={syncConfirmText} 
          onChange={(e) => setSyncConfirmText(e.target.value)} 
          autoFocus
        />
      </Modal>
    </div>
  )
}
