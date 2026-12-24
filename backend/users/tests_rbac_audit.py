from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from crm.models import Customer
from orders.models import Order
from sales.models import Quotation
from users.models import Company, CompanySettings, Permission, Role
from zalo_integration.models import SocialLead, ZaloOaConfig

User = get_user_model()


class RbacAuditFixesTests(APITestCase):
    def setUp(self):
        self.company = Company.objects.create(name="RBAC Test Co", workspace_id="RBAC01")
        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={
                "active_modules": [
                    "crm", "sales", "orders", "finance", "zalo", "facebook",
                    "inventory", "production", "delivery", "warranty", "ai_agent", "chat", "approvals"
                ]
            },
        )

        # Tạo permissions cần thiết
        codes = [
            ("dashboard.view", "dashboard"),
            ("dashboard.view_revenue", "dashboard"),
            ("crm.view", "crm"),
            ("crm.export", "crm"),
            ("sales.view", "sales"),
            ("sales.view_all", "sales"),
            ("sales.create", "sales"),
            ("sales.edit", "sales"),
            ("sales.approve", "sales"),
            ("sales.require_approval", "sales"),
            ("orders.view", "orders"),
            ("orders.create", "orders"),
            ("orders.edit", "orders"),
            ("orders.delete", "orders"),
            ("orders.approve", "orders"),
            ("finance.create_receipt", "finance"),
            ("finance.delete", "finance"),
            ("finance.request_credit", "finance"),
            ("zalo.view", "zalo"),
            ("zalo.chat", "zalo"),
            ("zalo.create_customer", "zalo"),
            ("zalo.assign", "zalo"),
            ("ai_agent.sync_pricing", "ai_agent"),
            ("chat.view", "chat"),
            ("settings.users", "settings"),
            ("settings.roles", "settings"),
        ]
        self.perms = {}
        for code, mod in codes:
            p, _ = Permission.objects.get_or_create(code=code, defaults={"name": code, "module": mod})
            self.perms[code] = p

        # Admin công ty với role rỗng (để xác minh is_company_admin không bypass quyền nghiệp vụ)
        self.empty_role = Role.objects.create(company=self.company, name="Empty Role")
        self.company_admin_no_perms = User.objects.create_user(
            username="admin_noperms",
            email="admin_noperms@test.com",
            password="Password123!",
            full_name="Admin No Perms",
            company=self.company,
            role=self.empty_role,
            is_company_admin=True,
        )

        self.customer = Customer.objects.create(
            company=self.company, name="Khách Test", phone="0901234567"
        )

    def _make_user(self, username, perm_codes, is_company_admin=False):
        role = Role.objects.create(company=self.company, name=f"Role_{username}")
        for c in perm_codes:
            role.permissions.add(self.perms[c])
        return User.objects.create_user(
            username=username,
            email=f"{username}@test.com",
            password="Password123!",
            full_name=username,
            company=self.company,
            role=role,
            is_company_admin=is_company_admin,
        )

    def test_sales_quick_approve_and_require_approval(self):
        approver = self._make_user("quote_approver", ["sales.view", "sales.view_all", "sales.approve"])
        sale = self._make_user("quote_sale", ["sales.view", "sales.create", "sales.edit", "sales.require_approval"])

        # Sale bị require_approval tạo báo giá gửi trực tiếp -> ép về draft
        self.client.force_authenticate(sale)
        res_create = self.client.post(
            "/api/sales/quotations/",
            {"customer": self.customer.id, "status": "sent", "total_amount": "1000000"},
            format="json",
        )
        self.assertEqual(res_create.status_code, status.HTTP_201_CREATED, res_create.data)
        q_id = res_create.data["id"]
        self.assertEqual(res_create.data["status"], "draft")

        # Sale đổi draft -> sent qua PATCH bị chặn
        res_patch = self.client.patch(f"/api/sales/quotations/{q_id}/", {"status": "sent"}, format="json")
        self.assertEqual(res_patch.status_code, status.HTTP_400_BAD_REQUEST)

        # Đưa sang pending_approval để approver duyệt nhanh (trước đây crash AttributeError)
        Quotation.objects.filter(id=q_id).update(status=Quotation.STATUS_PENDING_APPROVAL)

        # Admin công ty không có sales.approve bị chặn 403
        self.client.force_authenticate(self.company_admin_no_perms)
        res_admin_deny = self.client.post(f"/api/sales/quotations/{q_id}/quick-approve/")
        self.assertEqual(res_admin_deny.status_code, status.HTTP_403_FORBIDDEN)

        # Approver duyệt nhanh thành công
        self.client.force_authenticate(approver)
        res_ok = self.client.post(f"/api/sales/quotations/{q_id}/quick-approve/")
        self.assertEqual(res_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(Quotation.objects.get(id=q_id).status, Quotation.STATUS_APPROVED)

    def test_orders_create_does_not_grant_edit_or_delete(self):
        creator = self._make_user("order_creator", ["orders.view", "orders.create"])
        order = Order.objects.create(
            company=self.company, customer=self.customer, created_by=creator, total_amount=500000
        )
        self.client.force_authenticate(creator)
        self.assertEqual(
            self.client.patch(f"/api/orders/orders/{order.id}/", {"notes": "test"}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.delete(f"/api/orders/orders/{order.id}/").status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_zalo_granular_permissions_and_admin_no_bypass(self):
        oa = ZaloOaConfig.objects.create(company=self.company, oa_name="OA Test", oa_id="oa_123")
        lead = SocialLead.objects.create(company=self.company, oa_config=oa, social_id="u_123", display_name="Zalo Guest")
        viewer = self._make_user("zalo_viewer", ["zalo.view"])

        self.client.force_authenticate(viewer)
        self.assertEqual(
            self.client.post(f"/api/zalo/social-leads/{lead.id}/send-message/", {"text": "hi"}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post(f"/api/zalo/social-leads/{lead.id}/convert/", {"phone_number": "0909000111"}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post(f"/api/zalo/social-leads/{lead.id}/assign/", {"assigned_to": viewer.id}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Admin không có zalo.view cũng bị chặn
        self.client.force_authenticate(self.company_admin_no_perms)
        self.assertEqual(self.client.get("/api/zalo/social-leads/").status_code, status.HTTP_403_FORBIDDEN)

    def test_finance_crm_dashboard_chat_ai_and_settings_permissions(self):
        no_perm = self._make_user("plain_user", [])
        self.client.force_authenticate(no_perm)
        self.assertEqual(self.client.get("/api/finance/receipts/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/crm/customers/export-csv/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/dashboard/summary/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/chat/conversations/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/ai_agents/pricing/").status_code, status.HTTP_403_FORBIDDEN)

        # is_company_admin không có quyền nghiệp vụ vẫn bị chặn ở Dashboard/Finance/CRM
        self.client.force_authenticate(self.company_admin_no_perms)
        self.assertEqual(self.client.get("/api/dashboard/summary/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/crm/customers/export-csv/").status_code, status.HTTP_403_FORBIDDEN)
        # Nhưng is_company_admin vẫn tự động giữ quyền nhóm settings.*
        self.assertEqual(self.client.get("/api/users/permissions/").status_code, status.HTTP_200_OK)

        # Nhân viên thường có settings.users & settings.roles truy cập được
        hr_user = self._make_user("hr_manager", ["settings.users", "settings.roles"])
        self.client.force_authenticate(hr_user)
        self.assertEqual(self.client.get("/api/users/permissions/").status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/users/roles/").status_code, status.HTTP_200_OK)

        # request_credit_approval phải kiểm tra finance.request_credit
        order_viewer = self._make_user("order_viewer", ["orders.view"])
        order = Order.objects.create(company=self.company, customer=self.customer, total_amount=100000)
        self.client.force_authenticate(order_viewer)
        self.assertEqual(
            self.client.post(f"/api/orders/orders/{order.id}/request_credit_approval/", {}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

