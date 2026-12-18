import React, { useState, useEffect } from 'react'
import { Card, Typography, Button, Space, Drawer, Form, Select, Input, Radio, message, Spin, Row, Col, Empty, Alert } from 'antd'
import { PlusOutlined, SyncOutlined, ThunderboltOutlined, ShoppingOutlined } from '@ant-design/icons'
import api from '../../utils/api'
import StreamCard from './components/StreamCard'
import LiveShoppingBagDrawer from './components/LiveShoppingBagDrawer'

const { Title, Text } = Typography

export default function LiveSessionsList() {
  const [sessions, setSessions] = useState([])
  const [loading, setLoading] = useState(false)
  const [shoppingBagSessionId, setShoppingBagSessionId] = useState(null)
  
  // Create Form State
  const [createVisible, setCreateVisible] = useState(false)
  const [editSession, setEditSession] = useState(null)
  const [form] = Form.useForm()
  const [submitting, setSubmitting] = useState(false)
  
  // Dependencies for form
  const [deps, setDeps] = useState({
    devices: [],
    products: [],
    agents: [],
    accounts: []
  })

  // Watch form values for dynamic UI
  const platform = Form.useWatch('platform', form)
  const shopeeMode = Form.useWatch('shopee_connection_mode', form)
  const productSource = Form.useWatch('product_source', form) || 'internal'

  const [generatingScript, setGeneratingScript] = useState(false)
  const handleSuggestScript = async (industry = 'general') => {
    setGeneratingScript(true)
    try {
      const prodId = form.getFieldValue('product')
      const res = await api.post('/live_sessions/sessions/suggest-script/', {
        product_id: prodId,
        industry: industry
      })
      if (res.data?.script_text) {
        form.setFieldsValue({ session_prompt: res.data.script_text })
        message.success('Đã nạp kịch bản bán hàng xoay vòng mẫu!')
      }
    } catch (e) {
      message.error('Không thể lấy gợi ý kịch bản: ' + (e.response?.data?.detail || e.message))
    } finally {
      setGeneratingScript(false)
    }
  }

  const fetchSessions = async () => {
    setLoading(true)
    try {
      const res = await api.get('/live_sessions/sessions/')
      const data = Array.isArray(res.data) ? res.data : (res.data?.results || [])
      setSessions(data)
    } catch (err) {
      message.error('Lỗi khi tải danh sách phiên')
    } finally {
      setLoading(false)
    }
  }

  const fetchDependencies = async () => {
    try {
      const [devRes, prodRes, agtRes, accRes] = await Promise.all([
        api.get('/live_sessions/devices/').catch(() => ({ data: [] })),
        api.get('/inventory/products/').catch(() => ({ data: [] })),
        api.get('/ai_agents/agents/').catch(() => ({ data: [] })),
        api.get('/live_sessions/platform-accounts/').catch(() => ({ data: [] })),
      ])
      
      setDeps({
        devices: Array.isArray(devRes.data) ? devRes.data : (devRes.data?.results || []),
        products: Array.isArray(prodRes.data) ? prodRes.data : (prodRes.data?.results || []),
        agents: Array.isArray(agtRes.data) ? agtRes.data : (agtRes.data?.results || []),
        accounts: Array.isArray(accRes.data) ? accRes.data : (accRes.data?.results || []),
      })
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    fetchSessions()
    fetchDependencies()
  }, [])

  const handleAction = async (id, action) => {
    try {
      await api.post(`/live_sessions/sessions/${id}/${action}/`)
      message.success(`Đã gửi lệnh ${action} thành công`)
      fetchSessions()
    } catch (err) {
      const errorDetail = err.response?.data?.detail || err.response?.data?.error || `Lỗi khi thực hiện lệnh ${action}`
      message.error(errorDetail)
    }
  }

  const handleDelete = async (id) => {
    try {
      await api.delete(`/live_sessions/sessions/${id}/`)
      message.success('Đã xóa phiên livestream')
      fetchSessions()
    } catch (err) {
      if (err.response?.status === 409) {
        message.error(err.response.data?.detail || 'Không thể xóa phiên livestream ở trạng thái này')
      } else {
        message.error('Lỗi khi xóa phiên livestream')
      }
    }
  }

  const handleEdit = (session) => {
    setEditSession(session)
    let pSource = 'internal'
    if (session.session_products?.length > 0) {
      pSource = 'multiproduct'
    } else if (session.external_product_link) {
      pSource = 'external'
    }
    form.setFieldsValue({
      device: session.device,
      product_source: pSource,
      product: session.product,
      external_product_link: session.external_product_link,
      ai_agent: session.ai_agent,
      session_prompt: session.session_prompt,
      platform: session.platform,
      shopee_connection_mode: session.shopee_connection_mode,
      tiktok_connection_mode: session.tiktok_connection_mode,
    })
    
    // Parse stream_url into server_url and stream_key for manual RTMP modes
    if (session.stream_url) {
       const lastSlash = session.stream_url.lastIndexOf('/')
       if (lastSlash !== -1) {
          form.setFieldsValue({
            server_url: session.stream_url.substring(0, lastSlash),
            stream_key: session.stream_url.substring(lastSlash + 1)
          })
       } else {
          form.setFieldsValue({ stream_key: session.stream_url })
       }
    }
    
    setCreateVisible(true)
  }

  const handleCreate = async () => {
    try {
      const values = await form.validateFields()
      setSubmitting(true)
      
      // Transform payload slightly if needed
      const payload = { ...values }
      if (values.product_source === 'multiproduct') {
        payload.product = null
        payload.external_product_link = ''
      }
      if (values.server_url && values.stream_key) {
        payload.stream_url = `${values.server_url.replace(/\/$/, '')}/${values.stream_key}`
        delete payload.server_url // Not accepted by backend model
      }
      
      // Map TikTok specific connection mode
      if (payload.platform === 'tiktok') {
        payload.tiktok_connection_mode = values.tiktok_connection_mode || 'manual_rtmp'
      }
      
      if (editSession) {
        await api.patch(`/live_sessions/sessions/${editSession.id}/`, payload)
        message.success('Đã cập nhật phiên Livestream thành công')
      } else {
        await api.post('/live_sessions/sessions/', payload)
        message.success('Đã tạo phiên Livestream thành công')
      }
      
      setCreateVisible(false)
      setEditSession(null)
      form.resetFields()
      fetchSessions()
    } catch (err) {
      if (err.errorFields) return // Validation error handled by antd
      message.error('Không thể tạo phiên Livestream')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div style={{ width: '100%', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <Title level={3} style={{ margin: 0 }}>Quản lý Phiên Livestream</Title>
          <Text type="secondary">Thiết lập kịch bản, sản phẩm và điều khiển luồng phát</Text>
        </div>
        <Space wrap>
          <Button icon={<SyncOutlined />} onClick={fetchSessions}>Làm mới</Button>
          <Button type="primary" style={{ backgroundColor: '#1649c9' }} icon={<PlusOutlined />} onClick={() => {
            setEditSession(null)
            setEditSession(null)
            form.resetFields()
            form.setFieldsValue({ product_source: 'internal' })
            setCreateVisible(true)
          }}>Tạo phiên mới</Button>
        </Space>
      </div>

      <Spin spinning={loading}>
        {sessions.length === 0 && !loading ? (
          <Card style={{ borderRadius: 12 }}>
            <Empty description="Chưa có phiên livestream nào" />
          </Card>
        ) : (
          <Row gutter={[20, 20]}>
            {sessions.map(session => (
              <Col xs={24} sm={24} md={12} lg={12} xl={8} xxl={6} key={session.id}>
                <StreamCard 
                  session={session} 
                  onStart={(id) => handleAction(id, 'start')}
                  onStop={(id) => handleAction(id, 'stop')}
                  onDelete={handleDelete}
                  onEdit={handleEdit}
                  onOpenBag={(s) => setShoppingBagSessionId(s.id)}
                />
              </Col>
            ))}
          </Row>
        )}
      </Spin>

      <Drawer
        title={editSession ? "Chỉnh Sửa Phiên Livestream" : "Tạo Phiên Livestream Mới"}
        styles={{ wrapper: { width: 600 } }}
        onClose={() => {
          setCreateVisible(false)
          setEditSession(null)
          form.resetFields()
        }}
        open={createVisible}
        extra={
          <Space>
            <Button onClick={() => {
              setCreateVisible(false)
              setEditSession(null)
              form.resetFields()
            }}>Hủy</Button>
            <Button type="primary" style={{ backgroundColor: '#1649c9' }} onClick={handleCreate} loading={submitting}>
              {editSession ? "Lưu Thay Đổi" : "Tạo Phiên"}
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical">
          <Card size="small" title="Cấu hình Nội dung" style={{ marginBottom: 24, borderRadius: 8 }}>
            <Form.Item name="device" label="Máy chủ phát sóng (Live Studio Device)" rules={[{ required: true }]}>
              <Select placeholder="Chọn máy chủ Windows" showSearch optionFilterProp="label" allowClear>
                {deps.devices.map(d => (
                  <Select.Option key={d.id} value={d.id} label={`${d.name} ${d.is_online ? '(Đang bật)' : '(Đang tắt)'}`}>
                    <Space>
                      <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: d.is_online ? '#52c41a' : '#f5222d' }} />
                      {d.name} {d.is_online ? '(Đang bật)' : '(Đang tắt)'}
                    </Space>
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="product_source" label="Nguồn sản phẩm (Giỏ hàng Live)" initialValue="multiproduct">
              <Radio.Group optionType="button" buttonStyle="solid">
                <Radio.Button value="multiproduct">Túi hàng đa sản phẩm (Shopee/TikTok)</Radio.Button>
                <Radio.Button value="internal">Kho nội bộ (1 SP cố định)</Radio.Button>
                <Radio.Button value="external">Giỏ hàng Affiliate</Radio.Button>
              </Radio.Group>
            </Form.Item>

            {productSource === 'multiproduct' && (
              <Alert
                message="Túi hàng đa sản phẩm (Khuyên dùng cho Shopee/TikTok Live)"
                description="Bạn có thể tạo phiên ngay. Sau khi tạo, hãy mở 'Túi hàng Live' để thêm hàng loạt sản phẩm với mã hiển thị (#01, #02...), giá live sale, voucher và USP để AI tự động xoay vòng và ghim khi khách hỏi."
                type="info"
                showIcon
                icon={<ShoppingOutlined style={{ color: '#ee4d2d' }} />}
                style={{ marginBottom: 16 }}
              />
            )}

            {productSource === 'internal' && (
              <Form.Item name="product" label="Sản phẩm trung tâm" rules={[{ required: true, message: 'Vui lòng chọn sản phẩm' }]}>
                <Select 
                  showSearch
                  placeholder="Nhập mã hoặc tên sản phẩm để tìm kiếm..."
                  optionFilterProp="label"
                  filterOption={(input, option) =>
                    (option?.label ?? '').toLowerCase().includes(input.toLowerCase().trim())
                  }
                  allowClear
                >
                  {deps.products.map(p => {
                    const labelText = p.code ? `[${p.code}] ${p.name}` : p.name
                    return (
                      <Select.Option key={p.id} value={p.id} label={labelText}>
                        <Space>
                          {p.code ? <span style={{ fontWeight: 600, color: '#1649c9' }}>[{p.code}]</span> : null}
                          <span>{p.name}</span>
                          {p.price ? <span style={{ color: '#8c8c8c', fontSize: 12 }}>({Number(p.price).toLocaleString()}đ)</span> : null}
                        </Space>
                      </Select.Option>
                    )
                  })}
                </Select>
              </Form.Item>
            )}

            {productSource === 'external' && (
              <Form.Item name="external_product_link" label="Link Giỏ hàng / Link Sản phẩm (Shopee/Tiktok)" rules={[{ required: true, message: 'Vui lòng nhập link sản phẩm' }]}>
                <Input placeholder="https://shopee.vn/..." />
              </Form.Item>
            )}
            <Form.Item name="ai_agent" label="AI Agent (Bộ não cố định)" rules={[{ required: true }]}>
              <Select placeholder="Chọn AI Agent" showSearch optionFilterProp="label" allowClear>
                {deps.agents.map(a => <Select.Option key={a.id} value={a.id} label={a.name}>{a.name}</Select.Option>)}
              </Select>
            </Form.Item>

            <div style={{ marginTop: 12, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span style={{ fontWeight: 600, color: '#262626', fontSize: 13 }}>
                Kịch bản Bán hàng Xoay vòng (0đ Token khi Live im lặng):
              </span>
              <Space size={6}>
                <Select
                  size="small"
                  placeholder="Chọn ngành hàng"
                  defaultValue="general"
                  style={{ width: 145 }}
                  onChange={(val) => handleSuggestScript(val)}
                  options={[
                    { value: 'smart_lock', label: 'Khóa & Nội thất' },
                    { value: 'fashion', label: 'Thời trang' },
                    { value: 'cosmetics', label: 'Mỹ phẩm' },
                    { value: 'home_appliances', label: 'Gia dụng / Thiết bị' },
                    { value: 'general', label: 'Bán lẻ đa ngành' },
                  ]}
                />
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<ThunderboltOutlined />}
                  loading={generatingScript}
                  onClick={() => handleSuggestScript('general')}
                >
                  Nạp kịch bản
                </Button>
              </Space>
            </div>

            <Form.Item 
              name="session_prompt" 
              help="💡 Mỗi dòng là 1 câu kịch bản. Khi phòng live không có ai hỏi, MC sẽ đọc tuần tự xoay vòng từng câu (0đ token). Khi có khách hỏi, AI sẽ ngắt câu để trả lời khách."
            >
              <Input.TextArea 
                rows={5} 
                placeholder="Mỗi dòng là 1 câu nói. Ví dụ:&#10;Dòng 1: Dạ em xin chào mừng toàn thể cả nhà mình đang theo dõi phiên live hôm nay nha...&#10;Dòng 2: Mẫu này trang bị công nghệ hiện đại, chất lượng vượt trội và bảo hành đầy đủ...&#10;Dòng 3: Số lượng suất flash sale trong live hôm nay chỉ còn đúng 5 suất thôi cả nhà ơi...&#10;Dòng 4: Bác nào ưng ý bấm ngay vào giỏ hàng góc trái màn hình để săn deal kẻo hết mã nha..." 
              />
            </Form.Item>
          </Card>
          
          <Card size="small" title="Cấu hình Nền tảng (Platform)" style={{ borderRadius: 8 }}>
            <Form.Item name="platform" label="Nền tảng đích" rules={[{ required: true }]}>
              <Select placeholder="Chọn nền tảng">
                <Select.Option value="shopee">Shopee Live</Select.Option>
                <Select.Option value="tiktok">TikTok Live</Select.Option>
                <Select.Option value="custom">Nền tảng khác (Custom RTMP)</Select.Option>
              </Select>
            </Form.Item>

            {platform === 'shopee' && (
              <>
                <Form.Item name="shopee_connection_mode" label="Chế độ kết nối Shopee" rules={[{ required: true }]} initialValue="api">
                  <Radio.Group style={{ width: '100%' }}>
                    <Radio.Button value="api" style={{ width: '50%', textAlign: 'center' }}>API (Tự động)</Radio.Button>
                    <Radio.Button value="manual_rtmp" style={{ width: '50%', textAlign: 'center' }}>RTMP (Thủ công)</Radio.Button>
                  </Radio.Group>
                </Form.Item>

                {shopeeMode === 'api' && (
                  <Form.Item name="platform_account" label="Tài khoản Shopee" rules={[{ required: true }]}>
                    {deps.accounts.filter(a => a.platform === 'shopee').length > 0 ? (
                      <Select placeholder="Chọn tài khoản đã kết nối">
                        {deps.accounts.filter(a => a.platform === 'shopee').map(a => (
                          <Select.Option key={a.id} value={a.id}>{a.display_name} ({a.status})</Select.Option>
                        ))}
                      </Select>
                    ) : (
                      <div style={{ padding: 12, backgroundColor: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 4 }}>
                        <Text type="warning">Chưa có tài khoản Shopee nào được kết nối. Vui lòng kết nối trong phần Cài Đặt hoặc chuyển sang chế độ <b>RTMP (Thủ công)</b> để kiểm thử Local.</Text>
                      </div>
                    )}
                  </Form.Item>
                )}

                {shopeeMode === 'manual_rtmp' && (
                  <div style={{ background: '#fafafa', padding: 16, borderRadius: 8, border: '1px solid #f0f0f0' }}>
                    <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
                      Vui lòng nhập Server URL và Stream Key được cung cấp từ Shopee Live PC (có thể bỏ trống nếu chỉ muốn tạo phiên để kiểm thử):
                    </Text>
                    <Form.Item name="server_url" label="Server URL">
                      <Input placeholder="rtmp://..." />
                    </Form.Item>
                    <Form.Item name="stream_key" label="Stream Key">
                      <Input.Password placeholder="Nhập mã bảo mật (Stream Key)" />
                    </Form.Item>
                  </div>
                )}
              </>
            )}
            
            {platform === 'tiktok' && (
              <>
                <Form.Item name="tiktok_connection_mode" label="Chế độ phát sóng TikTok" rules={[{ required: true }]} initialValue="manual_rtmp">
                  <Radio.Group style={{ width: '100%' }}>
                    <Radio.Button value="manual_rtmp" style={{ width: '100%', textAlign: 'center' }}>TikTok LIVE Studio / External Source</Radio.Button>
                  </Radio.Group>
                </Form.Item>
                <div style={{ background: '#fafafa', padding: 16, borderRadius: 8, border: '1px solid #f0f0f0' }}>
                  <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
                    API TikTok hiện chưa hỗ trợ lấy luồng tự động. Vui lòng mở TikTok LIVE Studio hoặc giao diện Web, chọn <b>Phát qua phần mềm (External Source)</b> và nhập thông số (có thể bỏ trống nếu chỉ muốn tạo phiên để kiểm thử):
                  </Text>
                  <Form.Item name="server_url" label="Server URL">
                    <Input placeholder="rtmp://..." />
                  </Form.Item>
                  <Form.Item name="stream_key" label="Stream Key">
                    <Input.Password placeholder="Nhập mã bảo mật (Stream Key)" />
                  </Form.Item>
                </div>
              </>
            )}

            {platform === 'custom' && (
              <div style={{ background: '#fafafa', padding: 16, borderRadius: 8, border: '1px solid #f0f0f0' }}>
                <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
                  Vui lòng nhập RTMP Server URL và Stream Key (có thể bỏ trống nếu chỉ muốn tạo phiên để kiểm thử):
                </Text>
                <Form.Item name="server_url" label="RTMP Server URL">
                  <Input placeholder="rtmp://..." />
                </Form.Item>
                <Form.Item name="stream_key" label="Stream Key">
                  <Input.Password placeholder="Stream Key" />
                </Form.Item>
              </div>
            )}
          </Card>
        </Form>
      </Drawer>

      {/* Drawer Quản lý Túi hàng Live đa sản phẩm */}
      <LiveShoppingBagDrawer
        visible={!!shoppingBagSessionId}
        sessionId={shoppingBagSessionId}
        onClose={() => setShoppingBagSessionId(null)}
        onProductPinnedChange={fetchSessions}
      />
    </div>
  )
}
