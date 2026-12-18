import { useState, useRef, useEffect } from 'react';
import { Segmented, Slider, Switch, Tag } from 'antd';
import {
  EnvironmentOutlined,
  FileTextOutlined,
  MobileOutlined,
  PhoneOutlined,
  ShoppingOutlined,
  ToolOutlined,
  UserOutlined,
} from '@ant-design/icons';
import QuotationRenderer from './QuotationRenderer';
import { BLOCK_TYPES, DEFAULT_BLOCK_PROPS } from '../pages/admin/builder/constants';
import { getSafeMediaUrl } from '../utils/mediaUtils';
import { useResponsive } from '../hooks/useResponsive';

const DEFAULT_LAYOUT_BLOCKS = [
  { id: 'header_1', type: BLOCK_TYPES.HEADER_LOGO, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.HEADER_LOGO], companyName: 'CÔNG TY CỦA BẠN' } },
  { id: 'title_1', type: BLOCK_TYPES.TITLE, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.TITLE] } },
  { id: 'customer_1', type: BLOCK_TYPES.CUSTOMER_INFO, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.CUSTOMER_INFO], columns: 2 } },
  { id: 'table_1', type: BLOCK_TYPES.PRODUCT_TABLE, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.PRODUCT_TABLE] } },
  { id: 'service_1', type: BLOCK_TYPES.SERVICE_TABLE, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.SERVICE_TABLE] } },
  { id: 'summary_1', type: BLOCK_TYPES.TOTALS, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.TOTALS] } },
  { id: 'payment_1', type: BLOCK_TYPES.PAYMENT_PROGRESS, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.PAYMENT_PROGRESS] } },
  { id: 'terms_1', type: BLOCK_TYPES.TERMS, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.TERMS] } },
  { id: 'signature_1', type: BLOCK_TYPES.SIGNATURES, props: { ...DEFAULT_BLOCK_PROPS[BLOCK_TYPES.SIGNATURES], columns: 2 } },
];

const computeMobileItemTotal = (item) => {
  if (
    item.quantity === null || item.quantity === '' || item.quantity === undefined ||
    item.unit_price === null || item.unit_price === '' || item.unit_price === undefined
  ) {
    return null;
  }
  const qty = Number(item.quantity);
  const price = Number(item.unit_price);
  const discount = Number(item.discount_percent || 0);
  const unit = (item.unit || item.custom_data?.unit || '').toLowerCase();
  const isAreaUnit = unit === 'm²' || unit === 'm2' || unit === 'mét vuông';
  const area = Number(item.area || 0);
  if (isAreaUnit && area > 0) {
    return Math.round(area * qty * price * (1 - discount / 100));
  }
  return Math.round(qty * price * (1 - discount / 100));
};

export default function QuotationPrintView({ quotation, type = 'quotation', documentType = 'quotation', effectiveTemplate, hidePricing = false, hideCustomerInfo = false, renderCustomerSignature, products = [] }) {
  const { isMobile } = useResponsive();
  const [mobileViewMode, setMobileViewMode] = useState('cards'); // 'cards' | 'a4'
  const [scale, setScale] = useState(1);
  const [showPageBreaks, setShowPageBreaks] = useState(false);
  const [showSignatures, setShowSignatures] = useState(true);
  const [zoomedHeight, setZoomedHeight] = useState(0);
  const contentRef = useRef(null);

  const rawConfig = effectiveTemplate?.layout_config || {};
  const isLegacyArray = Array.isArray(rawConfig);
  
  const layoutConfig = {
    paper_orientation: rawConfig.paper_orientation || (effectiveTemplate?.code === 'production_landscape_a4' ? 'landscape' : 'portrait'),
    blocks: isLegacyArray ? rawConfig : (rawConfig.blocks?.length > 0 ? rawConfig.blocks : DEFAULT_LAYOUT_BLOCKS),
    theme_color: rawConfig.theme_color || '#1649c9',
    table_style: rawConfig.table_style || 'classic_border'
  };

  const currentLayoutStyle = effectiveTemplate?.layout_style || quotation?.layout_style;
  const isLand = layoutConfig.paper_orientation === 'landscape' || currentLayoutStyle === 'A4_Landscape';
  
  /* @page margin được kiểm soát trực tiếp trong từng component (QuotationPrintView) */
  const A4_PRINTABLE_HEIGHT = isLand ? 650 : 970;

  useEffect(() => {
    if (!contentRef.current) return;
    let timeout;
    const resizeObserver = new ResizeObserver(() => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (contentRef.current) {
          setZoomedHeight(contentRef.current.getBoundingClientRect().height);
        }
      }, 200);
    });
    resizeObserver.observe(contentRef.current);
    if (contentRef.current) {
      setZoomedHeight(contentRef.current.getBoundingClientRect().height);
    }
    return () => {
      clearTimeout(timeout);
      resizeObserver.disconnect();
    };
  }, [scale]);

  const estimatedPages = Math.max(1, Math.ceil(zoomedHeight / A4_PRINTABLE_HEIGHT));

  if (!quotation) return null;

  // Map backend quotation data to QuotationRenderer format
  const companyInfo = quotation.company_info || effectiveTemplate?.company_info || null;
  const customerInfo = quotation.customer_info || {};
  
  const deliveryTime = quotation.delivery_time !== undefined && quotation.delivery_time !== null ? quotation.delivery_time : (quotation.custom_data?.delivery_time || '');
  const installationDate = quotation.installation_date || quotation.custom_data?.installation_date || null;
  const warrantyMonths = quotation.warranty_months !== undefined && quotation.warranty_months !== null && quotation.warranty_months !== '' ? quotation.warranty_months : (quotation.custom_data?.warranty_months ?? null);
  const validityDays = quotation.validity_days !== undefined && quotation.validity_days !== null && quotation.validity_days !== '' ? quotation.validity_days : (quotation.custom_data?.validity_days ?? null);

  const quotationData = {
    ...quotation,
    delivery_time: deliveryTime,
    installation_date: installationDate,
    warranty_months: warrantyMonths,
    validity_days: validityDays,
    // Items (sản phẩm)
    items: (quotation.items || []).sort((a, b) => a.id - b.id).map(item => {
      const prodObj = products.find(p => p.id === item.product);
      const catalogImage = prodObj ? (prodObj.image_url || prodObj.image || '') : '';
      return {
        ...item,
        symbol: item.symbol !== undefined && item.symbol !== '' ? item.symbol : (item.custom_data?.symbol || ''),
        product_name: item.product_name || (prodObj ? prodObj.name : ''),
        // Giữ nguyên ảnh snapshot - nếu snapshot bị lỗi (URL hết hạn), fallback sang ảnh catalog hiện tại
        product_image: getSafeMediaUrl(item.product_image || catalogImage),
        fallback_product_image: getSafeMediaUrl(catalogImage),
        spec: item.spec || (prodObj ? prodObj.description : ''),
        unit: item.unit || item.custom_data?.unit || (prodObj ? prodObj.unit : (item.item_type === 'service' ? 'lần' : 'cái'))
      };
    }),
    // Totals
    totals: {
      subtotal: Number(quotation.subtotal || quotation.sub_total || 0),
      discount: Number(quotation.discount_total || quotation.discount_amount || 0),
      tax: Number(quotation.vat_amount || quotation.tax_amount || 0),
      tax_percent: Number(quotation.vat_rate || quotation.tax_percent || 0),
      shipping_fee: Number(quotation.shipping_fee || 0),
      installation_fee: Number(quotation.installation_fee || 0),
      total: Number(quotation.total_amount || 0),
    },
    // Customer — merge từ nhiều nguồn
    customer: {
      name: customerInfo.name || quotation.customer_name || '',
      phone: customerInfo.phone || quotation.customer_phone || '',
      email: customerInfo.email || quotation.customer_email || '',
      address: customerInfo.address || quotation.customer_address || '',
      city: customerInfo.city || quotation.customer_city || '',
      company_name: customerInfo.company_name || quotation.customer_name || '',
      tax_code: customerInfo.tax_code || '',
      representative_name: customerInfo.representative_name || customerInfo.name || quotation.customer_name || '',
    },
    // Company — từ company_info của API
    company: companyInfo,
  };

  // Lề chuẩn quốc tế: trên/dưới 15mm, trái/phải 20mm
  const PAGE_MARGIN = isLand ? '10mm 15mm' : '15mm 20mm';
  const themeColor = layoutConfig.theme_color || '#1649c9';
  const productItems = quotationData.items.filter((it) => it.item_type !== 'service');
  const serviceItemsList = quotationData.items.filter((it) => it.item_type === 'service');
  const isMobileCardView = isMobile && mobileViewMode === 'cards';

  return (
    <div style={{ width: '100%', maxWidth: '100%', minWidth: 0 }}>
      <style>{`
        .qr-mobile-hidden {
          display: none;
        }
        @media print {
          @page {
            size: ${isLand ? 'A4 landscape' : 'A4 portrait'};
            margin: ${PAGE_MARGIN};
          }
          .qr-mobile-hidden {
            display: block !important;
          }
          .qr-table-scroll {
            overflow: visible !important;
          }
          .qr-table-scroll > table {
            min-width: 0 !important;
            width: 100% !important;
          }
          /* Khi in: giữ nguyên zoom của người dùng để thu nhỏ vào 1 trang, nhưng bù lại width để fill màn hình */
          .printable-quotation-content {
            padding: 0 !important;
          }
          /* Force 2-cột giữ nguyên khi in */
          .ant-col-md-12 { flex: 0 0 50% !important; max-width: 50% !important; }
          .ant-col-md-8  { flex: 0 0 33.33% !important; max-width: 33.33% !important; }
          .ant-col-md-6  { flex: 0 0 25% !important; max-width: 25% !important; }
          .ant-col-md-24 { flex: 0 0 100% !important; max-width: 100% !important; }
        }
      `}</style>
      {/* Mobile View Mode Switcher + Zoom Controls (No Print) */}
      <div
        className="no-print"
        style={{
          marginBottom: isMobile ? 12 : 16,
          display: 'flex',
          alignItems: 'center',
          justifyContent: isMobile ? 'space-between' : 'flex-end',
          flexWrap: 'wrap',
          gap: isMobile ? 10 : 12,
          background: '#f8fafc',
          padding: isMobile ? '10px 12px' : '8px 16px',
          borderRadius: 10,
          border: '1px solid #e2e8f0',
        }}
      >
        {isMobile && (
          <Segmented
            block
            size="small"
            value={mobileViewMode}
            onChange={setMobileViewMode}
            style={{ width: '100%' }}
            options={[
              { label: <span><MobileOutlined /> Thẻ gọn Mobile</span>, value: 'cards' },
              { label: <span><FileTextOutlined /> Bản in A4</span>, value: 'a4' },
            ]}
          />
        )}
        {(!isMobile || mobileViewMode === 'a4') && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, color: '#334155', fontSize: isMobile ? 12 : 14 }}>Thu phóng:</span>
              <Slider
                min={0.5} max={1.5} step={0.05} value={scale} onChange={setScale}
                style={{ width: isMobile ? 110 : 150, margin: 0 }}
                tooltip={{ formatter: (val) => `${Math.round(val * 100)}%` }}
              />
              <span style={{ minWidth: 42, textAlign: 'right', fontWeight: 600, color: '#1649c9', fontSize: isMobile ? 12 : 14 }}>
                {Math.round(scale * 100)}%
              </span>
            </div>
            <span style={{
              marginLeft: isMobile ? 0 : 16,
              paddingLeft: isMobile ? 0 : 16,
              borderLeft: isMobile ? 'none' : '1px solid #cbd5e1',
              fontWeight: 600,
              color: '#0f172a',
              fontSize: isMobile ? 12 : 14,
            }}>
              Dự kiến in: <span style={{ color: '#16a34a' }}>{estimatedPages} trang A4</span>
            </span>
            <div style={{
              marginLeft: isMobile ? 0 : 16,
              paddingLeft: isMobile ? 0 : 16,
              borderLeft: isMobile ? 'none' : '1px solid #cbd5e1',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: isMobile ? 12 : 14,
            }}>
              <span style={{ fontWeight: 600, color: '#334155' }}>Chữ ký/dấu:</span>
              <Switch size="small" checked={showSignatures} onChange={setShowSignatures} />
            </div>
            <div style={{
              marginLeft: isMobile ? 0 : 16,
              paddingLeft: isMobile ? 0 : 16,
              borderLeft: isMobile ? 'none' : '1px solid #cbd5e1',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: isMobile ? 12 : 14,
            }}>
              <span style={{ fontWeight: 600, color: '#334155' }}>Cắt trang:</span>
              <Switch size="small" checked={showPageBreaks} onChange={setShowPageBreaks} />
            </div>
          </>
        )}
      </div>

      {/* Giao diện Thẻ gọn Mobile (vừa khít màn hình, không tràn cột) */}
      {isMobileCardView && (
        <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!hideCustomerInfo && (quotationData.customer.name || quotationData.customer.phone || quotationData.customer.address) && (
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: themeColor, textTransform: 'uppercase', marginBottom: 6 }}>
                <UserOutlined style={{ marginRight: 6 }} />
                Thông tin khách hàng
              </div>
              {quotationData.customer.name && (
                <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a', marginBottom: 4 }}>
                  {quotationData.customer.name}
                </div>
              )}
              {quotationData.customer.phone && (
                <div style={{ fontSize: 12.5, color: '#475569', marginBottom: 2 }}>
                  <PhoneOutlined style={{ marginRight: 6, color: '#64748b' }} />
                  {quotationData.customer.phone}
                </div>
              )}
              {quotationData.customer.address && (
                <div style={{ fontSize: 12.5, color: '#475569' }}>
                  <EnvironmentOutlined style={{ marginRight: 6, color: '#64748b' }} />
                  {quotationData.customer.address}
                </div>
              )}
            </div>
          )}

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
                <ShoppingOutlined style={{ marginRight: 6, color: themeColor }} />
                Hạng mục / Sản phẩm ({productItems.length})
              </span>
              {isLand && <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>Khổ Ngang A4</Tag>}
            </div>

            {productItems.length === 0 ? (
              <div style={{ padding: 16, textAlign: 'center', background: '#f8fafc', borderRadius: 10, color: '#64748b', fontSize: 13 }}>
                Chưa có sản phẩm nào.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {productItems.map((item, idx) => {
                  const lineTotal = computeMobileItemTotal(item);
                  const dims = [item.height, item.width, item.thickness].filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
                  return (
                    <div
                      key={item.id || idx}
                      style={{
                        background: '#fff',
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: 12,
                        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                        {item.product_image && (
                          <img
                            src={item.product_image}
                            alt=""
                            style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover', border: '1px solid #e2e8f0', flexShrink: 0 }}
                          />
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                            <span style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a', wordBreak: 'break-word' }}>
                              #{idx + 1}. {item.product_name || 'Sản phẩm'}
                            </span>
                            {item.symbol && (
                              <Tag color="blue" style={{ margin: 0, fontSize: 11, flexShrink: 0 }}>{item.symbol}</Tag>
                            )}
                          </div>
                          {dims.length > 0 && (
                            <div style={{ fontSize: 12, color: '#334155', marginTop: 4 }}>
                              Kích thước: <strong>{dims.join(' × ')}</strong> mm
                              {Number(item.area) > 0 ? ` (${Number(item.area).toFixed(2)} m²)` : ''}
                            </div>
                          )}
                          {item.spec && (
                            <div style={{ fontSize: 12, color: '#475569', marginTop: 3, whiteSpace: 'pre-line', wordBreak: 'break-word' }}>
                              {item.spec}
                            </div>
                          )}
                          {item.note && (
                            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 3, fontStyle: 'italic' }}>
                              Ghi chú: {item.note}
                            </div>
                          )}
                        </div>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginTop: 8,
                          paddingTop: 8,
                          borderTop: '1px dashed #e2e8f0',
                          fontSize: 12.5,
                        }}
                      >
                        <span style={{ color: '#475569' }}>
                          SL: <strong>{item.quantity ?? 0}</strong> {item.unit || 'cái'}
                          {!hidePricing && item.unit_price !== null && item.unit_price !== undefined
                            ? ` × ${Number(item.unit_price).toLocaleString('vi-VN')} đ`
                            : ''}
                          {!hidePricing && Number(item.discount_percent) > 0
                            ? ` (-${Number(item.discount_percent)}%)`
                            : ''}
                        </span>
                        {!hidePricing && lineTotal !== null && (
                          <strong style={{ color: themeColor, fontSize: 13.5 }}>
                            {lineTotal.toLocaleString('vi-VN')} đ
                          </strong>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {serviceItemsList.length > 0 && (
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>
                <ToolOutlined style={{ marginRight: 6, color: '#0284c7' }} />
                Dịch vụ & Chi phí phát sinh ({serviceItemsList.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {serviceItemsList.map((item, idx) => {
                  const lineTotal = computeMobileItemTotal(item);
                  return (
                    <div
                      key={item.id || idx}
                      style={{
                        background: '#fff',
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: 12,
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 13.5, color: '#0f172a' }}>
                        {item.product_name || 'Dịch vụ'}
                      </div>
                      {item.spec && (
                        <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>{item.spec}</div>
                      )}
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginTop: 6,
                          paddingTop: 6,
                          borderTop: '1px dashed #e2e8f0',
                          fontSize: 12.5,
                        }}
                      >
                        <span style={{ color: '#475569' }}>
                          SL: <strong>{item.quantity ?? 0}</strong> {item.unit || 'lần'}
                          {!hidePricing && item.unit_price ? ` × ${Number(item.unit_price).toLocaleString('vi-VN')} đ` : ''}
                        </span>
                        {!hidePricing && lineTotal !== null && (
                          <strong style={{ color: themeColor }}>{lineTotal.toLocaleString('vi-VN')} đ</strong>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!hidePricing && (
            <div style={{ background: '#f8fafc', border: `1px solid ${themeColor}40`, borderRadius: 12, padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#64748b', marginBottom: 4 }}>
                <span>Cộng tiền hàng:</span>
                <span>{quotationData.totals.subtotal.toLocaleString('vi-VN')} đ</span>
              </div>
              {quotationData.totals.discount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#64748b', marginBottom: 4 }}>
                  <span>Chiết khấu:</span>
                  <span>-{quotationData.totals.discount.toLocaleString('vi-VN')} đ</span>
                </div>
              )}
              {quotationData.totals.tax > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#64748b', marginBottom: 4 }}>
                  <span>VAT ({quotationData.totals.tax_percent}%):</span>
                  <span>{quotationData.totals.tax.toLocaleString('vi-VN')} đ</span>
                </div>
              )}
              {quotationData.totals.shipping_fee > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#64748b', marginBottom: 4 }}>
                  <span>Phí vận chuyển:</span>
                  <span>{quotationData.totals.shipping_fee.toLocaleString('vi-VN')} đ</span>
                </div>
              )}
              {quotationData.totals.installation_fee > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#64748b', marginBottom: 4 }}>
                  <span>Phí thi công / lắp đặt:</span>
                  <span>{quotationData.totals.installation_fee.toLocaleString('vi-VN')} đ</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, paddingTop: 8, borderTop: '1px solid #cbd5e1' }}>
                <span style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>TỔNG THANH TOÁN:</span>
                <span style={{ fontWeight: 800, fontSize: 16, color: themeColor }}>
                  {quotationData.totals.total.toLocaleString('vi-VN')} đ
                </span>
              </div>
            </div>
          )}

          {renderCustomerSignature && (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
              {renderCustomerSignature()}
            </div>
          )}
        </div>
      )}

      {/* Khung Bản in A4 (luôn tồn tại trong DOM để chức năng In/PDF hoạt động ổn định trên mọi thiết bị) */}
      <div
        className={isMobileCardView ? 'qr-mobile-hidden' : ''}
        style={{
          width: '100%',
          maxWidth: '100%',
          overflowX: 'auto',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <div
          ref={contentRef}
          className="printable-quotation-content"
          style={{ zoom: scale, width: `${100 / scale}%`, position: 'relative', background: '#fff' }}
        >
        {/* Draw simulated page breaks */}
        {showPageBreaks && zoomedHeight > 0 && Array.from({ length: estimatedPages - 1 }).map((_, i) => (
          <div 
            key={i}
            className="no-print"
            style={{ position: 'absolute', top: ((i + 1) * A4_PRINTABLE_HEIGHT) / scale, left: -20, right: -20, borderTop: '2px dashed #ef4444', zIndex: 999, opacity: 0.7, pointerEvents: 'none' }}
          >
            <div style={{ position: 'absolute', right: 0, top: -11, background: '#fee2e2', color: '#ef4444', fontSize: 11, padding: '2px 8px', borderRadius: 12, border: '1px solid #ef4444', fontWeight: 600 }}>
              Cắt trang {i + 1}
            </div>
          </div>
        ))}

        <QuotationRenderer 
          layoutConfig={layoutConfig} 
          layoutStyle={effectiveTemplate?.layout_style || quotation.layout_style} 
          data={quotationData} 
          renderCustomerSignature={renderCustomerSignature}
          documentType={documentType !== 'quotation' ? documentType : type}
          hidePricing={hidePricing}
          hideCustomerInfo={hideCustomerInfo}
          hideSignatures={!showSignatures}
        />
        </div>
      </div>
    </div>
  );
}
