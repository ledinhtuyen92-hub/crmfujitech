"""
Shared Excel (.xlsx) exporter for Quotations, Orders, and Accounting Summary Reports.
Reproduces the exact template_snapshot / layout_config structure (columns, rowSpan,
merged dimension cells, logos, product images, signatures, page orientation, and totals)
while emitting real Excel formulas for accounting workflows.
"""

import base64
import html
import io
import math
import os
import re
import urllib.parse
import urllib.request
from copy import deepcopy
from datetime import datetime

import openpyxl
from django.conf import settings
from django.utils import timezone
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.utils.units import pixels_to_EMU
from PIL import Image as PILImage


DEFAULT_LAYOUT_BLOCKS = [
    {
        "id": "header_1",
        "type": "header_logo",
        "props": {
            "companyName": "{{company_name}}",
            "phone": "{{company_phone}}",
            "address": "{{company_address}}",
            "taxCode": "{{company_tax_code}}",
            "logoUrl": "{{company_logo}}",
        },
    },
    {
        "id": "title_1",
        "type": "title",
        "props": {
            "title": "BẢNG BÁO GIÁ CHI TIẾT",
            "subtitle": "Kính gửi Quý khách hàng, chúng tôi xin trân trọng gửi bảng báo giá các hạng mục chi tiết dưới đây:",
            "metaText": "Số: {{quotation_code}} | Ngày: {{current_date}}",
        },
    },
    {
        "id": "customer_1",
        "type": "customer_info",
        "props": {
            "columns": 2,
            "sellerTitle": "BÊN BÁN (BÊN B)",
            "companyName": "{{company_name}}",
            "representative": "{{director_name}}",
            "position": "{{director_title}}",
            "taxCode": "{{company_tax_code}}",
            "phone": "{{company_phone}}",
            "address": "{{company_address}}",
            "buyerTitle": "BÊN MUA (BÊN A)",
            "buyerCompany": "{{customer_company}}",
            "buyerName": "{{customer_name}}",
            "buyerTaxCode": "{{customer_tax_code}}",
            "buyerPhone": "{{customer_phone}}",
            "buyerAddress": "{{customer_address}}",
        },
    },
    {
        "id": "table_1",
        "type": "product_table",
        "props": {
            "columns": ["stt", "name", "unit", "qty", "price", "total"],
            "showHeader": True,
            "tableTitle": "",
            "showBorder": True,
            "useComplexDimensions": True,
            "enableProductImage": True,
            "enableProductName": True,
            "enableProductDescription": True,
        },
    },
    {
        "id": "service_1",
        "type": "service_table",
        "props": {
            "columns": ["stt", "name", "symbol", "specs", "qty", "unit", "price", "total"],
            "showHeader": True,
            "tableTitle": "DỊCH VỤ & CHI PHÍ PHÁT SINH:",
            "showBorder": True,
            "enableProductImage": True,
            "enableProductName": True,
        },
    },
    {
        "id": "summary_1",
        "type": "totals",
        "props": {
            "showSubtotal": True,
            "showVAT": True,
            "showDiscount": True,
            "showShippingFee": True,
            "showInstallationFee": True,
            "showWords": True,
            "showBorder": True,
            "backgroundColor": "#f8fafc",
        },
    },
    {
        "id": "payment_1",
        "type": "payment_progress",
        "props": {
            "title": "Tiến độ thanh toán:",
            "showPaidAndDebt": True,
            "showDeliveryTime": True,
            "showInstallationDate": True,
            "showWarranty": True,
            "showValidity": True,
        },
    },
    {
        "id": "terms_1",
        "type": "terms",
        "props": {
            "content": "1. Báo giá có hiệu lực trong vòng 15 ngày.\n2. Thanh toán: Tạm ứng 50% ngay sau khi xác nhận."
        },
    },
    {
        "id": "signature_1",
        "type": "signatures",
        "props": {
            "columns": 2,
            "titles": ["ĐẠI DIỆN KHÁCH HÀNG", "ĐẠI DIỆN CÔNG TY"],
            "signatures": [
                "{{customer_signature}}\n\n\n\n\n<b>{{customer_name}}</b>",
                "{{company_signature}}\n{{company_stamp}}\n\n<b>{{director_name}}</b>",
            ],
        },
    },
]

_CHU_SO = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"]
_TIEN = ["", " nghìn", " triệu", " tỷ", " nghìn tỷ", " triệu tỷ"]

_COL_WIDTHS = {
    "stt": 6,
    "name": 28,
    "symbol": 12,
    "specs": 24,
    "note": 18,
    "unit": 9,
    "qty": 9,
    "price": 15,
    "total": 17,
}

_PLACEHOLDERS = {
    "[Tên công ty]",
    "[Địa chỉ công ty]",
    "[SĐT công ty]",
    "[Email công ty]",
    "[Mã số thuế]",
    "[Website công ty]",
    "[Tên giám đốc]",
}


def doc_so_tien(amount) -> str:
    """Chuyển số tiền sang chữ tiếng Việt giống docSo() ở Frontend."""
    try:
        so = int(round(float(amount or 0)))
    except (TypeError, ValueError):
        so = 0
    if so <= 0:
        return "Không đồng"
    s = str(so)
    length = len(s)
    parts = []
    for i, ch in enumerate(s):
        n = int(ch)
        p = length - i - 1
        t = p % 3
        if n == 0:
            if t == 0 and p > 0 and (int(s[i - 1]) != 0 or (i >= 2 and int(s[i - 2]) != 0)):
                parts.append(_TIEN[p // 3] + " ")
            elif t == 1 and int(s[i + 1]) != 0:
                parts.append("lẻ ")
            elif t == 2 and (int(s[i + 1]) != 0 or int(s[i + 2]) != 0):
                parts.append("không trăm ")
        else:
            if t == 1 and n == 1:
                parts.append("mười ")
            else:
                if n == 5 and t == 0 and i > 0 and int(s[i - 1]) != 0:
                    parts.append("lăm ")
                elif n == 1 and t == 0 and i > 0 and int(s[i - 1]) not in (0, 1):
                    parts.append("mốt ")
                else:
                    parts.append(_CHU_SO[n] + " ")
                if t == 2:
                    parts.append("trăm ")
                if t == 1 and n != 1:
                    parts.append("mươi ")
            if t == 0:
                parts.append(_TIEN[p // 3] + " ")
    res = re.sub(r"\s+", " ", "".join(parts)).strip() + " đồng."
    return res[:1].upper() + res[1:]


def _normalize_hex_color(color_str: str, default: str = "1649C9") -> str:
    if not color_str or not isinstance(color_str, str):
        return default
    cleaned = color_str.strip().lstrip("#")
    if len(cleaned) == 3 and all(c in "0123456789abcdefABCDEF" for c in cleaned):
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) == 6 and all(c in "0123456789abcdefABCDEF" for c in cleaned):
        return cleaned.upper()
    return default


def _tint_hex(hex_rgb: str, factor: float = 0.90) -> str:
    """Pha màu hex với trắng để tạo màu nền nhẹ (0.90 = 90% trắng)."""
    h = _normalize_hex_color(hex_rgb)
    r = int(int(h[0:2], 16) * (1 - factor) + 255 * factor)
    g = int(int(h[2:4], 16) * (1 - factor) + 255 * factor)
    b = int(int(h[4:6], 16) * (1 - factor) + 255 * factor)
    return f"{r:02X}{g:02X}{b:02X}"


def _format_date(val) -> str:
    if not val:
        return ""
    if isinstance(val, datetime):
        return val.strftime("%d/%m/%Y")
    if hasattr(val, "strftime"):
        return val.strftime("%d/%m/%Y")
    s = str(val).strip()
    if not s:
        return ""
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        y, mo, d = m.groups()
        return f"{d.zfill(2)}/{mo.zfill(2)}/{y}"
    return s


def _format_warranty(val) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s or s == "0":
        return ""
    low = s.lower()
    if any(k in low for k in ("tháng", "năm", "ngày")):
        return s
    return f"{s} tháng"


def _is_placeholder(val) -> bool:
    if not val:
        return True
    s = str(val).strip()
    return s in _PLACEHOLDERS or (s.startswith("{{") and s.endswith("}}"))


def _strip_html(text: str) -> str:
    if not text:
        return ""
    s = str(text)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.IGNORECASE)
    s = re.sub(r"</(p|div|li|tr|h[1-6])>", "\n", s, flags=re.IGNORECASE)
    s = re.sub(r"<li[^>]*>", "• ", s, flags=re.IGNORECASE)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def _estimate_line_count(text: str, col_chars: float) -> int:
    if not text:
        return 1
    usable = max(8.0, col_chars * 1.05)
    lines = 0
    for para in str(text).split("\n"):
        lines += max(1, math.ceil(len(para) / usable))
    return max(1, lines)


def _sanitize_sheet_name(raw_name: str, used_names: set) -> str:
    cleaned = re.sub(r"[\\/?*\[\]:]", "-", str(raw_name or "DonHang")).strip() or "DonHang"
    base = cleaned[:31]
    candidate = base
    idx = 2
    while candidate in used_names:
        suffix = f" ({idx})"
        candidate = base[: 31 - len(suffix)] + suffix
        idx += 1
    used_names.add(candidate)
    return candidate


def _resolve_effective_template(obj, doc_type: str = "order") -> dict:
    """Tìm layout_config hiệu lực theo đúng thứ tự snapshot -> mẫu liên kết -> công ty -> mặc định."""
    cd = getattr(obj, "custom_data", None) or {}
    if isinstance(cd, dict):
        snap = cd.get("template_snapshot")
        if isinstance(snap, dict) and snap.get("layout_config"):
            return snap

    # Nếu là Order: kiểm tra snapshot hoặc template từ quotation gốc
    quotation = getattr(obj, "quotation", None)
    if quotation:
        q_cd = getattr(quotation, "custom_data", None) or {}
        if isinstance(q_cd, dict):
            q_snap = q_cd.get("template_snapshot")
            if isinstance(q_snap, dict) and q_snap.get("layout_config"):
                return q_snap
        if getattr(quotation, "template", None) and getattr(quotation.template, "layout_config", None):
            return {
                "code": quotation.template.code,
                "layout_style": quotation.template.layout_style,
                "layout_config": quotation.template.layout_config,
            }

    tmpl = getattr(obj, "template", None)
    if tmpl and getattr(tmpl, "layout_config", None):
        return {
            "code": tmpl.code,
            "layout_style": tmpl.layout_style,
            "layout_config": tmpl.layout_config,
        }

    # Rule 5: Báo giá cũ không có snapshot mặc định dùng mẫu STANDARD (Dọc)
    if doc_type == "quotation":
        return {
            "code": "STANDARD",
            "layout_style": "modern_navy",
            "layout_config": {
                "paper_orientation": "portrait",
                "theme_color": "#1649c9",
                "table_style": "classic_border",
                "blocks": deepcopy(DEFAULT_LAYOUT_BLOCKS),
            },
        }

    # Fallback mẫu công ty / hệ thống chuẩn
    from sales.models import QuotationTemplate

    company = getattr(obj, "company", None)
    company_tmpl = None
    if company and getattr(company, "quotation_template", None) and company.quotation_template.is_active:
        company_tmpl = company.quotation_template
    if not company_tmpl and company:
        company_tmpl = QuotationTemplate.objects.filter(company=company, is_active=True).first()
    if not company_tmpl:
        company_tmpl = QuotationTemplate.objects.filter(is_default=True, is_active=True, is_system_template=True).first()
    if not company_tmpl:
        company_tmpl = QuotationTemplate.objects.filter(is_active=True, is_system_template=True).first()

    if company_tmpl and company_tmpl.layout_config:
        return {
            "code": company_tmpl.code,
            "layout_style": company_tmpl.layout_style,
            "layout_config": company_tmpl.layout_config,
        }

    return {
        "code": "default_standard",
        "layout_style": "modern_navy",
        "layout_config": {
            "paper_orientation": "portrait",
            "theme_color": "#1649c9",
            "table_style": "classic_border",
            "blocks": deepcopy(DEFAULT_LAYOUT_BLOCKS),
        },
    }


def _extract_layout_config(effective_template: dict) -> dict:
    raw = (effective_template or {}).get("layout_config") or {}
    is_legacy_list = isinstance(raw, list)
    blocks = raw if is_legacy_list else (raw.get("blocks") or deepcopy(DEFAULT_LAYOUT_BLOCKS))
    if is_legacy_list:
        raw = {}
    code = (effective_template or {}).get("code")
    orientation = raw.get("paper_orientation") or (
        "landscape" if code == "production_landscape_a4" else "portrait"
    )
    return {
        "paper_orientation": orientation,
        "blocks": blocks,
        "theme_color": raw.get("theme_color") or "#1649c9",
        "table_style": raw.get("table_style") or "classic_border",
    }


class _ImageCache:
    """Cache ảnh đã decode/resize trong cùng một Workbook để tránh tải lặp."""

    def __init__(self):
        self._raw_cache = {}
        self._buffers = []

    def _read_raw_bytes(self, source):
        if not source:
            return None

        # Django ImageField / FieldFile
        if hasattr(source, "path") or hasattr(source, "url"):
            cache_key = f"field:{getattr(source, 'name', '')}"
            if cache_key in self._raw_cache:
                return self._raw_cache[cache_key]
            data = None
            try:
                if hasattr(source, "path") and os.path.exists(source.path):
                    with open(source.path, "rb") as f:
                        data = f.read()
            except Exception:
                data = None
            if data is None:
                try:
                    source.open("rb")
                    data = source.read()
                    source.close()
                except Exception:
                    data = None
            if data is None:
                try:
                    data = self._read_raw_bytes(source.url)
                except Exception:
                    data = None
            self._raw_cache[cache_key] = data
            return data

        src_str = str(source).strip()
        if not src_str:
            return None
        if src_str in self._raw_cache:
            return self._raw_cache[src_str]

        data = None
        if src_str.startswith("data:image/"):
            try:
                _, b64_part = src_str.split(",", 1)
                data = base64.b64decode(b64_part)
            except Exception:
                data = None
        elif "/media/" in src_str:
            media_root = str(getattr(settings, "MEDIA_ROOT", "/app/media")).rstrip("/\\")
            rel = src_str.split("/media/", 1)[1].lstrip("/\\")
            rel = urllib.parse.unquote(rel.split("?", 1)[0])
            local_path = os.path.join(media_root, rel)
            if os.path.exists(local_path):
                try:
                    with open(local_path, "rb") as f:
                        data = f.read()
                except Exception:
                    data = None

        if data is None and (src_str.startswith("http://") or src_str.startswith("https://")):
            try:
                encoded = urllib.parse.quote(src_str, safe=":/?&=%")
                req = urllib.request.Request(
                    encoded,
                    headers={"User-Agent": "Mozilla/5.0", "ngrok-skip-browser-warning": "true"},
                )
                with urllib.request.urlopen(req, timeout=6) as resp:
                    if resp.getcode() == 200:
                        data = resp.read()
            except Exception:
                data = None

        self._raw_cache[src_str] = data
        return data

    def get_natural_size(self, source) -> tuple[int, int]:
        """Lấy kích thước pixel gốc (width, height) của ảnh mà không resize."""
        raw = self._read_raw_bytes(source)
        if not raw:
            return 0, 0
        try:
            with PILImage.open(io.BytesIO(raw)) as pil_img:
                return int(pil_img.size[0]), int(pil_img.size[1])
        except Exception:
            return 0, 0

    def make_xl_image(
        self,
        source,
        max_w: int,
        max_h: int,
        allow_upscale: bool = True,
        hd_max_dim: int = 1200,
    ):
        """
        Trả về (XLImage, disp_w_px, disp_h_px).
        Giữ độ phân giải gốc (tối đa hd_max_dim px) bên trong file Excel để phóng to/in luôn sắc nét,
        còn kích thước hiển thị (xl_img.width, xl_img.height) vừa khít khung ô (max_w, max_h).
        """
        raw = self._read_raw_bytes(source)
        if not raw:
            return None, 0, 0
        try:
            pil_img = PILImage.open(io.BytesIO(raw))
            if pil_img.mode not in ("RGB", "RGBA"):
                pil_img = pil_img.convert("RGBA" if "A" in pil_img.getbands() else "RGB")
            orig_w, orig_h = pil_img.size
            if orig_w <= 0 or orig_h <= 0:
                return None, 0, 0

            max_scale = 2.0 if allow_upscale else 1.0
            disp_ratio = min(max_w / orig_w, max_h / orig_h, max_scale)
            disp_w = max(1, int(round(orig_w * disp_ratio)))
            disp_h = max(1, int(round(orig_h * disp_ratio)))

            # Chỉ thu nhỏ dữ liệu ảnh gốc nếu vượt quá hd_max_dim (tránh làm mờ ảnh khi zoom)
            store_ratio = min(hd_max_dim / orig_w, hd_max_dim / orig_h, 1.0)
            if store_ratio < 1.0:
                store_w = max(1, int(round(orig_w * store_ratio)))
                store_h = max(1, int(round(orig_h * store_ratio)))
                pil_img = pil_img.resize((store_w, store_h), PILImage.Resampling.LANCZOS)

            out_buf = io.BytesIO()
            pil_img.save(out_buf, format="PNG")
            out_buf.seek(0)
            self._buffers.append(out_buf)

            xl_img = XLImage(out_buf)
            xl_img.width = disp_w
            xl_img.height = disp_h
            return xl_img, disp_w, disp_h
        except Exception:
            return None, 0, 0

    def _load_transparent_pil(self, source, max_w: int, max_h: int, opacity: float = 1.0):
        """Đọc ảnh và xóa nền trắng thuần túy thành trong suốt để ghép dấu + chữ ký không che nhau."""
        raw = self._read_raw_bytes(source)
        if not raw:
            return None
        try:
            pil_img = PILImage.open(io.BytesIO(raw)).convert("RGBA")
            orig_w, orig_h = pil_img.size
            if orig_w <= 0 or orig_h <= 0:
                return None
            ratio = min(max_w / orig_w, max_h / orig_h, 1.0)
            new_w = max(1, int(round(orig_w * ratio)))
            new_h = max(1, int(round(orig_h * ratio)))
            if ratio < 1.0:
                pil_img = pil_img.resize((new_w, new_h), PILImage.Resampling.LANCZOS)

            pixels = []
            for r, g, b, a in pil_img.getdata():
                if a == 0 or (r >= 242 and g >= 242 and b >= 242):
                    pixels.append((255, 255, 255, 0))
                else:
                    new_a = max(0, min(255, int(round(a * opacity))))
                    pixels.append((r, g, b, new_a))
            pil_img.putdata(pixels)
            return pil_img
        except Exception:
            return None

    def make_composite_signature_image(self, stamp_source=None, sig_source=None):
        """Ghép con dấu (nền dưới, opacity 0.85) và chữ ký (đè chính giữa lên trên) ở độ phân giải 2x sắc nét."""
        stamp_pil = self._load_transparent_pil(stamp_source, 236, 184, opacity=0.85) if stamp_source else None
        sig_pil = self._load_transparent_pil(sig_source, 280, 144, opacity=1.0) if sig_source else None

        if not stamp_pil and not sig_pil:
            return None, 0, 0
        if stamp_pil and sig_pil:
            cw = max(stamp_pil.width, sig_pil.width)
            ch = max(stamp_pil.height, sig_pil.height)
            canvas = PILImage.new("RGBA", (cw, ch), (255, 255, 255, 0))
            st_x = (cw - stamp_pil.width) // 2
            st_y = (ch - stamp_pil.height) // 2
            canvas.alpha_composite(stamp_pil, (st_x, st_y))
            sg_x = (cw - sig_pil.width) // 2
            sg_y = (ch - sig_pil.height) // 2
            canvas.alpha_composite(sig_pil, (sg_x, sg_y))
            final_pil = canvas
        else:
            final_pil = stamp_pil or sig_pil

        out_buf = io.BytesIO()
        final_pil.save(out_buf, format="PNG")
        out_buf.seek(0)
        self._buffers.append(out_buf)

        disp_w = max(1, final_pil.width // 2)
        disp_h = max(1, final_pil.height // 2)
        xl_img = XLImage(out_buf)
        xl_img.width = disp_w
        xl_img.height = disp_h
        return xl_img, disp_w, disp_h


def _build_context_dict(obj, doc_type: str) -> dict:
    """Chuẩn bị dictionary dữ liệu công ty, khách hàng, tổng tiền đồng nhất giữa Quotation và Order."""
    company = getattr(obj, "company", None)
    company_dict = {
        "name": getattr(company, "name", "") or "",
        "tax_code": getattr(company, "tax_code", "") or "",
        "phone": getattr(company, "phone", "") or "",
        "address": getattr(company, "address", "") or "",
        "email": getattr(company, "email", "") or "",
        "website": getattr(company, "website", "") or "",
        "director_name": getattr(company, "director_name", "") or "",
        "director_title": getattr(company, "director_title", "") or "Giám đốc",
        "logo": getattr(company, "logo", None),
        "stamp": getattr(company, "stamp_image", None),
        "signature": getattr(company, "director_signature", None),
    }

    customer = getattr(obj, "customer", None)
    snap_name = getattr(obj, "customer_name_snapshot", "") or ""
    if snap_name:
        cust_dict = {
            "name": snap_name,
            "company_name": getattr(obj, "customer_company_snapshot", "") or "",
            "tax_code": getattr(obj, "customer_tax_code_snapshot", "") or "",
            "phone": getattr(obj, "customer_phone_snapshot", "") or "",
            "address": getattr(obj, "customer_address_snapshot", "") or "",
            "city": getattr(obj, "customer_city_snapshot", "") or "",
            "email": getattr(customer, "email", "") if customer else "",
        }
    elif customer:
        cust_dict = {
            "name": getattr(customer, "name", "") or "",
            "company_name": getattr(customer, "company_name", "") or "",
            "tax_code": getattr(customer, "tax_code", "") or "",
            "phone": getattr(customer, "phone", "") or "",
            "address": getattr(customer, "address", "") or "",
            "city": getattr(customer, "city", "") or "",
            "email": getattr(customer, "email", "") or "",
        }
    else:
        cust_dict = {
            "name": "",
            "company_name": "",
            "tax_code": "",
            "phone": "",
            "address": "",
            "city": "",
            "email": "",
        }

    cd = getattr(obj, "custom_data", None) or {}
    code = (
        getattr(obj, "order_number", None)
        if doc_type == "order"
        else getattr(obj, "quotation_number", None)
    ) or f"DOC-{obj.id}"

    signature_img = getattr(obj, "signature_image", None)
    if doc_type == "order" and not signature_img and getattr(obj, "quotation", None):
        signature_img = getattr(obj.quotation, "signature_image", None)

    doc_status = getattr(obj, "status", "")
    if doc_type == "order" and getattr(obj, "quotation", None):
        q_status = getattr(obj.quotation, "status", "")
        if q_status == "accepted" and not signature_img:
            signature_img = getattr(obj.quotation, "signature_image", None)
    else:
        q_status = doc_status

    return {
        "code": code,
        "status": doc_status,
        "quotation_status": q_status,
        "signature_image": signature_img,
        "created_at": getattr(obj, "created_at", None),
        "installation_date": getattr(obj, "installation_date", None) or cd.get("installation_date"),
        "delivery_address": getattr(obj, "delivery_address", "") or "",
        "delivery_time": (
            getattr(obj, "delivery_time", "")
            if getattr(obj, "delivery_time", None) not in (None, "")
            else cd.get("delivery_time", "")
        ),
        "warranty_months": (
            getattr(obj, "warranty_months", None)
            if getattr(obj, "warranty_months", None) not in (None, "")
            else cd.get("warranty_months")
        ),
        "validity_days": (
            getattr(obj, "validity_days", None)
            if getattr(obj, "validity_days", None) not in (None, "")
            else cd.get("validity_days")
        ),
        "notes": getattr(obj, "notes", "") or "",
        "subtotal": float(getattr(obj, "subtotal", 0) or 0),
        "discount": float(getattr(obj, "discount_total", 0) or 0),
        "tax": float(getattr(obj, "vat_amount", 0) or 0),
        "tax_percent": float(getattr(obj, "vat_rate", 0) or 0),
        "shipping_fee": float(getattr(obj, "shipping_fee", 0) or 0),
        "installation_fee": float(getattr(obj, "installation_fee", 0) or 0),
        "total_amount": float(getattr(obj, "total_amount", 0) or 0),
        "paid_amount": float(getattr(obj, "paid_amount", 0) or 0) if hasattr(obj, "paid_amount") else 0.0,
        "payment_terms_schedule": getattr(obj, "payment_terms_schedule", None) or [],
        "company": company_dict,
        "customer": cust_dict,
    }


def _parse_variables(text: str, ctx: dict) -> str:
    if not text or not isinstance(text, str):
        return text or ""
    comp = ctx["company"]
    cust = ctx["customer"]
    full_addr = " - ".join([p for p in [cust.get("address"), cust.get("city")] if p])
    replacements = {
        "{{company_name}}": comp.get("name") or "[Tên công ty]",
        "{{company_address}}": comp.get("address") or "[Địa chỉ công ty]",
        "{{company_phone}}": comp.get("phone") or "[SĐT công ty]",
        "{{company_email}}": comp.get("email") or "[Email công ty]",
        "{{company_tax_code}}": comp.get("tax_code") or "[Mã số thuế]",
        "{{company_website}}": comp.get("website") or "[Website công ty]",
        "{{director_name}}": comp.get("director_name") or "[Tên giám đốc]",
        "{{director_title}}": comp.get("director_title") or "Giám đốc",
        "{{customer_name}}": cust.get("name") or "",
        "{{customer_company}}": cust.get("company_name") or cust.get("name") or "",
        "{{customer_tax_code}}": cust.get("tax_code") or "",
        "{{customer_address}}": ctx.get("delivery_address") or full_addr or "",
        "{{customer_phone}}": cust.get("phone") or "",
        "{{customer_email}}": cust.get("email") or "",
        "{{quotation_code}}": ctx.get("code") or "",
        "{{quotation_date}}": _format_date(ctx.get("created_at")),
        "{{current_date}}": timezone.localdate().strftime("%d/%m/%Y"),
        "{{quotation_notes}}": ctx.get("notes") or "",
        "{{delivery_time}}": str(ctx.get("delivery_time") or ""),
        "{{warranty_months}}": _format_warranty(ctx.get("warranty_months")),
        "{{validity_days}}": f"{ctx['validity_days']} ngày" if ctx.get("validity_days") else "",
        "{{delivery_date}}": _format_date(ctx.get("installation_date")),
        "{{total_amount}}": f"{int(round(ctx.get('total_amount', 0))):,} đ".replace(",", "."),
    }

    def _sub(match):
        key = match.group(0)
        return replacements.get(key, key)

    return re.sub(r"\{\{[a-zA-Z0-9_]+\}\}", _sub, text)


def _normalize_items(obj) -> list:
    items_qs = obj.items.select_related("product").all().order_by("id")
    normalized = []
    for it in items_qs:
        cd = it.custom_data if isinstance(it.custom_data, dict) else {}
        prod = it.product
        catalog_img = prod.image if (prod and getattr(prod, "image", None)) else None
        img_source = it.product_image or catalog_img
        unit = cd.get("unit") or (prod.unit if prod else ("lần" if it.item_type == "service" else "cái"))
        symbol = cd.get("symbol", "")
        normalized.append(
            {
                "id": it.id,
                "product": it.product_id,
                "item_type": it.item_type,
                "product_name": it.product_name or (prod.name if prod else ""),
                "product_image": img_source,
                "fallback_image": catalog_img,
                "spec": it.spec or (prod.description if prod else "") or "",
                "note": it.note or cd.get("note") or "",
                "symbol": symbol,
                "unit": unit,
                "width": it.width,
                "height": it.height,
                "thickness": it.thickness,
                "length": it.length,
                "area": it.area,
                "quantity": it.quantity,
                "unit_price": it.unit_price,
                "discount_percent": it.discount_percent,
                "line_total": it.line_total,
                "custom_data": cd,
            }
        )
    return normalized


def _items_match(it1: dict, it2: dict) -> bool:
    if not it1 or not it2:
        return False
    if it1.get("item_type") == "service" or it2.get("item_type") == "service":
        return False
    if it1.get("product") and it2.get("product") and it1["product"] == it2["product"]:
        return True
    if it1.get("product_name") and it2.get("product_name") and it1["product_name"] == it2["product_name"]:
        return True
    if (
        it1.get("product_image")
        and it2.get("product_image")
        and str(it1["product_image"]) == str(it2["product_image"])
        and (it1.get("product") or it1.get("product_name"))
    ):
        return True
    return False


def _compute_row_spans(items: list) -> list:
    spans = []
    stt_list = []
    stt = 0
    n = len(items)
    for i in range(n):
        if items[i].get("item_type") == "service":
            stt += 1
            spans.append(1)
            stt_list.append(stt)
            continue
        if i > 0 and _items_match(items[i - 1], items[i]):
            spans.append(0)
            stt_list.append(stt)
        else:
            stt += 1
            cnt = 1
            for j in range(i + 1, n):
                if _items_match(items[j], items[i]):
                    cnt += 1
                else:
                    break
            spans.append(cnt)
            stt_list.append(stt)
    return list(zip(spans, stt_list))


def _expand_table_columns(block_props: dict, hide_pricing: bool) -> tuple:
    """
    Trả về (parent_groups, leaf_columns, has_subheaders).
    Mỗi leaf_column là dict mô tả cột Excel thực tế.
    """
    raw_cols = block_props.get("columns") or []
    use_complex_dim = block_props.get("useComplexDimensions", True) is not False

    parent_groups = []
    leaf_cols = []
    has_subheaders = False

    for col in raw_cols:
        col_id = col.get("id") if isinstance(col, dict) else str(col)
        col_title = col.get("title") if isinstance(col, dict) else None
        if hide_pricing and col_id in ("price", "total"):
            continue

        if col_id == "dimensions" and use_complex_dim:
            raw_children = col.get("children") if isinstance(col, dict) else None
            if raw_children:
                dim_fields = [
                    {
                        "id": c.get("id"),
                        "title": c.get("title") or c.get("id"),
                        "allowImageUpload": c.get("allowImageUpload") is True,
                        "width": 11,
                        "kind": "dim_child",
                    }
                    for c in raw_children
                ]
            else:
                dim_fields = [
                    {"id": "height", "title": "Cao", "allowImageUpload": False, "width": 10, "kind": "dim_child"},
                    {"id": "width", "title": "Rộng", "allowImageUpload": False, "width": 10, "kind": "dim_child"},
                    {"id": "thickness", "title": "Dày", "allowImageUpload": False, "width": 10, "kind": "dim_child"},
                ]
            has_subheaders = True
            parent_groups.append(
                {
                    "id": "dimensions",
                    "title": col_title or "Kích thước (mm)",
                    "children": dim_fields,
                }
            )
            leaf_cols.extend(dim_fields)
        elif col_id.startswith("group_"):
            raw_children = col.get("children") if isinstance(col, dict) else []
            if raw_children:
                has_subheaders = True
                grp_children = [
                    {
                        "id": c.get("id"),
                        "title": c.get("title") or c.get("id"),
                        "allowImageUpload": c.get("allowImageUpload") is True,
                        "width": 14,
                        "kind": "group_child",
                    }
                    for c in raw_children
                ]
                parent_groups.append({"id": col_id, "title": col_title or "Nhóm", "children": grp_children})
                leaf_cols.extend(grp_children)
            else:
                leaf = {
                    "id": col_id,
                    "title": col_title or "Nhóm",
                    "allowImageUpload": False,
                    "width": 15,
                    "kind": "group_empty",
                }
                parent_groups.append({"id": col_id, "title": leaf["title"], "children": [leaf]})
                leaf_cols.append(leaf)
        else:
            default_titles = {
                "stt": "STT",
                "name": "Tên hàng hóa / Dịch vụ",
                "symbol": "Ký hiệu",
                "specs": "Quy cách kỹ thuật",
                "dimensions": "Kích thước (mm)",
                "note": "Ghi chú",
                "unit": "ĐVT",
                "qty": "SL",
                "price": "Đơn giá",
                "total": "Thành tiền",
            }
            leaf = {
                "id": col_id,
                "title": col_title or default_titles.get(col_id, "Cột tùy chỉnh"),
                "allowImageUpload": col.get("allowImageUpload") if isinstance(col, dict) else None,
                "width": _COL_WIDTHS.get(col_id, 15),
                "kind": "standard" if not col_id.startswith("custom_") else "custom",
            }
            parent_groups.append({"id": col_id, "title": leaf["title"], "children": [leaf]})
            leaf_cols.append(leaf)

    return parent_groups, leaf_cols, has_subheaders


def _determine_sheet_grid(blocks: list, hide_pricing: bool) -> list:
    """Tính độ rộng từng cột Excel dựa trên bảng nhiều cột nhất trong layout."""
    best_widths = None
    for b in blocks:
        if b.get("type") in ("product_table", "service_table"):
            _, leaves, _ = _expand_table_columns(b.get("props") or {}, hide_pricing)
            if best_widths is None or len(leaves) > len(best_widths):
                best_widths = [c["width"] for c in leaves]

    if not best_widths:
        best_widths = [6, 28, 12, 22, 10, 10, 10, 15, 17]

    # Đảm bảo tối thiểu 6 cột để bố cục header/customer 2 bên cân đối
    while len(best_widths) < 6:
        best_widths.append(14)

    return best_widths


def _make_border(color: str = "64748B", style: str = "thin") -> Border:
    side = Side(border_style=style, color=color)
    return Border(left=side, right=side, top=side, bottom=side)


def _num_format(val) -> str:
    """Trả về '#,##0' cho số nguyên (tránh dấu chấm thừa '1.') và '#,##0.##' khi có lẻ."""
    try:
        num = float(val)
        return "#,##0" if num.is_integer() else "#,##0.##"
    except (TypeError, ValueError):
        return "#,##0"


def _apply_range_style(ws, min_row, min_col, max_row, max_col, border=None, fill=None):
    for r in range(min_row, max_row + 1):
        for c in range(min_col, max_col + 1):
            cell = ws.cell(row=r, column=c)
            if border is not None:
                cell.border = border
            if fill is not None:
                cell.fill = fill


def _apply_box_border(
    ws,
    min_row: int,
    min_col: int,
    max_row: int,
    max_col: int,
    outer_color: str = "1E3A8A",
    inner_color: str = "64748B",
    outer_style: str = "medium",
    inner_style: str = "thin",
    fill=None,
):
    """Đóng khung viền ngoài (medium/thin) và kẻ lưới bên trong rõ nét cho vùng bảng hoặc thẻ."""
    outer_side = Side(border_style=outer_style, color=outer_color) if outer_style else None
    inner_side = Side(border_style=inner_style, color=inner_color) if inner_style else None
    for r in range(min_row, max_row + 1):
        for c in range(min_col, max_col + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = Border(
                left=outer_side if c == min_col else inner_side,
                right=outer_side if c == max_col else inner_side,
                top=outer_side if r == min_row else inner_side,
                bottom=outer_side if r == max_row else inner_side,
            )
            if fill is not None:
                cell.fill = fill


def _apply_bottom_rule(ws, row: int, min_col: int, max_col: int, color: str = "1E3A8A", style: str = "medium"):
    """Giữ nguyên viền trái/phải/trên của hàng và nâng cấp nét gạch dưới."""
    bottom_side = Side(border_style=style, color=color)
    for c in range(min_col, max_col + 1):
        cell = ws.cell(row=row, column=c)
        cur = cell.border
        cell.border = Border(
            left=cur.left if cur else None,
            right=cur.right if cur else None,
            top=cur.top if cur else None,
            bottom=bottom_side,
        )


def _apply_top_rule(ws, row: int, min_col: int, max_col: int, color: str = "1E3A8A", style: str = "medium"):
    """Giữ nguyên viền trái/phải/dưới của hàng và nâng cấp nét gạch trên."""
    top_side = Side(border_style=style, color=color)
    for c in range(min_col, max_col + 1):
        cell = ws.cell(row=row, column=c)
        cur = cell.border
        cell.border = Border(
            left=cur.left if cur else None,
            right=cur.right if cur else None,
            top=top_side,
            bottom=cur.bottom if cur else None,
        )


def _add_padded_image(ws, xl_img, col_idx: int, row_idx: int, pad_x: int = 6, pad_y: int = 4):
    """Neo ảnh vào ô có khoảng đệm px ở mép trên & trái để không chạm viền khung."""
    marker = AnchorMarker(
        col=max(0, col_idx - 1),
        colOff=pixels_to_EMU(pad_x),
        row=max(0, row_idx - 1),
        rowOff=pixels_to_EMU(pad_y),
    )
    size = XDRPositiveSize2D(
        pixels_to_EMU(max(1, int(xl_img.width))),
        pixels_to_EMU(max(1, int(xl_img.height))),
    )
    xl_img.anchor = OneCellAnchor(_from=marker, ext=size)
    ws.add_image(xl_img)


def _add_centered_image_in_span(
    ws,
    xl_img,
    col_widths: list,
    start_col: int,
    end_col: int,
    row_idx: int,
    row_height_pt: float = 0.0,
):
    """Căn giữa tuyệt đối ảnh theo chiều ngang trên vùng cột merge (start_col..end_col)."""
    col_px_list = [max(24.0, float(col_widths[c - 1]) * 6.8 + 4.0) for c in range(start_col, end_col + 1)]
    total_px = sum(col_px_list)
    target_left = max(4.0, (total_px - float(xl_img.width)) / 2.0)

    cum = 0.0
    anchor_col = start_col
    pad_x = 4
    for offset_idx, col_px in enumerate(col_px_list):
        if cum + col_px > target_left or offset_idx == len(col_px_list) - 1:
            anchor_col = start_col + offset_idx
            pad_x = max(0, int(round(target_left - cum)))
            break
        cum += col_px

    pad_y = max(2, int(round((row_height_pt * 1.333 - float(xl_img.height)) / 2.0))) if row_height_pt > 0 else 4
    _add_padded_image(ws, xl_img, anchor_col, row_idx, pad_x=pad_x, pad_y=pad_y)


def _add_centered_image_in_box(
    ws,
    xl_img,
    col_widths: list,
    start_col: int,
    end_col: int,
    start_row: int,
    end_row: int,
    bottom_reserve_pt: float = 0.0,
):
    """Căn giữa ảnh cả chiều ngang lẫn chiều dọc bên trong vùng ô gộp (start_col..end_col, start_row..end_row)."""
    col_px_list = [max(24.0, float(col_widths[c - 1]) * 6.8 + 4.0) for c in range(start_col, end_col + 1)]
    total_w_px = sum(col_px_list)
    target_left = max(4.0, (total_w_px - float(xl_img.width)) / 2.0)

    cum_x = 0.0
    anchor_col = start_col
    pad_x = 4
    for offset_idx, col_px in enumerate(col_px_list):
        if cum_x + col_px > target_left or offset_idx == len(col_px_list) - 1:
            anchor_col = start_col + offset_idx
            pad_x = max(0, int(round(target_left - cum_x)))
            break
        cum_x += col_px

    row_px_list = [
        max(16.0, float(ws.row_dimensions[r].height or 22.0) * 1.333)
        for r in range(start_row, end_row + 1)
    ]
    total_h_px = sum(row_px_list)
    usable_h_px = max(float(xl_img.height) + 4.0, total_h_px - bottom_reserve_pt * 1.333)
    target_top = max(3.0, (usable_h_px - float(xl_img.height)) / 2.0)

    cum_y = 0.0
    anchor_row = start_row
    pad_y = 3
    for offset_idx, r_px in enumerate(row_px_list):
        if cum_y + r_px > target_top or offset_idx == len(row_px_list) - 1:
            anchor_row = start_row + offset_idx
            pad_y = max(0, int(round(target_top - cum_y)))
            break
        cum_y += r_px

    _add_padded_image(ws, xl_img, anchor_col, anchor_row, pad_x=pad_x, pad_y=pad_y)


def _set_row_min_height(ws, row_idx: int, min_pt: float):
    cur = ws.row_dimensions[row_idx].height or 0
    if min_pt > cur:
        ws.row_dimensions[row_idx].height = round(min_pt, 1)


def _resolve_dim_value(item: dict, field_id: str):
    if field_id in ("height", "width", "thickness"):
        val = item.get(field_id)
    else:
        val = (item.get("custom_data") or {}).get(f"dim_{field_id}")
    if val is None or val == "":
        return ""
    try:
        num = float(val)
        if num == 0:
            return ""
        return int(num) if num.is_integer() else num
    except (TypeError, ValueError):
        return str(val)


def _build_line_total_formula(item: dict, row_idx: int, qty_col_letter: str, price_col_letter: str, col_letter_map: dict):
    qty = item.get("quantity")
    price = item.get("unit_price")
    if qty is None or qty == "" or price is None or price == "":
        return None
    try:
        disc = float(item.get("discount_percent") or 0)
    except (TypeError, ValueError):
        disc = 0.0
    disc_expr = f"*(1-{disc:g}/100)" if disc > 0 else ""

    unit_low = str(item.get("unit") or "").strip().lower()
    is_area_unit = unit_low in ("m²", "m2", "mét vuông")
    try:
        area_val = float(item.get("area") or 0)
    except (TypeError, ValueError):
        area_val = 0.0

    if is_area_unit and area_val > 0:
        h_letter = col_letter_map.get("height")
        w_letter = col_letter_map.get("width")
        try:
            h_num = float(item.get("height") or 0)
            w_num = float(item.get("width") or 0)
        except (TypeError, ValueError):
            h_num, w_num = 0.0, 0.0
        if h_letter and w_letter and h_num > 0 and w_num > 0 and abs((h_num * w_num / 1_000_000.0) - area_val) < 0.02:
            return f"=ROUND((({h_letter}{row_idx}*{w_letter}{row_idx})/1000000)*{qty_col_letter}{row_idx}*{price_col_letter}{row_idx}{disc_expr},0)"
        return f"=ROUND({area_val:g}*{qty_col_letter}{row_idx}*{price_col_letter}{row_idx}{disc_expr},0)"

    return f"=ROUND({qty_col_letter}{row_idx}*{price_col_letter}{row_idx}{disc_expr},0)"


def write_document_sheet(ws, obj, doc_type: str = "order", hide_pricing: bool = False, img_cache: _ImageCache = None):
    """Render một Báo giá hoặc Đơn hàng thành 1 Worksheet chuẩn theo layout_config của chính nó."""
    if img_cache is None:
        img_cache = _ImageCache()

    eff_tmpl = _resolve_effective_template(obj, doc_type=doc_type)
    layout = _extract_layout_config(eff_tmpl)
    blocks = layout["blocks"]
    theme_hex = _normalize_hex_color(layout.get("theme_color"), "1649C9")
    theme_tint = _tint_hex(theme_hex, 0.84)
    is_landscape = layout["paper_orientation"] == "landscape"
    is_no_border = layout["table_style"] == "modern_navy"
    font_name = "Times New Roman" if eff_tmpl.get("layout_style") == "classic_border" else "Arial"

    ctx = _build_context_dict(obj, doc_type)
    items = _normalize_items(obj)

    col_widths = _determine_sheet_grid(blocks, hide_pricing)
    n_cols = len(col_widths)
    for idx, w in enumerate(col_widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w

    ws.views.sheetView[0].showGridLines = False
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE if is_landscape else ws.ORIENTATION_PORTRAIT
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0

    thin_border = _make_border("000000", "thin")
    theme_border = _make_border("000000", "thin")
    header_fill = PatternFill(start_color=theme_tint, end_color=theme_tint, fill_type="solid")
    soft_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    badge_fill = PatternFill(start_color="EFF6FF", end_color="EFF6FF", fill_type="solid")

    has_service_block = any(b.get("type") == "service_table" for b in blocks)
    line_total_refs = []
    cur_row = 1

    def render_block(block, start_col=1, end_col=n_cols):
        nonlocal cur_row
        b_type = block.get("type")
        props = block.get("props") or {}
        b_clr = _normalize_hex_color(props.get("themeColor"), theme_hex)
        span_width_chars = sum(col_widths[start_col - 1 : end_col])

        if b_type == "header_logo":
            logo_split = min(end_col - 1, max(start_col + 1, start_col + (end_col - start_col) // 3))
            comp = ctx["company"]
            logo_url_prop = props.get("logoUrl")
            logo_src = comp["logo"] if (logo_url_prop in (None, "", "{{company_logo}}")) else logo_url_prop

            r_top = cur_row
            r_bot = cur_row + 2
            ws.merge_cells(start_row=r_top, start_column=start_col, end_row=r_bot, end_column=logo_split)
            _apply_range_style(ws, r_top, start_col, r_bot, end_col, fill=soft_fill)
            _apply_bottom_rule(ws, r_bot, start_col, end_col, color="CBD5E1", style="thin")

            xl_logo, _, img_h = img_cache.make_xl_image(logo_src, 155, 68)
            if xl_logo:
                _add_padded_image(ws, xl_logo, start_col, r_top, pad_x=10, pad_y=6)
                each_h = max(22.0, (img_h * 0.75 + 14) / 3.0)
                for r_i in range(r_top, r_bot + 1):
                    _set_row_min_height(ws, r_i, each_h)
            else:
                logo_cell = ws.cell(row=r_top, column=start_col, value=comp["name"][:12] if comp["name"] else "LOGO")
                logo_cell.font = Font(name=font_name, size=12, bold=True, color=b_clr)
                logo_cell.alignment = Alignment(horizontal="center", vertical="center")

            right_start = logo_split + 1
            cname = comp["name"] or _parse_variables(props.get("companyName") or "", ctx)
            ctax = comp["tax_code"] or _parse_variables(props.get("taxCode") or "", ctx)
            cphone = comp["phone"] or _parse_variables(props.get("phone") or "", ctx)
            caddr = comp["address"] or _parse_variables(props.get("address") or "", ctx)

            ws.merge_cells(start_row=r_top, start_column=right_start, end_row=r_top, end_column=end_col)
            c1 = ws.cell(row=r_top, column=right_start, value="" if _is_placeholder(cname) else cname)
            c1.font = Font(name=font_name, size=13, bold=True, color=b_clr)
            c1.alignment = Alignment(horizontal="right", vertical="center", wrap_text=True, indent=1)

            line2_parts = []
            if not _is_placeholder(ctax):
                line2_parts.append(f"MST: {ctax}")
            if not _is_placeholder(cphone):
                line2_parts.append(f"Hotline: {cphone}")
            ws.merge_cells(start_row=r_top + 1, start_column=right_start, end_row=r_top + 1, end_column=end_col)
            c2 = ws.cell(row=r_top + 1, column=right_start, value=" • ".join(line2_parts))
            c2.font = Font(name=font_name, size=10, color="475569")
            c2.alignment = Alignment(horizontal="right", vertical="center", wrap_text=True, indent=1)

            ws.merge_cells(start_row=r_top + 2, start_column=right_start, end_row=r_top + 2, end_column=end_col)
            c3 = ws.cell(row=r_top + 2, column=right_start, value=f"Địa chỉ: {caddr}" if not _is_placeholder(caddr) else "")
            c3.font = Font(name=font_name, size=10, color="475569")
            c3.alignment = Alignment(horizontal="right", vertical="center", wrap_text=True, indent=1)
            _set_row_min_height(ws, r_top, 23)
            _set_row_min_height(ws, r_top + 1, 20)
            _set_row_min_height(ws, r_top + 2, 20 * _estimate_line_count(c3.value, sum(col_widths[right_start - 1 : end_col])))
            cur_row = r_bot + 2
            return

        if b_type == "title":
            is_order = doc_type == "order"
            title_tpl = (
                props.get("orderTitle", "ĐƠN ĐẶT HÀNG")
                if is_order
                else props.get("title", "BẢNG BÁO GIÁ CHI TIẾT")
            )
            sub_tpl = (
                props.get(
                    "orderSubtitle",
                    "Kính gửi Quý khách hàng, chúng tôi xin gửi thông tin đơn hàng chi tiết dưới đây:",
                )
                if is_order
                else props.get("subtitle", "")
            )
            meta_tpl = props.get("metaText")
            if meta_tpl is None:
                meta_tpl = "Số: {{quotation_code}} | Ngày: {{current_date}}" if props.get("showDate", True) else ""

            ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
            tc = ws.cell(row=cur_row, column=start_col, value=_parse_variables(title_tpl, ctx).upper())
            tc.font = Font(name=font_name, size=15, bold=True, color=b_clr)
            tc.alignment = Alignment(horizontal="center", vertical="center")
            _set_row_min_height(ws, cur_row, 28)
            cur_row += 1

            meta_str = _parse_variables(meta_tpl, ctx).strip()
            if meta_str:
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                mc = ws.cell(row=cur_row, column=start_col, value=meta_str)
                mc.font = Font(name=font_name, size=10, bold=True, color="1D4ED8")
                mc.alignment = Alignment(horizontal="center", vertical="center")
                mc.fill = badge_fill
                _set_row_min_height(ws, cur_row, 21)
                cur_row += 1

            sub_str = _parse_variables(sub_tpl, ctx).strip()
            if sub_str:
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                sc = ws.cell(row=cur_row, column=start_col, value=sub_str)
                sc.font = Font(name=font_name, size=10, italic=True, color="475569")
                sc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                _set_row_min_height(ws, cur_row, 18 * _estimate_line_count(sub_str, span_width_chars))
                cur_row += 1
            cur_row += 1
            return

        if b_type == "rich_text":
            txt = _strip_html(_parse_variables(props.get("content") or "", ctx))
            if txt:
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                cell = ws.cell(row=cur_row, column=start_col, value=txt)
                cell.font = Font(name=font_name, size=10, color="334155")
                align_h = props.get("textAlign") if props.get("textAlign") in ("left", "center", "right") else "left"
                cell.alignment = Alignment(horizontal=align_h, vertical="center", wrap_text=True)
                _set_row_min_height(ws, cur_row, max(20, 16 * _estimate_line_count(txt, span_width_chars)))
                cur_row += 2
            return

        if b_type == "image":
            url_val = props.get("url")
            comp = ctx["company"]
            if url_val == "{{company_logo}}":
                url_val = comp["logo"]
            elif url_val == "{{company_stamp}}":
                url_val = comp["stamp"]
            elif url_val == "{{company_signature}}":
                url_val = comp["signature"]
            xl_img, _, img_h = img_cache.make_xl_image(url_val, 220, 110)
            if xl_img:
                ws.add_image(xl_img, f"{get_column_letter(start_col)}{cur_row}")
                _set_row_min_height(ws, cur_row, img_h * 0.75 + 8)
                cur_row += 2
            return

        if b_type == "customer_info":
            comp = ctx["company"]
            cust = ctx["customer"]
            seller_name = comp["name"] or _parse_variables(props.get("companyName") or "{{company_name}}", ctx)
            seller_rep = comp["director_name"] or _parse_variables(props.get("representative") or "{{director_name}}", ctx)
            seller_pos = comp["director_title"] or _parse_variables(props.get("position") or "{{director_title}}", ctx)
            seller_tax = comp["tax_code"] or _parse_variables(props.get("taxCode") or "{{company_tax_code}}", ctx)
            seller_phone = comp["phone"] or _parse_variables(props.get("phone") or "{{company_phone}}", ctx)
            seller_addr = comp["address"] or _parse_variables(props.get("address") or "{{company_address}}", ctx)

            seller_title = _parse_variables(props.get("sellerTitle") or "BÊN BÁN (BÊN B)", ctx)
            seller_header = f"{seller_title}: {seller_name}" if not _is_placeholder(seller_name) else seller_title
            seller_lines = []
            rep_parts = []
            if not _is_placeholder(seller_rep):
                rep_parts.append(f"Đại diện: {seller_rep}")
            if not _is_placeholder(seller_pos):
                rep_parts.append(f"Chức vụ: {seller_pos}")
            if rep_parts:
                seller_lines.append(" • ".join(rep_parts))
            tax_parts = []
            if not _is_placeholder(seller_tax):
                tax_parts.append(f"Mã số thuế: {seller_tax}")
            if not _is_placeholder(seller_phone):
                tax_parts.append(f"Điện thoại: {seller_phone}")
            if tax_parts:
                seller_lines.append(" • ".join(tax_parts))
            if not _is_placeholder(seller_addr):
                seller_lines.append(f"Địa chỉ: {seller_addr}")

            raw_buyer_comp = cust.get("company_name") or ""
            raw_buyer_name = cust.get("name") or ""
            has_comp = bool(raw_buyer_comp and raw_buyer_comp != raw_buyer_name)
            buyer_title = _parse_variables(props.get("buyerTitle") or "BÊN MUA (BÊN A)", ctx)
            buyer_header = f"{buyer_title}: {raw_buyer_comp}" if has_comp else buyer_title
            buyer_lines = []
            if raw_buyer_name:
                buyer_lines.append(f"{'Đại diện' if has_comp else 'Khách hàng'}: {raw_buyer_name}")
            b_tax_parts = []
            if cust.get("tax_code"):
                b_tax_parts.append(f"Mã số thuế: {cust['tax_code']}")
            if cust.get("phone"):
                b_tax_parts.append(f"Điện thoại: {cust['phone']}")
            if b_tax_parts:
                buyer_lines.append(" • ".join(b_tax_parts))
            b_addr = " - ".join([p for p in [cust.get("address"), cust.get("city")] if p])
            if b_addr:
                buyer_lines.append(f"Địa chỉ: {b_addr}")
            if ctx.get("delivery_address") and ctx["delivery_address"] != b_addr:
                buyer_lines.append(f"Địa chỉ giao hàng: {ctx['delivery_address']}")

            show_border = props.get("showBorder", True) is not False

            if props.get("columns") == 1 or (end_col - start_col + 1) < 4:
                for title_line, body_lines, fill_use, bdr_clr, hdr_clr in [
                    (seller_header, seller_lines, soft_fill, "000000", b_clr),
                    (buyer_header, buyer_lines, None, "000000", "0F172A"),
                ]:
                    r_box_start = cur_row
                    ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                    hc = ws.cell(row=cur_row, column=start_col, value=title_line)
                    hc.font = Font(name=font_name, size=10.5, bold=True, color=hdr_clr)
                    hc.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
                    _set_row_min_height(ws, cur_row, 22)
                    cur_row += 1
                    body_txt = "\n".join(body_lines)
                    ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                    bc = ws.cell(row=cur_row, column=start_col, value=body_txt)
                    bc.font = Font(name=font_name, size=10, color="334155")
                    bc.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True, indent=1)
                    if show_border:
                        _apply_box_border(
                            ws,
                            r_box_start,
                            start_col,
                            cur_row,
                            end_col,
                            outer_color="000000",
                            inner_color="000000",
                            outer_style="thin",
                            inner_style="thin",
                            fill=fill_use,
                        )
                    elif fill_use:
                        _apply_range_style(ws, r_box_start, start_col, cur_row, end_col, fill=fill_use)
                    _set_row_min_height(ws, cur_row, max(26, 16 * _estimate_line_count(body_txt, span_width_chars) + 6))
                    cur_row += 1
                cur_row += 1
            else:
                mid = start_col + (end_col - start_col) // 2
                left_chars = sum(col_widths[start_col - 1 : mid])
                right_chars = sum(col_widths[mid : end_col])
                r_hdr = cur_row
                r_body = cur_row + 1

                ws.merge_cells(start_row=r_hdr, start_column=start_col, end_row=r_hdr, end_column=mid)
                shc = ws.cell(row=r_hdr, column=start_col, value=seller_header)
                shc.font = Font(name=font_name, size=10.5, bold=True, color=b_clr)
                shc.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)

                ws.merge_cells(start_row=r_hdr, start_column=mid + 1, end_row=r_hdr, end_column=end_col)
                bhc = ws.cell(row=r_hdr, column=mid + 1, value=buyer_header)
                bhc.font = Font(name=font_name, size=10.5, bold=True, color="0F172A")
                bhc.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
                _set_row_min_height(
                    ws,
                    r_hdr,
                    max(
                        23,
                        16 * _estimate_line_count(seller_header, left_chars),
                        16 * _estimate_line_count(buyer_header, right_chars),
                    ),
                )

                s_txt = "\n".join(seller_lines)
                b_txt = "\n".join(buyer_lines)
                ws.merge_cells(start_row=r_body, start_column=start_col, end_row=r_body, end_column=mid)
                sbc = ws.cell(row=r_body, column=start_col, value=s_txt)
                sbc.font = Font(name=font_name, size=10, color="334155")
                sbc.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True, indent=1)

                ws.merge_cells(start_row=r_body, start_column=mid + 1, end_row=r_body, end_column=end_col)
                bbc = ws.cell(row=r_body, column=mid + 1, value=b_txt)
                bbc.font = Font(name=font_name, size=10, color="334155")
                bbc.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True, indent=1)
                if show_border:
                    _apply_box_border(ws, r_hdr, start_col, r_body, mid, outer_color="000000", inner_color="000000", outer_style="thin", inner_style="thin", fill=soft_fill)
                    _apply_box_border(ws, r_hdr, mid + 1, r_body, end_col, outer_color="000000", inner_color="000000", outer_style="thin", inner_style="thin", fill=None)
                else:
                    _apply_range_style(ws, r_hdr, start_col, r_body, mid, fill=soft_fill)
                _set_row_min_height(
                    ws,
                    r_body,
                    max(
                        36,
                        16 * _estimate_line_count(s_txt, left_chars) + 8,
                        16 * _estimate_line_count(b_txt, right_chars) + 8,
                    ),
                )
                cur_row = r_body + 2
            return

        if b_type in ("product_table", "service_table"):
            is_service = b_type == "service_table"
            if is_service:
                table_data = [it for it in items if it["item_type"] == "service"]
                if not table_data:
                    return
            elif has_service_block:
                table_data = [it for it in items if it["item_type"] != "service"]
            else:
                table_data = list(items)

            parent_groups, leaf_cols, has_subheaders = _expand_table_columns(props, hide_pricing)
            if not leaf_cols:
                return

            # Nếu bảng hiện tại ít cột hơn lưới sheet (ví dụ bảng dịch vụ), dãn cột tên/quy cách để mép phải khớp lưới
            total_span_cols = end_col - start_col + 1
            extra_cols = max(0, total_span_cols - len(leaf_cols))
            expand_target_idx = None
            if extra_cols > 0:
                for preferred_id in ("specs", "name", "note"):
                    for i_l, lc in enumerate(leaf_cols):
                        if lc["id"] == preferred_id:
                            expand_target_idx = i_l
                            break
                    if expand_target_idx is not None:
                        break
                if expand_target_idx is None:
                    expand_target_idx = len(leaf_cols) - 1

            # Map từng leaf_col -> (c_start, c_end)
            leaf_ranges = []
            c_cursor = start_col
            for i_l in range(len(leaf_cols)):
                c_span = 1 + (extra_cols if i_l == expand_target_idx else 0)
                leaf_ranges.append((c_cursor, c_cursor + c_span - 1))
                c_cursor += c_span

            table_title = (props.get("tableTitle") or "").strip()
            if table_title:
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                ttc = ws.cell(row=cur_row, column=start_col, value=table_title.upper())
                ttc.font = Font(name=font_name, size=10.5, bold=True, color="0F172A")
                ttc.alignment = Alignment(horizontal="left", vertical="center")
                _set_row_min_height(ws, cur_row, 20)
                cur_row += 1

            hide_all_borders = props.get("showBorder") is False
            cell_border = None if (hide_all_borders or is_no_border) else thin_border
            table_start_row = cur_row
            header_bottom_row = None

            # Header bảng
            if props.get("showHeader", True) is not False:
                r_hdr1 = cur_row
                r_hdr2 = cur_row + 1 if has_subheaders else cur_row
                leaf_ptr = 0
                for grp in parent_groups:
                    children = grp["children"]
                    grp_c_start = leaf_ranges[leaf_ptr][0]
                    grp_c_end = leaf_ranges[leaf_ptr + len(children) - 1][1]

                    if has_subheaders and len(children) > 1:
                        if grp_c_end > grp_c_start:
                            ws.merge_cells(start_row=r_hdr1, start_column=grp_c_start, end_row=r_hdr1, end_column=grp_c_end)
                        hc = ws.cell(row=r_hdr1, column=grp_c_start, value=grp["title"])
                        hc.font = Font(name=font_name, size=10, bold=True, color=b_clr if grp["id"] == "stt" else "0F172A")
                        hc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                        _apply_range_style(ws, r_hdr1, grp_c_start, r_hdr1, grp_c_end, border=cell_border, fill=header_fill)
                        for offset, ch in enumerate(children):
                            ch_cs, ch_ce = leaf_ranges[leaf_ptr + offset]
                            if ch_ce > ch_cs:
                                ws.merge_cells(start_row=r_hdr2, start_column=ch_cs, end_row=r_hdr2, end_column=ch_ce)
                            sc = ws.cell(row=r_hdr2, column=ch_cs, value=ch["title"])
                            sc.font = Font(name=font_name, size=9.5, bold=True, color="1E293B")
                            sc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                            _apply_range_style(ws, r_hdr2, ch_cs, r_hdr2, ch_ce, border=cell_border, fill=header_fill)
                    else:
                        if r_hdr2 > r_hdr1 or grp_c_end > grp_c_start:
                            ws.merge_cells(start_row=r_hdr1, start_column=grp_c_start, end_row=r_hdr2, end_column=grp_c_end)
                        hc = ws.cell(row=r_hdr1, column=grp_c_start, value=grp["title"])
                        hc.font = Font(name=font_name, size=10, bold=True, color=b_clr if grp["id"] == "stt" else "0F172A")
                        hc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                        _apply_range_style(ws, r_hdr1, grp_c_start, r_hdr2, grp_c_end, border=cell_border, fill=header_fill)

                    leaf_ptr += len(children)

                _set_row_min_height(ws, r_hdr1, 25)
                if has_subheaders:
                    _set_row_min_height(ws, r_hdr2, 22)
                header_bottom_row = r_hdr2
                cur_row = r_hdr2 + 1

            # Cờ hiển thị bên trong cột Tên / Ghi chú giống QuotationRenderer
            name_col_cfg = next((c for c in (props.get("columns") or []) if isinstance(c, dict) and c.get("id") == "name"), None)
            if name_col_cfg and "allowImageUpload" in name_col_cfg:
                enable_product_img = name_col_cfg["allowImageUpload"] is True
            else:
                enable_product_img = props.get("enableProductImage", True) is not False
            enable_product_name = props.get("enableProductName", True) is not False
            enable_product_desc = props.get("enableProductDescription", True) is not False

            note_col_cfg = next((c for c in (props.get("columns") or []) if isinstance(c, dict) and c.get("id") == "note"), None)
            if note_col_cfg and "allowImageUpload" in note_col_cfg:
                enable_note_img = note_col_cfg["allowImageUpload"] is True
            else:
                enable_note_img = props.get("enableNoteImage", True) is not False

            show_specs_col = any((c.get("id") if isinstance(c, dict) else c) == "specs" for c in (props.get("columns") or []))
            use_complex_dim = props.get("useComplexDimensions", True) is not False

            col_letter_map = {}
            qty_col_letter = None
            price_col_letter = None
            total_col_letter = None
            for idx_l, lc in enumerate(leaf_cols):
                ltr = get_column_letter(leaf_ranges[idx_l][0])
                col_letter_map[lc["id"]] = ltr
                if lc["id"] == "qty":
                    qty_col_letter = ltr
                elif lc["id"] == "price":
                    price_col_letter = ltr
                elif lc["id"] == "total":
                    total_col_letter = ltr

            if not table_data:
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                ec = ws.cell(row=cur_row, column=start_col, value=f"[Danh sách {'dịch vụ' if is_service else 'sản phẩm'} trống]")
                ec.font = Font(name=font_name, size=10, italic=True, color="94A3B8")
                ec.alignment = Alignment(horizontal="center", vertical="center")
                _apply_range_style(ws, cur_row, start_col, cur_row, end_col, border=cell_border)
                _set_row_min_height(ws, cur_row, 24)
                cur_row += 2
                return

            span_info = _compute_row_spans(table_data)
            table_data_start_row = cur_row
            name_group_heights = []  # Lưu chiều cao tối thiểu cho các khối merge name (có ảnh sản phẩm)
            pending_name_images = []  # (g_start, g_end, cs, ce, col_chars, img_src, txt_pt)
            pending_cell_images = []  # (xl_img, cs, ce, r_idx, txt_h_pt)

            # Xác định các group column ID để hỗ trợ merge_columns
            dim_field_ids = [lc["id"] for lc in leaf_cols if lc["kind"] == "dim_child"]

            for row_offset, item in enumerate(table_data):
                r_idx = cur_row
                row_span, stt_num = span_info[row_offset]
                cd = item["custom_data"]
                merges = cd.get("merge_columns") if isinstance(cd.get("merge_columns"), list) else []
                row_min_h = 22.0

                # Xử lý từng nhóm/cột trong parent_groups để hỗ trợ gộp ô kích thước không complex hoặc merge_columns
                # Duyệt theo parent_groups khi không merge_columns hoặc gộp chuẩn từng leaf
                # Trước hết kiểm tra merge_columns (dòng gộp ô chờ)
                skip_leaf_indices = set()
                if len(merges) > 1:
                    # Tìm vị trí cột của từng ID trong merges (ở cấp leaf hoặc parent)
                    leaf_idx_by_id = {}
                    for i_l, lc in enumerate(leaf_cols):
                        leaf_idx_by_id[lc["id"]] = i_l
                    # Với dimensions khi gộp cả dimensions
                    matched_indices = [leaf_idx_by_id[m] for m in merges if m in leaf_idx_by_id]
                    if len(matched_indices) > 1:
                        m_start_i = min(matched_indices)
                        m_end_i = max(matched_indices)
                        cs = leaf_ranges[m_start_i][0]
                        ce = leaf_ranges[m_end_i][1]
                        if ce > cs:
                            ws.merge_cells(start_row=r_idx, start_column=cs, end_row=r_idx, end_column=ce)
                        txt_m = cd.get("custom_size_text") or ""
                        mc = ws.cell(row=r_idx, column=cs, value=txt_m)
                        mc.font = Font(name=font_name, size=10, color="334155")
                        mc.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
                        _apply_range_style(ws, r_idx, cs, r_idx, ce, border=cell_border)
                        chars_w = sum(col_widths[cs - 1 : ce])
                        row_min_h = max(row_min_h, 16 * _estimate_line_count(txt_m, chars_w) + 6)
                        for si in range(m_start_i, m_end_i + 1):
                            skip_leaf_indices.add(si)

                # Nếu dimensions có is_custom_size=True thì gộp toàn bộ cụm dim_child
                if dim_field_ids:
                    is_dim_merge = bool(merges and any(m in dim_field_ids for m in merges))
                    is_custom_sz = is_dim_merge or (cd.get("is_custom_size") is True)
                    if is_custom_sz:
                        dim_indices = [i_l for i_l, lc in enumerate(leaf_cols) if lc["kind"] == "dim_child"]
                        if dim_indices and not any(di in skip_leaf_indices for di in dim_indices):
                            d_start_i = min(dim_indices)
                            d_end_i = max(dim_indices)
                            cs = leaf_ranges[d_start_i][0]
                            ce = leaf_ranges[d_end_i][1]
                            if ce > cs:
                                ws.merge_cells(start_row=r_idx, start_column=cs, end_row=r_idx, end_column=ce)
                            txt_d = cd.get("custom_size_text") or ""
                            dc = ws.cell(row=r_idx, column=cs, value=txt_d)
                            dc.font = Font(name=font_name, size=10, color="334155")
                            dc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                            _apply_range_style(ws, r_idx, cs, r_idx, ce, border=cell_border)
                            chars_w = sum(col_widths[cs - 1 : ce])
                            row_min_h = max(row_min_h, 16 * _estimate_line_count(txt_d, chars_w) + 6)
                            for si in dim_indices:
                                skip_leaf_indices.add(si)

                for idx_l, lc in enumerate(leaf_cols):
                    if idx_l in skip_leaf_indices:
                        continue
                    col_id = lc["id"]
                    cs, ce = leaf_ranges[idx_l]
                    col_chars = sum(col_widths[cs - 1 : ce])

                    if col_id == "stt":
                        if row_span > 0:
                            r_end = r_idx + row_span - 1
                            if r_end > r_idx or ce > cs:
                                ws.merge_cells(start_row=r_idx, start_column=cs, end_row=r_end, end_column=ce)
                            sc = ws.cell(row=r_idx, column=cs, value=stt_num)
                            sc.font = Font(name=font_name, size=10, bold=True, color=b_clr)
                            sc.alignment = Alignment(horizontal="center", vertical="center")
                            _apply_range_style(ws, r_idx, cs, r_end, ce, border=cell_border)
                        continue

                    if col_id == "name":
                        if row_span > 0:
                            r_end = r_idx + row_span - 1
                            if r_end > r_idx or ce > cs:
                                ws.merge_cells(start_row=r_idx, start_column=cs, end_row=r_end, end_column=ce)
                            parts = []
                            if enable_product_name and item["product_name"]:
                                parts.append(item["product_name"])
                            if enable_product_desc and not show_specs_col and item["spec"]:
                                parts.append(item["spec"])
                            name_txt = "\n".join(parts)

                            img_src = None
                            if enable_product_img:
                                if img_cache.get_natural_size(item["product_image"])[0] > 0:
                                    img_src = item["product_image"]
                                elif img_cache.get_natural_size(item["fallback_image"])[0] > 0:
                                    img_src = item["fallback_image"]

                            nc = ws.cell(row=r_idx, column=cs, value=name_txt)
                            nc.font = Font(name=font_name, size=10, bold=bool(enable_product_name), color="1E293B")
                            nc.alignment = Alignment(
                                horizontal="left",
                                vertical="bottom" if img_src else "center",
                                wrap_text=True,
                                indent=1,
                            )
                            _apply_range_style(ws, r_idx, cs, r_end, ce, border=cell_border)
                            txt_pt = 15.5 * _estimate_line_count(name_txt, col_chars) if name_txt else 0
                            if img_src:
                                nat_w, nat_h = img_cache.get_natural_size(img_src)
                                box_w_px = max(60, int(col_chars * 5.8 - 10))
                                est_h_px = int(round(box_w_px * (nat_h / max(1, nat_w))))
                                target_img_pt = min(195.0, max(105.0, est_h_px * 0.75)) if not name_txt else min(155.0, max(85.0, est_h_px * 0.75))
                                min_group_pt = target_img_pt + txt_pt + 14
                                pending_name_images.append((r_idx, r_end, cs, ce, col_chars, img_src, txt_pt))
                            else:
                                min_group_pt = max(24.0, txt_pt + 8)
                            name_group_heights.append((r_idx, r_end, min_group_pt))
                        continue

                    # Các cột đơn dòng khác
                    if ce > cs:
                        ws.merge_cells(start_row=r_idx, start_column=cs, end_row=r_idx, end_column=ce)
                    _apply_range_style(ws, r_idx, cs, r_idx, ce, border=cell_border)
                    c_obj = ws.cell(row=r_idx, column=cs)

                    if col_id == "symbol":
                        c_obj.value = item["symbol"] or ""
                        c_obj.font = Font(name=font_name, size=10, bold=True, color="2563EB")
                        c_obj.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

                    elif col_id == "specs":
                        c_obj.value = item["spec"] or ""
                        c_obj.font = Font(name=font_name, size=9.5, color="475569")
                        c_obj.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
                        row_min_h = max(row_min_h, 15 * _estimate_line_count(c_obj.value, col_chars) + 6)

                    elif col_id == "dimensions" and not use_complex_dim:
                        parts = []
                        for df in ("height", "width", "thickness"):
                            v = _resolve_dim_value(item, df)
                            if v != "":
                                parts.append(str(v))
                        c_obj.value = " x ".join(parts)
                        c_obj.font = Font(name=font_name, size=10, color="334155")
                        c_obj.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

                    elif lc["kind"] == "dim_child":
                        v = _resolve_dim_value(item, col_id)
                        c_obj.value = v
                        c_obj.font = Font(name=font_name, size=10, color="334155")
                        child_img_src = cd.get(f"img_{col_id}") if lc.get("allowImageUpload") else None
                        xl_d_img, _, d_h = img_cache.make_xl_image(child_img_src, max(44, int(col_chars * 5.8 - 10)), 60)
                        c_obj.alignment = Alignment(
                            horizontal="center",
                            vertical="bottom" if xl_d_img else "center",
                            wrap_text=True,
                        )
                        if xl_d_img:
                            txt_h_d = 18.0 if str(v or "").strip() else 0.0
                            pending_cell_images.append((xl_d_img, cs, ce, r_idx, txt_h_d))
                            row_min_h = max(row_min_h, d_h * 0.75 + txt_h_d + 8)

                    elif col_id == "note":
                        c_obj.value = item["note"] or ""
                        c_obj.font = Font(name=font_name, size=9.5, color="475569")
                        n_img_src = cd.get("note_image") if enable_note_img else None
                        xl_n_img, _, n_h = img_cache.make_xl_image(n_img_src, min(96, max(56, int(col_chars * 5.8 - 10))), 64)
                        c_obj.alignment = Alignment(
                            horizontal="center",
                            vertical="bottom" if xl_n_img else "center",
                            wrap_text=True,
                        )
                        has_note_txt = bool(str(c_obj.value or "").strip())
                        txt_h = (15 * _estimate_line_count(c_obj.value, col_chars) + 6) if has_note_txt else 0.0
                        if xl_n_img:
                            pending_cell_images.append((xl_n_img, cs, ce, r_idx, txt_h))
                            row_min_h = max(row_min_h, n_h * 0.75 + txt_h + 10)
                        elif txt_h:
                            row_min_h = max(row_min_h, txt_h)

                    elif col_id == "unit":
                        c_obj.value = item["unit"] or ""
                        c_obj.font = Font(name=font_name, size=10, color="334155")
                        c_obj.alignment = Alignment(horizontal="center", vertical="center")

                    elif col_id == "qty":
                        try:
                            q_num = float(item["quantity"]) if item["quantity"] not in (None, "") else None
                            c_obj.value = int(q_num) if (q_num is not None and q_num.is_integer()) else q_num
                        except (TypeError, ValueError):
                            c_obj.value = item["quantity"]
                        c_obj.font = Font(name=font_name, size=10, color="334155")
                        c_obj.alignment = Alignment(horizontal="center", vertical="center")
                        c_obj.number_format = _num_format(c_obj.value)

                    elif col_id == "price":
                        try:
                            p_num = float(item["unit_price"]) if item["unit_price"] not in (None, "") else None
                        except (TypeError, ValueError):
                            p_num = None
                        c_obj.value = p_num if p_num is not None else ""
                        c_obj.font = Font(name=font_name, size=10, color="334155")
                        c_obj.alignment = Alignment(horizontal="right", vertical="center")
                        c_obj.number_format = "#,##0"

                    elif col_id == "total":
                        formula = None
                        if qty_col_letter and price_col_letter:
                            formula = _build_line_total_formula(item, r_idx, qty_col_letter, price_col_letter, col_letter_map)
                        if formula:
                            c_obj.value = formula
                            line_total_refs.append(f"{get_column_letter(cs)}{r_idx}")
                        else:
                            try:
                                lt_num = float(item["line_total"]) if item["line_total"] not in (None, "") else ""
                            except (TypeError, ValueError):
                                lt_num = ""
                            c_obj.value = lt_num
                            if lt_num != "":
                                line_total_refs.append(f"{get_column_letter(cs)}{r_idx}")
                        c_obj.font = Font(name=font_name, size=10, bold=True, color=b_clr)
                        c_obj.alignment = Alignment(horizontal="right", vertical="center")
                        c_obj.number_format = "#,##0"

                    elif col_id.startswith("custom_") or lc["kind"] == "group_child":
                        c_obj.value = cd.get(col_id) or ""
                        c_obj.font = Font(name=font_name, size=10, color="334155")
                        c_img_src = cd.get(f"img_{col_id}") if lc.get("allowImageUpload") else None
                        xl_c_img, _, c_h = img_cache.make_xl_image(c_img_src, min(96, max(56, int(col_chars * 5.8 - 10))), 64)
                        c_obj.alignment = Alignment(
                            horizontal="center",
                            vertical="bottom" if xl_c_img else "center",
                            wrap_text=True,
                        )
                        has_c_txt = bool(str(c_obj.value or "").strip())
                        txt_h = (15 * _estimate_line_count(c_obj.value, col_chars) + 6) if has_c_txt else 0.0
                        if xl_c_img:
                            pending_cell_images.append((xl_c_img, cs, ce, r_idx, txt_h))
                            row_min_h = max(row_min_h, c_h * 0.75 + txt_h + 10)
                        elif txt_h:
                            row_min_h = max(row_min_h, txt_h)

                _set_row_min_height(ws, r_idx, row_min_h)
                cur_row += 1

            # Phân bổ chiều cao cho các nhóm merged `name` (khi có ảnh sản phẩm hoặc mô tả dài)
            for g_start, g_end, min_group_pt in name_group_heights:
                cur_total_h = sum((ws.row_dimensions[r_i].height or 22.0) for r_i in range(g_start, g_end + 1))
                if cur_total_h < min_group_pt:
                    extra_per_row = (min_group_pt - cur_total_h) / max(1, (g_end - g_start + 1))
                    for r_i in range(g_start, g_end + 1):
                        _set_row_min_height(ws, r_i, (ws.row_dimensions[r_i].height or 22.0) + extra_per_row)

            # Neo ảnh sản phẩm sau khi biết chiều cao tổng chính xác của khối merge (vừa khít ô & sắc nét, không tràn cột)
            for g_start, g_end, cs, ce, col_chars, img_src, txt_pt in pending_name_images:
                actual_total_pt = sum((ws.row_dimensions[r_i].height or 22.0) for r_i in range(g_start, g_end + 1))
                avail_w_px = max(60, int(col_chars * 5.8 - 10))
                avail_h_px = max(48, int((actual_total_pt - txt_pt) * 1.333 - 18))
                xl_prod_img, _, _ = img_cache.make_xl_image(img_src, avail_w_px, avail_h_px)
                if xl_prod_img:
                    _add_centered_image_in_box(
                        ws,
                        xl_prod_img,
                        col_widths,
                        cs,
                        ce,
                        g_start,
                        g_end,
                        bottom_reserve_pt=txt_pt,
                    )

            # Neo ảnh đơn dòng (Ghi chú / Phụ kiện / Cột tùy chỉnh) căn giữa trong ô
            for xl_cell_img, cs, ce, r_single, txt_h_pt in pending_cell_images:
                _add_centered_image_in_box(
                    ws,
                    xl_cell_img,
                    col_widths,
                    cs,
                    ce,
                    r_single,
                    r_single,
                    bottom_reserve_pt=txt_h_pt,
                )

            # Đóng khung ngoài nét đơn mảnh màu đen đồng nhất toàn bảng
            if not hide_all_borders and not is_no_border and cur_row > table_start_row:
                table_end_row = cur_row - 1
                _ = header_bottom_row
                _ = table_end_row

            # Kiểm tra nếu có dòng chưa từng ghi total_col_letter nhưng cần cộng (phòng trường hợp bảng không có cột total)
            _ = table_data_start_row
            _ = total_col_letter
            cur_row += 1
            return

        if b_type == "totals":
            if hide_pricing:
                return
            box_start = max(start_col, end_col - min(3, end_col - start_col))
            label_end = max(box_start, end_col - 1)
            val_col = end_col
            val_letter = get_column_letter(val_col)
            show_tot_border = props.get("showBorder", True) is not False
            box_fill_hex = _normalize_hex_color(props.get("backgroundColor"), "F8FAFC")
            box_fill = PatternFill(start_color=box_fill_hex, end_color=box_fill_hex, fill_type="solid")
            tot_highlight_fill = PatternFill(start_color=_tint_hex(b_clr, 0.86), end_color=_tint_hex(b_clr, 0.86), fill_type="solid")
            tot_start_row = cur_row
            grand_total_row = None

            subtotal_ref = None
            vat_ref = None
            disc_ref = None
            ship_ref = None
            install_ref = None
            grand_total_ref = None

            def _add_summary_row(label: str, val_or_formula, bold: bool = False, color: str = "475569", num_fmt: str = "#,##0", font_sz: int = 10, fill_override=None):
                nonlocal cur_row
                r = cur_row
                if label_end > box_start:
                    ws.merge_cells(start_row=r, start_column=box_start, end_row=r, end_column=label_end)
                lc = ws.cell(row=r, column=box_start, value=label)
                lc.font = Font(name=font_name, size=font_sz, bold=bold, color=color)
                lc.alignment = Alignment(horizontal="right", vertical="center")
                vc = ws.cell(row=r, column=val_col, value=val_or_formula)
                vc.font = Font(name=font_name, size=font_sz, bold=bold, color=color)
                vc.alignment = Alignment(horizontal="right", vertical="center")
                if num_fmt:
                    vc.number_format = num_fmt
                _apply_range_style(ws, r, box_start, r, val_col, fill=fill_override or box_fill)
                _set_row_min_height(ws, r, 22 if not bold else 26)
                cur_row += 1
                return f"{val_letter}{r}"

            if props.get("showSubtotal", True):
                if line_total_refs:
                    sub_formula = f"=SUM({','.join(line_total_refs)})"
                else:
                    sub_formula = ctx["subtotal"]
                subtotal_ref = _add_summary_row("Cộng tiền hàng:", sub_formula)

            if props.get("showDiscount", True) and ctx["discount"] > 0:
                disc_ref = _add_summary_row("Chiết khấu chung:", -ctx["discount"])

            if props.get("showVAT", True) and (ctx["tax"] > 0 or ctx["tax_percent"] > 0):
                if subtotal_ref and ctx["tax_percent"] > 0:
                    vat_formula = f"=ROUND({subtotal_ref}*{ctx['tax_percent']:g}/100,0)"
                else:
                    vat_formula = ctx["tax"]
                vat_ref = _add_summary_row(f"Thuế GTGT ({ctx['tax_percent']:g}%):", vat_formula)

            if props.get("showShippingFee", True) and ctx["shipping_fee"] > 0:
                ship_ref = _add_summary_row("Phí vận chuyển:", ctx["shipping_fee"])

            if props.get("showInstallationFee", True) and ctx["installation_fee"] > 0:
                install_ref = _add_summary_row("Phí thi công / lắp đặt:", ctx["installation_fee"])

            # Tổng thanh toán dùng công thức
            base_expr = subtotal_ref if subtotal_ref else f"{ctx['subtotal']:g}"
            terms = [base_expr]
            if vat_ref:
                terms.append(f"+{vat_ref}")
            elif ctx["tax"] > 0:
                terms.append(f"+{ctx['tax']:g}")
            if ship_ref:
                terms.append(f"+{ship_ref}")
            elif ctx["shipping_fee"] > 0:
                terms.append(f"+{ctx['shipping_fee']:g}")
            if install_ref:
                terms.append(f"+{install_ref}")
            elif ctx["installation_fee"] > 0:
                terms.append(f"+{ctx['installation_fee']:g}")
            if disc_ref:
                terms.append(f"+{disc_ref}")  # disc_ref đã lưu số âm
            elif ctx["discount"] > 0:
                terms.append(f"-{ctx['discount']:g}")

            total_formula = f"=MAX(0,{''.join(terms)})"
            grand_total_row = cur_row
            grand_total_ref = _add_summary_row("TỔNG THANH TOÁN:", total_formula, bold=True, color=b_clr, font_sz=11.5, fill_override=tot_highlight_fill)
            ctx["_grand_total_ref"] = grand_total_ref

            if props.get("showWords", True):
                words_start = box_start if show_tot_border else min(box_start, start_col)
                ws.merge_cells(start_row=cur_row, start_column=words_start, end_row=cur_row, end_column=val_col)
                wc = ws.cell(row=cur_row, column=words_start, value=f"Bằng chữ: {doc_so_tien(ctx['total_amount'])}")
                wc.font = Font(name=font_name, size=10, italic=True, color="334155")
                wc.alignment = Alignment(horizontal="right", vertical="center", wrap_text=True)
                if show_tot_border:
                    _apply_range_style(ws, cur_row, box_start, cur_row, val_col, fill=box_fill)
                words_lines = _estimate_line_count(wc.value, sum(col_widths[words_start - 1 : val_col]) * 1.15)
                _set_row_min_height(ws, cur_row, max(20, 17 * words_lines))
                cur_row += 1

            if show_tot_border and cur_row > tot_start_row:
                _ = grand_total_row
                _apply_box_border(ws, tot_start_row, box_start, cur_row - 1, val_col, outer_color="000000", inner_color="000000", outer_style="thin", inner_style="thin")
            cur_row += 1
            return

        if b_type == "payment_progress":
            if hide_pricing:
                return
            ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
            pt_hdr = ws.cell(row=cur_row, column=start_col, value=props.get("title") or "Tiến độ thanh toán:")
            pt_hdr.font = Font(name=font_name, size=10.5, bold=True, underline="single", color="0F172A")
            pt_hdr.alignment = Alignment(horizontal="left", vertical="center")
            _set_row_min_height(ws, cur_row, 20)
            cur_row += 1

            total_ref = ctx.get("_grand_total_ref")
            payments = ctx.get("payment_terms_schedule") or []
            if not payments:
                payments = [{"title": "Thanh toán đợt 1", "percentage": 100}]

            for p in payments:
                pct = float(p.get("percentage") or 0)
                title_p = p.get("title") or "Thanh toán"
                label_col_end = max(start_col, end_col - 1)
                if label_col_end > start_col:
                    ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=label_col_end)
                pc = ws.cell(row=cur_row, column=start_col, value=f"• {title_p} ({pct:g}%):")
                pc.font = Font(name=font_name, size=10, color="334155")
                pc.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
                val_p = f"=ROUND({total_ref}*{pct:g}/100,0)" if total_ref else round(ctx["total_amount"] * pct / 100.0)
                vc = ws.cell(row=cur_row, column=end_col, value=val_p)
                vc.font = Font(name=font_name, size=10, bold=True, color=b_clr)
                vc.alignment = Alignment(horizontal="right", vertical="center")
                vc.number_format = "#,##0"
                _set_row_min_height(ws, cur_row, 20)
                cur_row += 1

            if props.get("showPaidAndDebt", True) is not False:
                paid_val = ctx["paid_amount"]
                box_end = min(end_col, start_col + 2)
                r_paid_box_start = cur_row
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=box_end - 1 if box_end > start_col else start_col)
                lbl_p = ws.cell(row=cur_row, column=start_col, value="Đã thanh toán:")
                lbl_p.font = Font(name=font_name, size=10, color="475569")
                lbl_p.alignment = Alignment(horizontal="left", vertical="center", indent=1)
                paid_c = ws.cell(row=cur_row, column=box_end, value=paid_val)
                paid_c.font = Font(name=font_name, size=10, bold=True, color="16A34A")
                paid_c.alignment = Alignment(horizontal="right", vertical="center")
                paid_c.number_format = "#,##0"
                paid_ref = f"{get_column_letter(box_end)}{cur_row}"
                _set_row_min_height(ws, cur_row, 21)
                cur_row += 1

                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=box_end - 1 if box_end > start_col else start_col)
                lbl_d = ws.cell(row=cur_row, column=start_col, value="Còn nợ:")
                lbl_d.font = Font(name=font_name, size=10, color="475569")
                lbl_d.alignment = Alignment(horizontal="left", vertical="center", indent=1)
                debt_val = f"=MAX(0,{total_ref}-{paid_ref})" if total_ref else max(0.0, ctx["total_amount"] - paid_val)
                debt_c = ws.cell(row=cur_row, column=box_end, value=debt_val)
                debt_c.font = Font(name=font_name, size=10, bold=True, color="EF4444")
                debt_c.alignment = Alignment(horizontal="right", vertical="center")
                debt_c.number_format = "#,##0"
                _apply_box_border(ws, r_paid_box_start, start_col, cur_row, box_end, outer_color="CBD5E1", inner_color="E2E8F0", outer_style="thin", inner_style="thin", fill=soft_fill)
                _set_row_min_height(ws, cur_row, 21)
                cur_row += 1

            meta_notes = []
            if props.get("showDate"):
                meta_notes.append(f"Ngày báo giá: {_format_date(ctx.get('created_at')) or timezone.localdate().strftime('%d/%m/%Y')}")
            if ctx.get("delivery_time"):
                meta_notes.append(f"Thời gian giao hàng: {ctx['delivery_time']}")
            if ctx.get("installation_date"):
                meta_notes.append(f"Ngày giao hàng dự kiến: {_format_date(ctx['installation_date'])}")
            w_str = _format_warranty(ctx.get("warranty_months"))
            if w_str:
                meta_notes.append(f"Thời gian bảo hành: {w_str}")
            if ctx.get("validity_days"):
                meta_notes.append(f"Báo giá có giá trị trong vòng: {ctx['validity_days']} ngày")

            for mn in meta_notes:
                ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
                mc = ws.cell(row=cur_row, column=start_col, value=mn)
                mc.font = Font(name=font_name, size=10, color="334155")
                _set_row_min_height(ws, cur_row, 18)
                cur_row += 1
            cur_row += 1
            return

        if b_type == "terms":
            term_txt = _strip_html(_parse_variables(props.get("content") or "", ctx))
            if not term_txt:
                return
            ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
            th = ws.cell(row=cur_row, column=start_col, value="Ghi chú & Điều khoản thanh toán:")
            th.font = Font(name=font_name, size=10.5, bold=True, color="0F172A")
            _set_row_min_height(ws, cur_row, 20)
            cur_row += 1

            ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
            tb = ws.cell(row=cur_row, column=start_col, value=term_txt)
            tb.font = Font(name=font_name, size=10, color="334155")
            tb.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
            left_accent = Border(
                left=Side(border_style="thick", color=b_clr),
                right=Side(border_style="thin", color="E2E8F0"),
                top=Side(border_style="thin", color="E2E8F0"),
                bottom=Side(border_style="thin", color="E2E8F0"),
            )
            _apply_range_style(ws, cur_row, start_col, cur_row, end_col, border=left_accent, fill=soft_fill)
            term_lines = _estimate_line_count(term_txt, span_width_chars * 1.15)
            _set_row_min_height(ws, cur_row, max(24, 14.5 * term_lines + 8))
            cur_row += 2
            return

        if b_type == "signatures":
            sig_cols = max(1, int(props.get("columns") or 2))
            titles = props.get("titles") or ["ĐẠI DIỆN KHÁCH HÀNG", "ĐẠI DIỆN CÔNG TY"]
            sigs = props.get("signatures") or ["", ""]
            span_total = end_col - start_col + 1
            step = max(1, span_total // sig_cols)

            r_title = cur_row
            r_sub = cur_row + 1
            r_img = cur_row + 2
            r_name = cur_row + 3
            max_img_pt = 72.0
            pending_sig_images = []

            for idx_s in range(sig_cols):
                cs = start_col + idx_s * step
                ce = end_col if idx_s == sig_cols - 1 else min(end_col, cs + step - 1)
                if cs > end_col:
                    break
                title_s = titles[idx_s] if idx_s < len(titles) else "CHỮ KÝ"
                raw_sig = sigs[idx_s] if idx_s < len(sigs) else ""

                for r_line, txt_line, bold_flag, sz, col_clr in [
                    (r_title, title_s, True, 10.5, b_clr),
                    (r_sub, "(Ký, đóng dấu & ghi rõ họ tên)", False, 9, "64748B"),
                ]:
                    if ce > cs:
                        ws.merge_cells(start_row=r_line, start_column=cs, end_row=r_line, end_column=ce)
                    cell_s = ws.cell(row=r_line, column=cs, value=txt_line)
                    cell_s.font = Font(name=font_name, size=sz, bold=bold_flag, italic=(not bold_flag), color=col_clr)
                    cell_s.alignment = Alignment(horizontal="center", vertical="center")

                # Hàng ảnh con dấu / chữ ký (căn giữa chính xác + dấu đè chữ ký)
                if ce > cs:
                    ws.merge_cells(start_row=r_img, start_column=cs, end_row=r_img, end_column=ce)
                comp = ctx["company"]
                has_stamp = "{{company_stamp}}" in raw_sig and comp["stamp"]
                has_csig = "{{company_signature}}" in raw_sig and comp["signature"]
                if has_stamp or has_csig:
                    xl_comp_sig, _, cs_h = img_cache.make_composite_signature_image(
                        comp["stamp"] if has_stamp else None,
                        comp["signature"] if has_csig else None,
                    )
                    if xl_comp_sig:
                        pending_sig_images.append((xl_comp_sig, cs, ce))
                        max_img_pt = max(max_img_pt, cs_h * 0.75 + 8)

                if "{{customer_signature}}" in raw_sig and ctx.get("quotation_status") == "accepted" and ctx.get("signature_image"):
                    xl_ksig, _, ks_h = img_cache.make_composite_signature_image(None, ctx["signature_image"])
                    if xl_ksig:
                        pending_sig_images.append((xl_ksig, cs, ce))
                        max_img_pt = max(max_img_pt, ks_h * 0.75 + 8)

                # Tên người ký phía dưới
                clean_sig_txt = _strip_html(
                    _parse_variables(
                        raw_sig.replace("{{company_stamp}}", "")
                        .replace("{{company_signature}}", "")
                        .replace("{{customer_signature}}", ""),
                        ctx,
                    )
                )
                if ce > cs:
                    ws.merge_cells(start_row=r_name, start_column=cs, end_row=r_name, end_column=ce)
                nc = ws.cell(row=r_name, column=cs, value=clean_sig_txt)
                nc.font = Font(name=font_name, size=10, bold=True, color="0F172A")
                nc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

            _set_row_min_height(ws, r_title, 20)
            _set_row_min_height(ws, r_sub, 17)
            _set_row_min_height(ws, r_img, max_img_pt)
            for xl_s_img, cs, ce in pending_sig_images:
                _add_centered_image_in_span(ws, xl_s_img, col_widths, cs, ce, r_img, row_height_pt=max_img_pt)
            _set_row_min_height(ws, r_name, 22)
            cur_row = r_name + 2
            return

        if b_type == "divider":
            ws.merge_cells(start_row=cur_row, start_column=start_col, end_row=cur_row, end_column=end_col)
            _apply_range_style(
                ws,
                cur_row,
                start_col,
                cur_row,
                end_col,
                border=Border(bottom=Side(border_style="thin", color="000000")),
            )
            _set_row_min_height(ws, cur_row, 8)
            cur_row += 2
            return

        if b_type == "layout_row":
            row_cols = max(1, int(props.get("columns") or 2))
            span_total = end_col - start_col + 1
            step = max(1, span_total // row_cols)
            row_start_y = cur_row
            max_end_y = cur_row
            col_jobs = []
            for col_idx_r in range(row_cols):
                col_id_key = f"{block.get('id')}_col_{col_idx_r}"
                child_blocks = [cb for cb in blocks if cb.get("parentId") == col_id_key]
                cs = start_col + col_idx_r * step
                ce = end_col if col_idx_r == row_cols - 1 else min(end_col, cs + step - 1)
                if cs > end_col or not child_blocks:
                    continue
                has_totals = any(cb.get("type") == "totals" for cb in child_blocks)
                col_jobs.append((0 if has_totals else 1, col_idx_r, cs, ce, child_blocks))

            # Render cột chứa khối Tổng tiền trước để khối Tiến độ thanh toán cùng hàng tham chiếu được công thức tổng
            col_jobs.sort(key=lambda x: (x[0], x[1]))
            for _, _, cs, ce, child_blocks in col_jobs:
                cur_row = row_start_y
                for cb in child_blocks:
                    render_block(cb, start_col=cs, end_col=ce)
                max_end_y = max(max_end_y, cur_row)
            cur_row = max_end_y
            return

    for top_block in blocks:
        pid = top_block.get("parentId")
        if not pid or pid == "canvas":
            render_block(top_block, start_col=1, end_col=n_cols)


def build_single_document_workbook(obj, doc_type: str = "order", hide_pricing: bool = False) -> bytes:
    """Tạo file Excel (.xlsx) bytes cho 1 Báo giá hoặc 1 Đơn hàng đúng theo mẫu."""
    wb = openpyxl.Workbook()
    ws = wb.active
    code = (
        getattr(obj, "order_number", None)
        if doc_type == "order"
        else getattr(obj, "quotation_number", None)
    ) or f"DOC-{obj.id}"
    ws.title = _sanitize_sheet_name(code, set())
    img_cache = _ImageCache()
    write_document_sheet(ws, obj, doc_type=doc_type, hide_pricing=hide_pricing, img_cache=img_cache)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def build_accounting_orders_workbook(
    orders,
    company=None,
    hide_pricing: bool = False,
    include_detail_sheets: bool = True,
    max_detail_sheets: int = 50,
) -> bytes:
    """
    Xuất Bảng kê Tổng hợp Đơn hàng cho Kế toán:
    - Sheet 1 (`BangKe_DonHang`): Toàn bộ đơn hàng với công thức SUM & Hyperlink tới từng sheet đơn.
    - Các sheet tiếp theo: Chi tiết từng đơn hàng giữ nguyên đúng cấu trúc mẫu (tối đa `max_detail_sheets`).
    """
    orders_list = list(orders)
    wb = openpyxl.Workbook()
    ws_sum = wb.active
    used_names = {"BangKe_DonHang"}
    ws_sum.title = "BangKe_DonHang"

    ws_sum.views.sheetView[0].showGridLines = False
    ws_sum.page_setup.paperSize = ws_sum.PAPERSIZE_A4
    ws_sum.page_setup.orientation = ws_sum.ORIENTATION_LANDSCAPE
    ws_sum.sheet_properties.pageSetUpPr.fitToPage = True
    ws_sum.page_setup.fitToWidth = 1
    ws_sum.page_setup.fitToHeight = 0

    if not company and orders_list:
        company = getattr(orders_list[0], "company", None)

    headers = [
        ("STT", 6),
        ("Mã đơn hàng", 16),
        ("Mã báo giá", 16),
        ("Ngày tạo", 13),
        ("Khách hàng", 24),
        ("SĐT", 14),
        ("Công ty KH", 24),
        ("MST KH", 15),
        ("Địa chỉ giao hàng", 28),
        ("Sale phụ trách", 18),
        ("Trạng thái ĐH", 16),
        ("TT Thanh toán", 20),
        ("Đối tượng TT", 13),
        ("Tổng SL SP", 12),
    ]
    if not hide_pricing:
        headers.extend(
            [
                ("Tiền hàng (Trước VAT)", 18),
                ("Chiết khấu", 15),
                ("VAT (%)", 9),
                ("Tiền thuế VAT", 16),
                ("Phí vận chuyển", 15),
                ("Phí lắp đặt", 15),
                ("Tổng thanh toán", 18),
                ("Đã thanh toán", 17),
                ("Còn nợ", 17),
            ]
        )

    total_cols = len(headers)
    for idx_c, (_, w) in enumerate(headers, start=1):
        ws_sum.column_dimensions[get_column_letter(idx_c)].width = w

    # Header công ty + tiêu đề bảng kê
    comp_name = getattr(company, "name", "") if company else ""
    ws_sum.merge_cells(start_row=1, start_column=1, end_row=1, end_column=total_cols)
    c_comp = ws_sum.cell(row=1, column=1, value=comp_name or "BÁO CÁO ĐƠN HÀNG KẾ TOÁN")
    c_comp.font = Font(name="Arial", size=12, bold=True, color="1E3A8A")
    _set_row_min_height(ws_sum, 1, 22)

    ws_sum.merge_cells(start_row=2, start_column=1, end_row=2, end_column=total_cols)
    c_title = ws_sum.cell(row=2, column=1, value="BẢNG KÊ TỔNG HỢP ĐƠN HÀNG (KẾ TOÁN)")
    c_title.font = Font(name="Arial", size=15, bold=True, color="0F172A")
    c_title.alignment = Alignment(horizontal="center", vertical="center")
    _set_row_min_height(ws_sum, 2, 28)

    note_txt = f"Ngày xuất: {timezone.localtime().strftime('%d/%m/%Y %H:%M')} | Tổng số đơn: {len(orders_list)}"
    if include_detail_sheets and len(orders_list) > max_detail_sheets:
        note_txt += f" (Kèm chi tiết {max_detail_sheets} đơn đầu tiên; bấm Mã đơn để mở sheet chi tiết)"
    elif include_detail_sheets and orders_list:
        note_txt += " (Bấm vào Mã đơn hàng để nhảy tới sheet chi tiết từng đơn)"
    ws_sum.merge_cells(start_row=3, start_column=1, end_row=3, end_column=total_cols)
    c_meta = ws_sum.cell(row=3, column=1, value=note_txt)
    c_meta.font = Font(name="Arial", size=10, italic=True, color="475569")
    c_meta.alignment = Alignment(horizontal="center", vertical="center")
    _set_row_min_height(ws_sum, 3, 20)

    thin_b = _make_border("000000", "thin")
    hdr_fill = PatternFill(start_color="DBEAFE", end_color="DBEAFE", fill_type="solid")
    zebra_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    hdr_row = 5
    for idx_c, (h_title, _) in enumerate(headers, start=1):
        hc = ws_sum.cell(row=hdr_row, column=idx_c, value=h_title)
        hc.font = Font(name="Arial", size=10, bold=True, color="1E3A8A")
        hc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        hc.fill = hdr_fill
        hc.border = thin_b
    _set_row_min_height(ws_sum, hdr_row, 30)
    ws_sum.freeze_panes = "C6"

    img_cache = _ImageCache()
    detail_sheet_map = {}

    if include_detail_sheets:
        for order_obj in orders_list[:max_detail_sheets]:
            s_name = _sanitize_sheet_name(order_obj.order_number or f"DH-{order_obj.id}", used_names)
            detail_sheet_map[order_obj.id] = s_name
            ws_det = wb.create_sheet(title=s_name)
            write_document_sheet(ws_det, order_obj, doc_type="order", hide_pricing=hide_pricing, img_cache=img_cache)

    data_start_row = 6
    cur_r = data_start_row
    for idx_o, order_obj in enumerate(orders_list, start=1):
        ctx = _build_context_dict(order_obj, "order")
        cust = ctx["customer"]
        q_code = order_obj.quotation.quotation_number if getattr(order_obj, "quotation", None) else ""
        sale_name = order_obj.created_by.full_name if getattr(order_obj, "created_by", None) else ""
        pay_target = order_obj.get_payment_target_display() if order_obj.payment_target else ""
        fin_disp = order_obj.get_financial_status_display()
        if not getattr(order_obj, "requires_inventory_export", True):
            fin_disp = fin_disp.replace(" (Đủ ĐK xuất kho)", "")

        qty_total = sum(float(it.quantity or 0) for it in order_obj.items.all() if it.item_type == "product")

        row_vals = [
            idx_o,
            order_obj.order_number,
            q_code,
            _format_date(order_obj.created_at),
            cust.get("name") or "",
            cust.get("phone") or "",
            cust.get("company_name") or "",
            cust.get("tax_code") or "",
            order_obj.delivery_address or cust.get("address") or "",
            sale_name,
            order_obj.get_status_display(),
            fin_disp,
            pay_target,
            int(qty_total) if float(qty_total).is_integer() else qty_total,
        ]
        if not hide_pricing:
            row_vals.extend(
                [
                    ctx["subtotal"],
                    ctx["discount"],
                    ctx["tax_percent"],
                    ctx["tax"],
                    ctx["shipping_fee"],
                    ctx["installation_fee"],
                    ctx["total_amount"],
                    ctx["paid_amount"],
                    f"=MAX(0,U{cur_r}-V{cur_r})",
                ]
            )

        row_max_lines = 1
        row_bg = zebra_fill if (idx_o % 2 == 0) else None
        for idx_c, val in enumerate(row_vals, start=1):
            c = ws_sum.cell(row=cur_r, column=idx_c, value=val)
            c.border = thin_b
            if row_bg is not None:
                c.fill = row_bg
            c.font = Font(name="Arial", size=10, color="0F172A")
            col_w_chars = headers[idx_c - 1][1]
            if isinstance(val, str) and not val.startswith("="):
                row_max_lines = max(row_max_lines, _estimate_line_count(val, col_w_chars))
            if idx_c == 1:
                c.alignment = Alignment(horizontal="center", vertical="center")
            elif idx_c == 2:
                c.font = Font(name="Arial", size=10, bold=True, color="1D4ED8", underline="single" if order_obj.id in detail_sheet_map else None)
                c.alignment = Alignment(horizontal="center", vertical="center")
                if order_obj.id in detail_sheet_map:
                    c.hyperlink = f"#'{detail_sheet_map[order_obj.id]}'!A1"
            elif idx_c in (3, 4, 6, 8, 11, 13):
                c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            elif idx_c == 14:
                c.alignment = Alignment(horizontal="right", vertical="center")
                c.number_format = _num_format(val)
            elif idx_c >= 15:
                c.alignment = Alignment(horizontal="right", vertical="center")
                c.number_format = _num_format(val) if idx_c == 17 else "#,##0"
                if idx_c == 21:
                    c.font = Font(name="Arial", size=10, bold=True, color="1D4ED8")
                elif idx_c == 22:
                    c.font = Font(name="Arial", size=10, bold=True, color="16A34A")
                elif idx_c == 23:
                    c.font = Font(name="Arial", size=10, bold=True, color="DC2626")
            else:
                c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
        _set_row_min_height(ws_sum, cur_r, max(24.0, 15.5 * row_max_lines + 8))
        cur_r += 1

    # Dòng Tổng cộng bảng kê
    sum_fill = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
    ws_sum.merge_cells(start_row=cur_r, start_column=1, end_row=cur_r, end_column=13)
    tot_lbl = ws_sum.cell(row=cur_r, column=1, value="TỔNG CỘNG:")
    tot_lbl.font = Font(name="Arial", size=10.5, bold=True, color="0F172A")
    tot_lbl.alignment = Alignment(horizontal="right", vertical="center")
    _apply_range_style(ws_sum, cur_r, 1, cur_r, total_cols, border=thin_b, fill=sum_fill)

    last_data_r = cur_r - 1
    sum_col_indices = [14] if hide_pricing else [14, 15, 16, 18, 19, 20, 21, 22, 23]
    all_int_qty = all(
        float(sum(float(it.quantity or 0) for it in o.items.all() if it.item_type == "product")).is_integer()
        for o in orders_list
    )
    for s_idx in sum_col_indices:
        col_ltr = get_column_letter(s_idx)
        sc = ws_sum.cell(
            row=cur_r,
            column=s_idx,
            value=f"=SUM({col_ltr}{data_start_row}:{col_ltr}{last_data_r})" if orders_list else 0,
        )
        sc.font = Font(name="Arial", size=10.5, bold=True, color="0F172A")
        sc.alignment = Alignment(horizontal="right", vertical="center")
        sc.number_format = ("#,##0" if all_int_qty else "#,##0.##") if s_idx == 14 else "#,##0"
    _set_row_min_height(ws_sum, cur_r, 28)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
