import base64
import io
import tempfile

import openpyxl
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from PIL import Image as PILImage
from rest_framework.test import APIClient

from crm.models import Customer
from inventory.models import Product, ProductCategory
from orders.models import Order, OrderItem
from sales.models import Quotation, QuotationItem
from users.management.commands.seed_permissions import PERMISSIONS
from users.models import Company, CompanySettings, Permission, Role, User


def _make_png_bytes(color=(30, 64, 175), size=(120, 60)) -> bytes:
    buf = io.BytesIO()
    PILImage.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


class ExcelExportTests(TestCase):
    def setUp(self):
        self._tmp_media = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_media.cleanup)
        self._media_override = override_settings(MEDIA_ROOT=self._tmp_media.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        for p in PERMISSIONS:
            Permission.objects.get_or_create(
                code=p["code"],
                defaults={"name": p["name"], "module": p["module"]},
            )

        self.company = Company.objects.create(
            workspace_id="TESTCOMP",
            name="Công ty TNHH FujiTech Test",
            tax_code="0109998888",
            phone="0901234567",
            address="Hà Nội",
            director_name="Nguyễn Văn A",
            logo=SimpleUploadedFile("logo.png", _make_png_bytes((22, 73, 201), (180, 70)), content_type="image/png"),
        )
        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["crm", "sales", "orders", "products", "inventory", "finance"]},
        )

        self.role_acc = Role.objects.create(company=self.company, name="Kế toán")
        self.role_acc.permissions.set(
            Permission.objects.filter(
                code__in=[
                    "sales.view", "sales.export_excel",
                    "orders.view", "orders.view_all", "orders.export_single_excel", "orders.export_excel",
                    "finance.view",
                ]
            )
        )
        self.role_no_export = Role.objects.create(company=self.company, name="NV Không Quyền Excel")
        self.role_no_export.permissions.set(
            Permission.objects.filter(
                code__in=["sales.view", "sales.export_pdf", "orders.view", "orders.view_all", "orders.export_pdf", "finance.view"]
            )
        )

        self.user_acc = User.objects.create_user(
            username="ketoan",
            email="ketoan@test.vn",
            password="Password@123",
            company=self.company,
            role=self.role_acc,
            full_name="Kế Toán Test",
        )
        self.user_no_export = User.objects.create_user(
            username="nvxem",
            email="nvxem@test.vn",
            password="Password@123",
            company=self.company,
            role=self.role_no_export,
            is_company_admin=True,
            full_name="NV Xem Test",
        )

        self.customer = Customer.objects.create(
            company=self.company,
            name="Trần Thị B",
            company_name="Công ty Đối tác B",
            tax_code="0312345678",
            phone="0988777666",
            address="123 Nguyễn Trãi",
            city="Hà Nội",
        )
        self.category = ProductCategory.objects.create(
            company=self.company,
            name="Cửa Composite",
        )
        self.product = Product.objects.create(
            company=self.company,
            category=self.category,
            sku="CUA-01",
            name="Cửa Composite Cao Cấp",
            unit="bộ",
            price=3500000,
            image=SimpleUploadedFile("door.png", _make_png_bytes((220, 38, 38), (100, 100)), content_type="image/png"),
        )

        self.template_snapshot = {
            "code": "production_landscape_a4",
            "layout_style": "classic_border",
            "layout_config": {
                "paper_orientation": "landscape",
                "theme_color": "#1e3a8a",
                "table_style": "classic_border",
                "blocks": [
                    {"id": "h1", "type": "header_logo", "props": {"logoUrl": "{{company_logo}}"}},
                    {"id": "t1", "type": "title", "props": {"title": "BÁO GIÁ", "orderTitle": "ĐƠN ĐẶT HÀNG", "metaText": "Số: {{quotation_code}} | Ngày: {{current_date}}"}},
                    {"id": "c1", "type": "customer_info", "props": {"columns": 2}},
                    {
                        "id": "p1",
                        "type": "product_table",
                        "props": {
                            "columns": [
                                {"id": "stt", "title": "STT"},
                                {"id": "name", "title": "Tên sản phẩm", "allowImageUpload": True},
                                {"id": "symbol", "title": "Ký hiệu"},
                                {"id": "dimensions", "title": "Kích thước (mm)"},
                                {"id": "unit", "title": "ĐVT"},
                                {"id": "qty", "title": "SL"},
                                {"id": "price", "title": "Đơn giá"},
                                {"id": "total", "title": "Thành tiền"},
                            ],
                            "useComplexDimensions": True,
                            "enableProductImage": True,
                        },
                    },
                    {"id": "s1", "type": "service_table", "props": {"columns": ["stt", "name", "specs", "unit", "qty", "price", "total"]}},
                    {"id": "tot1", "type": "totals", "props": {"showSubtotal": True, "showVAT": True, "showDiscount": True, "showShippingFee": True, "showInstallationFee": True, "showWords": True}},
                    {"id": "pay1", "type": "payment_progress", "props": {"showPaidAndDebt": True}},
                    {"id": "term1", "type": "terms", "props": {"content": "Giao hàng trong 7 ngày."}},
                    {"id": "sig1", "type": "signatures", "props": {"columns": 2, "titles": ["BÊN MUA", "BÊN BÁN"], "signatures": ["{{customer_signature}}\n{{customer_name}}", "{{director_name}}"]}},
                ],
            },
        }

        b64_sig = "data:image/png;base64," + base64.b64encode(_make_png_bytes((0, 0, 0), (100, 40))).decode()
        self.quotation = Quotation.objects.create(
            company=self.company,
            quotation_number="FT-BG-001",
            customer=self.customer,
            created_by=self.user_acc,
            status=Quotation.STATUS_ACCEPTED,
            signature_image=b64_sig,
            subtotal=9000000,
            vat_rate=10,
            vat_amount=900000,
            discount_total=200000,
            shipping_fee=300000,
            total_amount=10000000,
            custom_data={"template_snapshot": self.template_snapshot},
        )
        QuotationItem.objects.create(
            quotation=self.quotation,
            product=self.product,
            item_type="product",
            product_name="Cửa Composite Cao Cấp",
            height=2200,
            width=900,
            thickness=120,
            quantity=2,
            unit_price=3500000,
            line_total=7000000,
            custom_data={"symbol": "D1", "unit": "bộ"},
        )
        QuotationItem.objects.create(
            quotation=self.quotation,
            product=self.product,
            item_type="product",
            product_name="Cửa Composite Cao Cấp",
            quantity=1,
            unit_price=1500000,
            line_total=1500000,
            custom_data={"merge_columns": ["height", "width", "thickness"], "custom_size_text": "Ô chờ 800x2000", "unit": "bộ"},
        )
        QuotationItem.objects.create(
            quotation=self.quotation,
            item_type="service",
            product_name="Vận chuyển công trình",
            spec="Xe tải 1.5 tấn",
            quantity=1,
            unit_price=500000,
            line_total=500000,
            custom_data={"unit": "chuyến"},
        )

        self.order = Order.objects.create(
            company=self.company,
            order_number="FT-DH-001",
            customer=self.customer,
            quotation=self.quotation,
            created_by=self.user_acc,
            subtotal=9000000,
            vat_rate=10,
            vat_amount=900000,
            discount_total=200000,
            shipping_fee=300000,
            total_amount=10000000,
            custom_data={"template_snapshot": self.template_snapshot},
        )
        OrderItem.objects.create(
            order=self.order,
            product=self.product,
            item_type="product",
            product_name="Cửa Composite Cao Cấp",
            height=2200,
            width=900,
            thickness=120,
            quantity=2,
            unit_price=3500000,
            line_total=7000000,
            custom_data={"symbol": "D1", "unit": "bộ"},
        )
        OrderItem.objects.create(
            order=self.order,
            item_type="service",
            product_name="Lắp đặt hoàn thiện",
            quantity=2,
            unit_price=1000000,
            line_total=2000000,
            custom_data={"unit": "bộ"},
        )

        self.client = APIClient()

    def test_quotation_excel_export_success_with_images_and_formulas(self):
        self.client.force_authenticate(user=self.user_acc)
        resp = self.client.get(f"/api/sales/quotations/{self.quotation.id}/export-excel/")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("spreadsheetml.sheet", resp["Content-Type"])

        wb = openpyxl.load_workbook(io.BytesIO(resp.content), data_only=False)
        self.assertEqual(len(wb.sheetnames), 1)
        ws = wb.active
        self.assertEqual(ws.page_setup.orientation, ws.ORIENTATION_LANDSCAPE)
        # Logo + Product image (grouped once across 2 rows!) + Customer signature >= 3 images
        self.assertGreaterEqual(len(ws._images), 3)

        # Verify formulas exist in sheet (line total ROUND formulas + totals SUM formula)
        formula_values = [
            cell.value
            for row in ws.iter_rows()
            for cell in row
            if isinstance(cell.value, str) and cell.value.startswith("=")
        ]
        self.assertTrue(any(v.startswith("=ROUND(") for v in formula_values))
        self.assertTrue(any(v.startswith("=SUM(") for v in formula_values))

    def test_order_single_and_accounting_bulk_export(self):
        self.client.force_authenticate(user=self.user_acc)
        resp_single = self.client.get(f"/api/orders/orders/{self.order.id}/export-excel/")
        self.assertEqual(resp_single.status_code, 200)
        wb_single = openpyxl.load_workbook(io.BytesIO(resp_single.content), data_only=False)
        self.assertEqual(wb_single.sheetnames[0], "FT-DH-001")

        resp_bulk = self.client.get(f"/api/orders/orders/export-accounting-excel/?ids={self.order.id}&include_details=1")
        self.assertEqual(resp_bulk.status_code, 200)
        wb_bulk = openpyxl.load_workbook(io.BytesIO(resp_bulk.content), data_only=False)
        self.assertEqual(wb_bulk.sheetnames, ["BangKe_DonHang", "FT-DH-001"])
        ws_sum = wb_bulk["BangKe_DonHang"]
        self.assertIsNotNone(ws_sum["B6"].hyperlink)
        self.assertTrue(str(ws_sum["U7"].value).startswith("=SUM("))

    def test_export_permissions_enforced(self):
        self.client.force_authenticate(user=self.user_no_export)
        resp_q = self.client.get(f"/api/sales/quotations/{self.quotation.id}/export-excel/")
        resp_o = self.client.get(f"/api/orders/orders/{self.order.id}/export-excel/")
        resp_b = self.client.get("/api/orders/orders/export-accounting-excel/")
        # Xuất Excel báo giá tuân thủ chặt theo quyền sales.export_excel (kể cả Admin)
        self.assertEqual(resp_q.status_code, 403)
        # Xuất Excel chi tiết đơn hàng tuân thủ chặt theo quyền orders.export_single_excel (kể cả Admin)
        self.assertEqual(resp_o.status_code, 403)
        # Bảng kê nhiều đơn hàng vẫn khóa theo quyền orders.export_excel
        self.assertEqual(resp_b.status_code, 403)

        # Có quyền orders.export_single_excel nhưng không có orders.export_excel -> xuất đơn lẻ OK, bảng kê 403
        single_perm = Permission.objects.get(code="orders.export_single_excel")
        self.role_no_export.permissions.add(single_perm)
        resp_o_ok = self.client.get(f"/api/orders/orders/{self.order.id}/export-excel/")
        resp_b_still_denied = self.client.get("/api/orders/orders/export-accounting-excel/")
        self.assertEqual(resp_o_ok.status_code, 200)
        self.assertEqual(resp_b_still_denied.status_code, 403)

    def test_simple_portrait_template_and_layout_row_formulas(self):
        portrait_snap = {
            "code": "simple_portrait",
            "layout_style": "modern_navy",
            "layout_config": {
                "paper_orientation": "portrait",
                "theme_color": "#059669",
                "table_style": "classic_border",
                "blocks": [
                    {"id": "h1", "type": "header_logo", "props": {"logoUrl": "{{company_logo}}"}},
                    {"id": "t1", "type": "title", "props": {"title": "BÁO GIÁ ĐƠN GIẢN"}},
                    {"id": "c1", "type": "customer_info", "props": {"columns": 2}},
                    {
                        "id": "p1",
                        "type": "product_table",
                        "props": {
                            "columns": ["stt", "name", "unit", "qty", "price", "total"],
                            "enableProductImage": False,
                        },
                    },
                    {"id": "lr1", "type": "layout_row", "props": {"columns": 2}},
                    {"id": "pay1", "type": "payment_progress", "parentId": "lr1_col_0", "props": {"showPaidAndDebt": True}},
                    {"id": "tot1", "type": "totals", "parentId": "lr1_col_1", "props": {"showSubtotal": True, "showVAT": True, "showWords": True}},
                ],
            },
        }
        q_portrait = Quotation.objects.create(
            company=self.company,
            quotation_number="FT-BG-PORTRAIT",
            customer=self.customer,
            created_by=self.user_acc,
            subtotal=3500000,
            vat_rate=10,
            vat_amount=350000,
            total_amount=3850000,
            payment_terms_schedule=[{"title": "Đợt 1", "percentage": 50}, {"title": "Đợt 2", "percentage": 50}],
            custom_data={"template_snapshot": portrait_snap},
        )
        QuotationItem.objects.create(
            quotation=q_portrait,
            product=self.product,
            item_type="product",
            product_name="Cửa Composite Cao Cấp",
            quantity=1,
            unit_price=3500000,
            line_total=3500000,
            custom_data={"unit": "bộ"},
        )

        self.client.force_authenticate(user=self.user_acc)
        resp = self.client.get(f"/api/sales/quotations/{q_portrait.id}/export-excel/")
        self.assertEqual(resp.status_code, 200)
        wb = openpyxl.load_workbook(io.BytesIO(resp.content), data_only=False)
        ws = wb.active
        self.assertEqual(ws.page_setup.orientation, ws.ORIENTATION_PORTRAIT)
        self.assertEqual(ws.max_column, 6)
        formula_values = [
            cell.value
            for row in ws.iter_rows()
            for cell in row
            if isinstance(cell.value, str) and cell.value.startswith("=")
        ]
        # Verify payment_progress inside lr1_col_0 still receives live formulas referencing totals in lr1_col_1
        self.assertTrue(any("*50/100" in v for v in formula_values))
        self.assertTrue(any(v.startswith("=MAX(0,") for v in formula_values))

    def test_product_image_high_res_and_merged_cell_scaling(self):
        import zipfile

        hi_res_png = _make_png_bytes((30, 60, 120), (600, 800))
        hi_prod = Product.objects.create(
            company=self.company,
            category=self.category,
            sku="DOOR-HIRES",
            name="Cửa Composite Cao Cấp HD",
            unit="bộ",
            price=2650000,
            image=SimpleUploadedFile("door_hires.png", hi_res_png, content_type="image/png"),
        )
        hi_snap = {
            "code": "hires_tpl",
            "layout_style": "modern_navy",
            "layout_config": {
                "paper_orientation": "landscape",
                "blocks": [
                    {"id": "h1", "type": "header_logo", "props": {"logoUrl": "{{company_logo}}"}},
                    {
                        "id": "p1",
                        "type": "product_table",
                        "props": {
                            "columns": [
                                "stt",
                                {"id": "name", "title": "Hình ảnh", "allowImageUpload": True},
                                "dimensions",
                                "note",
                                "unit",
                                "qty",
                                "price",
                                "total",
                            ],
                            "enableProductImage": True,
                            "enableProductName": False,
                            "enableNoteImage": True,
                        },
                    },
                ],
            },
        }
        q_hd = Quotation.objects.create(
            company=self.company,
            quotation_number="FT-BG-HD",
            customer=self.customer,
            created_by=self.user_acc,
            subtotal=7950000,
            total_amount=7950000,
            custom_data={"template_snapshot": hi_snap},
        )
        for _ in range(5):
            QuotationItem.objects.create(
                quotation=q_hd,
                product=hi_prod,
                item_type="product",
                product_name="Cửa Composite Cao Cấp HD",
                height=2200,
                width=900,
                thickness=140,
                quantity=1,
                unit_price=2650000,
                line_total=2650000,
                custom_data={"unit": "bộ"},
            )

        self.client.force_authenticate(user=self.user_acc)
        resp = self.client.get(f"/api/sales/quotations/{q_hd.id}/export-excel/")
        self.assertEqual(resp.status_code, 200)

        wb = openpyxl.load_workbook(io.BytesIO(resp.content))
        ws = wb.active
        # Logo + 1 ảnh sản phẩm cho cả nhóm 5 dòng
        self.assertEqual(len(ws._images), 2)
        prod_xl_img = ws._images[1]
        # Kích thước hiển thị theo EMU phải vừa khít bên trong cột B (width=28 -> ~190px) và cao hơn mức 66px cũ
        disp_w_px = prod_xl_img.anchor.ext.cx / 9525.0
        disp_h_px = prod_xl_img.anchor.ext.cy / 9525.0
        col_b_width = ws.column_dimensions["B"].width
        self.assertLessEqual(disp_w_px, col_b_width * 5.8)
        self.assertGreater(disp_h_px, 140)

        # Kiểm tra file PNG gốc bên trong .xlsx giữ nguyên độ phân giải HD (600x800), không bị nén xuống thumbnail
        with zipfile.ZipFile(io.BytesIO(resp.content), "r") as zf:
            media_files = [n for n in zf.namelist() if n.startswith("xl/media/")]
            self.assertEqual(len(media_files), 2)
            sizes = []
            for mf in media_files:
                with PILImage.open(io.BytesIO(zf.read(mf))) as im:
                    sizes.append(im.size)
            self.assertIn((600, 800), sizes)

