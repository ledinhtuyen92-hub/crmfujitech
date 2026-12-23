from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from rest_framework import status
from rest_framework.test import APITestCase

from approvals.models import ApprovalRequest, ApprovalStep
from crm.models import Customer
from inventory.models import InventoryTransaction, Product, ProductCategory
from notifications.models import Notification
from orders.models import Order, OrderItem
from orders.signals import check_and_trigger_mo_gate
from production.models import Factory, ProductionOrder
from users.models import Company, CompanySettings, Permission, Role

User = get_user_model()


class OrderFulfillmentReleaseTests(APITestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Fujitech Release Co", workspace_id="FJR01")
        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["orders", "inventory", "production", "approvals"]},
        )
        self.factory = Factory.objects.create(company=self.company, name="Nhà máy V-Đ")

        self.p_view, _ = Permission.objects.get_or_create(code="orders.view", defaults={"name": "View", "module": "orders"})
        self.p_edit, _ = Permission.objects.get_or_create(code="orders.edit", defaults={"name": "Edit", "module": "orders"})
        self.p_view_all, _ = Permission.objects.get_or_create(code="orders.view_all", defaults={"name": "View All", "module": "orders"})
        self.p_req_appr, _ = Permission.objects.get_or_create(code="orders.require_approval", defaults={"name": "Req Approval", "module": "orders"})
        self.p_approve, _ = Permission.objects.get_or_create(code="orders.approve", defaults={"name": "Approve", "module": "orders"})
        self.p_release, _ = Permission.objects.get_or_create(code="orders.release_fulfillment", defaults={"name": "Release", "module": "orders"})

        self.role_sale = Role.objects.create(company=self.company, name="Sale")
        self.role_sale.permissions.add(self.p_view, self.p_edit, self.p_req_appr)

        self.role_coord = Role.objects.create(company=self.company, name="Điều phối SX")
        self.role_coord.permissions.add(self.p_view, self.p_view_all, self.p_release)

        self.role_director = Role.objects.create(company=self.company, name="Ban Giám Đốc")
        self.role_director.permissions.add(self.p_view, self.p_view_all, self.p_approve, self.p_release)

        self.sale = User.objects.create_user(
            username="sale_release",
            email="sale_release@test.com",
            password="Password123!",
            full_name="Nguyễn Sale",
            company=self.company,
            role=self.role_sale,
        )
        self.coordinator = User.objects.create_user(
            username="coord_release",
            email="coord_release@test.com",
            password="Password123!",
            full_name="Trần Điều Phối",
            company=self.company,
            role=self.role_coord,
        )
        self.director = User.objects.create_user(
            username="dir_release",
            email="dir_release@test.com",
            password="Password123!",
            full_name="Lê Giám Đốc",
            company=self.company,
            role=self.role_director,
            is_company_admin=True,
        )

        self.cat_door = ProductCategory.objects.create(
            company=self.company,
            name="Cửa Composite",
            is_inventory_tracked=True,
            is_sales_target=True,
        )
        self.cat_acc = ProductCategory.objects.create(
            company=self.company,
            name="Phụ kiện",
            is_inventory_tracked=True,
            is_sales_target=False,
        )
        self.door_prod = Product.objects.create(
            company=self.company,
            category=self.cat_door,
            name="Cửa Composite Luxury",
            sku="DOOR-001",
            price=Decimal("4500000"),
            product_type="product",
        )
        self.lock_prod = Product.objects.create(
            company=self.company,
            category=self.cat_acc,
            name="Khóa FT-102",
            sku="LOCK-102",
            price=Decimal("0"),
            product_type="product",
        )
        self.customer = Customer.objects.create(company=self.company, name="Anh Vũ Ba Duy")

        self.order = Order.objects.create(
            company=self.company,
            customer=self.customer,
            created_by=self.sale,
            factory=self.factory,
            order_number="FT-DH-REL-001",
            status=Order.STATUS_PENDING,
            financial_status=Order.FIN_STATUS_DEPOSIT_PAID,
            subtotal=Decimal("4500000"),
            total_amount=Decimal("4500000"),
        )
        self.door_item = OrderItem.objects.create(
            order=self.order,
            product=self.door_prod,
            item_type=OrderItem.ITEM_TYPE_PRODUCT,
            product_name="Cửa Composite Luxury",
            unit_price=Decimal("4500000"),
            width=Decimal("0"),
            height=Decimal("0"),
            thickness=Decimal("0"),
            quantity=1,
            line_total=Decimal("4500000"),
            custom_data={"symbol": "Cửa 1", "unit": "bộ"},
        )
        # Phụ kiện & dịch vụ không được tính là thiếu kích thước
        self.acc_item = OrderItem.objects.create(
            order=self.order,
            product=self.lock_prod,
            item_type=OrderItem.ITEM_TYPE_PRODUCT,
            product_name="Khóa FT-102",
            unit_price=Decimal("0"),
            width=Decimal("0"),
            height=Decimal("0"),
            quantity=1,
            line_total=Decimal("0"),
            custom_data={"is_custom_size": True},
        )

    def test_missing_dimensions_detection_excludes_accessories(self):
        missing = self.order.missing_dimensions_items
        self.assertEqual(len(missing), 1)
        self.assertEqual(missing[0]["id"], self.door_item.id)
        self.assertIn("Cửa 1", missing[0]["label"])

        self.door_item.height = Decimal("2200")
        self.door_item.width = Decimal("900")
        self.door_item.save()
        self.assertEqual(self.order.missing_dimensions_items, [])
        self.assertFalse(self.order.has_missing_dimensions)

    @patch("notifications.webpush.send_web_push_to_users")
    def test_approve_hold_counts_revenue_without_triggering_inventory_or_production_then_safe_edit_and_release(self, _mock_push):
        # 1. Giám đốc duyệt với release_fulfillment=False (chỉ xác nhận đơn & tính doanh số)
        self.client.force_authenticate(user=self.director)
        res_appr = self.client.post(
            f"/api/orders/orders/{self.order.id}/approve/",
            {"release_fulfillment": False},
            format="json",
        )
        self.assertEqual(res_appr.status_code, status.HTTP_200_OK)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_APPROVED)
        self.assertFalse(self.order.is_fulfillment_released)
        self.assertFalse(res_appr.data["needs_export_request"])

        # Kiểm tra chưa hề sinh Xuất kho & Sản xuất dù đơn đã deposit_paid
        self.assertEqual(InventoryTransaction.objects.filter(reference_order=self.order).count(), 0)
        self.assertEqual(ProductionOrder.objects.filter(order=self.order).count(), 0)

        # Kiểm tra Doanh số trên list stats vẫn tính đơn đã duyệt này
        res_list = self.client.get("/api/orders/orders/")
        self.assertEqual(res_list.status_code, status.HTTP_200_OK)
        self.assertEqual(float(res_list.data["stats"]["total_revenue"]), 4500000.0)
        self.assertEqual(res_list.data["stats"]["total_pending_release"], 1)

        # Kể cả khi check_and_trigger_mo_gate chạy lại (VD: thu tiền đợt 2), vẫn giữ cổng đóng
        check_and_trigger_mo_gate(self.order)
        self.assertEqual(InventoryTransaction.objects.filter(reference_order=self.order).count(), 0)
        self.assertEqual(ProductionOrder.objects.filter(order=self.order).count(), 0)

        # 2. Sale bổ sung kích thước Cao/Rộng/Dày (không đổi giá trị tiền/SL) -> Giữ nguyên status APPROVED
        self.client.force_authenticate(user=self.sale)
        safe_payload = {
            "customer": self.customer.id,
            "subtotal": "4500000",
            "discount_total": "0",
            "shipping_fee": "0",
            "installation_fee": "0",
            "total_amount": "4500000",
            "edit_reason": "Bổ sung số đo thực tế tại công trình",
            "items": [
                {
                    "product": self.door_prod.id,
                    "item_type": "product",
                    "product_name": "Cửa Composite Luxury",
                    "unit_price": 4500000,
                    "width": 900,
                    "height": 2200,
                    "thickness": 155,
                    "quantity": 1,
                    "discount_percent": 0,
                    "custom_data": {"symbol": "Cửa 1", "unit": "bộ"},
                },
                {
                    "product": self.lock_prod.id,
                    "item_type": "product",
                    "product_name": "Khóa FT-102",
                    "unit_price": 0,
                    "width": 0,
                    "height": 0,
                    "thickness": 0,
                    "quantity": 1,
                    "discount_percent": 0,
                    "custom_data": {"is_custom_size": True},
                },
            ],
        }
        res_safe = self.client.patch(f"/api/orders/orders/{self.order.id}/", safe_payload, format="json")
        self.assertEqual(res_safe.status_code, status.HTTP_200_OK)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_APPROVED)
        self.assertFalse(self.order.is_fulfillment_released)
        self.assertEqual(self.order.missing_dimensions_items, [])
        self.assertEqual(ApprovalRequest.objects.count(), 0)
        self.assertTrue(
            Notification.objects.filter(recipient=self.director, title__icontains="đã cập nhật thông số").exists()
        )

        # 3. Sale không được quyền tự bấm release_fulfillment -> 403
        res_forbidden = self.client.post(f"/api/orders/orders/{self.order.id}/release_fulfillment/", {}, format="json")
        self.assertEqual(res_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # 4. Điều phối SX / Giám đốc bấm release_fulfillment -> Sinh Xuất kho + Lệnh SX ngay!
        self.client.force_authenticate(user=self.coordinator)
        res_rel = self.client.post(f"/api/orders/orders/{self.order.id}/release_fulfillment/", {}, format="json")
        self.assertEqual(res_rel.status_code, status.HTTP_200_OK)
        self.order.refresh_from_db()
        self.assertTrue(self.order.is_fulfillment_released)
        self.assertEqual(self.order.fulfillment_released_by_id, self.coordinator.id)
        self.assertTrue(InventoryTransaction.objects.filter(reference_order=self.order, type=InventoryTransaction.TYPE_EXPORT).exists())
        self.assertTrue(ProductionOrder.objects.filter(order=self.order).exists())

    @patch("notifications.webpush.send_web_push_to_users")
    def test_price_change_on_held_order_still_requires_reapproval(self, _mock_push):
        self.order.approve(approved_by_user=self.director, release_fulfillment=False)
        self.client.force_authenticate(user=self.sale)
        res = self.client.patch(
            f"/api/orders/orders/{self.order.id}/",
            {
                "customer": self.customer.id,
                "total_amount": "5200000",
                "edit_reason": "Khách đổi loại cửa đắt hơn",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_PENDING)
        ct = ContentType.objects.get_for_model(Order)
        self.assertTrue(ApprovalRequest.objects.filter(content_type=ct, object_id=self.order.id, status=ApprovalRequest.STATUS_PENDING).exists())

    @patch("notifications.webpush.send_web_push_to_users")
    def test_approval_center_approve_step_supports_release_fulfillment_false(self, _mock_push):
        ct = ContentType.objects.get_for_model(Order)
        req = ApprovalRequest.objects.create(
            company=self.company,
            content_type=ct,
            object_id=self.order.id,
            requester=self.sale,
            title=f"Phê duyệt Đơn hàng {self.order.order_number}",
            status=ApprovalRequest.STATUS_PENDING,
        )
        step = ApprovalStep.objects.create(request=req, step_order=1, status=ApprovalStep.STATUS_PENDING)

        self.client.force_authenticate(user=self.director)
        res = self.client.post(
            f"/api/approvals/requests/{req.id}/approve-step/",
            {"step_id": step.id, "release_fulfillment": False, "comment": "Chờ đo kích thước"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_APPROVED)
        self.assertFalse(self.order.is_fulfillment_released)
        self.assertEqual(InventoryTransaction.objects.filter(reference_order=self.order).count(), 0)
        self.assertEqual(ProductionOrder.objects.filter(order=self.order).count(), 0)

    @patch("notifications.webpush.send_web_push_to_users")
    def test_company_admin_without_release_permission_in_role_is_strictly_blocked(self, _mock_push):
        """
        Admin (is_company_admin=True) cũng KHÔNG ngoại lệ: nếu Role chỉ bật orders.approve
        mà TẮT orders.release_fulfillment thì bị chặn 403 khi phát lệnh SX/XK.
        """
        role_approve_only = Role.objects.create(company=self.company, name="Duyệt chỉ doanh số")
        role_approve_only.permissions.add(self.p_view, self.p_view_all, self.p_approve)
        admin_no_rel = User.objects.create_user(
            username="admin_no_rel",
            email="admin_no_rel@test.com",
            password="Password123!",
            full_name="Admin Không Phát Lệnh",
            company=self.company,
            role=role_approve_only,
            is_company_admin=True,
        )
        self.client.force_authenticate(user=admin_no_rel)

        # 1. Không được approve kèm release_fulfillment=True
        res_block_appr = self.client.post(
            f"/api/orders/orders/{self.order.id}/approve/",
            {"release_fulfillment": True},
            format="json",
        )
        self.assertEqual(res_block_appr.status_code, status.HTTP_403_FORBIDDEN)

        # 2. Được phép approve với release_fulfillment=False (chỉ tính doanh số)
        res_ok = self.client.post(
            f"/api/orders/orders/{self.order.id}/approve/",
            {"release_fulfillment": False},
            format="json",
        )
        self.assertEqual(res_ok.status_code, status.HTTP_200_OK)

        # 3. Không được bấm release_fulfillment khi Role đã tắt quyền
        res_block_rel = self.client.post(
            f"/api/orders/orders/{self.order.id}/release_fulfillment/",
            {},
            format="json",
        )
        self.assertEqual(res_block_rel.status_code, status.HTTP_403_FORBIDDEN)

