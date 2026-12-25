from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from rest_framework import status
from rest_framework.test import APITestCase

from approvals.models import ApprovalRequest, ApprovalStep
from crm.models import Customer
from orders.models import Order
from users.models import Company, CompanySettings, Permission, Role

User = get_user_model()


class ApprovalQueueAndPaginationTests(APITestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Approval Test Co", workspace_id="APR01")
        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["orders", "approvals"]},
        )
        p_approve, _ = Permission.objects.get_or_create(
            code="orders.approve", defaults={"name": "Approve", "module": "orders"}
        )
        self.role_director = Role.objects.create(company=self.company, name="Giám đốc")
        self.role_director.permissions.add(p_approve)

        self.director = User.objects.create_user(
            username="director_apr",
            email="director_apr@test.com",
            password="Password123!",
            full_name="Director",
            company=self.company,
            role=self.role_director,
            is_company_admin=True,
        )
        self.sale = User.objects.create_user(
            username="sale_apr",
            email="sale_apr@test.com",
            password="Password123!",
            full_name="Sale",
            company=self.company,
        )
        self.customer = Customer.objects.create(company=self.company, name="KH APR", phone="0901112223")
        self.order = Order.objects.create(company=self.company, customer=self.customer, created_by=self.sale, total_amount=100000)
        self.order_ct = ContentType.objects.get_for_model(Order)

        # 1 pending request assigned to director
        req_pending = ApprovalRequest.objects.create(
            company=self.company,
            requester=self.sale,
            content_type=self.order_ct,
            object_id=self.order.id,
            title="Pending Req",
            status=ApprovalRequest.STATUS_PENDING,
        )
        ApprovalStep.objects.create(
            request=req_pending, step_order=1, approver_user=self.director, status=ApprovalStep.STATUS_PENDING
        )

        # 3 historical approved/canceled requests where director was approver
        for idx, st in enumerate(
            [ApprovalRequest.STATUS_APPROVED, ApprovalRequest.STATUS_REJECTED, ApprovalRequest.STATUS_CANCELED], start=1
        ):
            r = ApprovalRequest.objects.create(
                company=self.company,
                requester=self.sale,
                content_type=self.order_ct,
                object_id=self.order.id,
                title=f"History Req {idx}",
                status=st,
            )
            ApprovalStep.objects.create(
                request=r, step_order=1, approver_user=self.director, status=ApprovalStep.STATUS_APPROVED
            )

    def test_to_approve_only_pending_and_all_supports_pagination(self):
        self.client.force_authenticate(self.director)

        res_pending = self.client.get("/api/approvals/requests/?mode=to_approve")
        self.assertEqual(res_pending.status_code, status.HTTP_200_OK)
        self.assertEqual(res_pending.data["count"], 1)
        self.assertEqual(res_pending.data["results"][0]["title"], "Pending Req")

        res_p1 = self.client.get("/api/approvals/requests/?mode=all&page=1&page_size=2")
        self.assertEqual(res_p1.status_code, status.HTTP_200_OK)
        self.assertEqual(res_p1.data["count"], 4)
        self.assertEqual(len(res_p1.data["results"]), 2)

        res_p2 = self.client.get("/api/approvals/requests/?mode=all&page=2&page_size=2")
        self.assertEqual(res_p2.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res_p2.data["results"]), 2)


class DelegateApprovalToggleTests(APITestCase):
    def setUp(self):
        from sales.models import Quotation

        self.company = Company.objects.create(
            name="Delegate Toggle Co",
            workspace_id="DLG01",
            tax_code="DLG_TAX_01",
        )
        self.settings, _ = CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={
                "active_modules": ["crm", "sales", "orders", "approvals"],
                "allow_delegate_approval": True,
            },
        )
        for mod, code in (
            ("orders", "orders.view"),
            ("orders", "orders.view_all"),
            ("orders", "orders.approve"),
            ("orders", "orders.release_fulfillment"),
            ("sales", "sales.view"),
            ("sales", "sales.view_all"),
            ("sales", "sales.approve"),
        ):
            Permission.objects.get_or_create(code=code, defaults={"name": code, "module": mod})

        self.role_mgr = Role.objects.create(company=self.company, name="Ban Giám Đốc")
        self.role_mgr.permissions.set(
            Permission.objects.filter(
                code__in=[
                    "orders.view",
                    "orders.view_all",
                    "orders.approve",
                    "orders.release_fulfillment",
                    "sales.view",
                    "sales.view_all",
                    "sales.approve",
                ]
            )
        )
        self.director_a = User.objects.create_user(
            username="dir_a",
            email="dir_a@test.com",
            password="Password123!",
            full_name="Nguyễn Anh Tuấn",
            company=self.company,
            role=self.role_mgr,
        )
        self.director_b = User.objects.create_user(
            username="dir_b",
            email="dir_b@test.com",
            password="Password123!",
            full_name="Lê Đình Tuyền",
            company=self.company,
            role=self.role_mgr,
        )
        self.customer = Customer.objects.create(company=self.company, name="KH Toggle", phone="0901234568")

        self.order = Order.objects.create(
            company=self.company,
            order_number="DH-DLG-01",
            customer=self.customer,
            created_by=self.director_a,
            status=Order.STATUS_PENDING,
            total_amount=500000,
        )
        self.order_ct = ContentType.objects.get_for_model(Order)
        self.order_req = ApprovalRequest.objects.create(
            company=self.company,
            requester=self.director_a,
            content_type=self.order_ct,
            object_id=self.order.id,
            title="Phê duyệt Đơn hàng DH-DLG-01",
            status=ApprovalRequest.STATUS_PENDING,
        )
        self.order_step = ApprovalStep.objects.create(
            request=self.order_req,
            step_order=1,
            approver_user=self.director_a,
            status=ApprovalStep.STATUS_PENDING,
        )

        self.quotation = Quotation.objects.create(
            company=self.company,
            quotation_number="BG-DLG-01",
            customer=self.customer,
            created_by=self.director_a,
            status=Quotation.STATUS_PENDING_APPROVAL,
        )
        self.quote_ct = ContentType.objects.get_for_model(Quotation)
        self.quote_req = ApprovalRequest.objects.create(
            company=self.company,
            requester=self.director_a,
            content_type=self.quote_ct,
            object_id=self.quotation.id,
            title="Phê duyệt Báo giá BG-DLG-01",
            status=ApprovalRequest.STATUS_PENDING,
        )
        self.quote_step = ApprovalStep.objects.create(
            request=self.quote_req,
            step_order=1,
            approver_user=self.director_a,
            status=ApprovalStep.STATUS_PENDING,
        )

    def test_strict_mode_blocks_non_assigned_approver_and_hides_from_to_approve(self):
        self.settings.allow_delegate_approval = False
        self.settings.save(update_fields=["allow_delegate_approval"])
        self.client.force_authenticate(self.director_b)

        # Tab "Cần tôi duyệt" không hiện yêu cầu chỉ định cho director_a
        to_approve = self.client.get("/api/approvals/requests/?mode=to_approve")
        self.assertEqual(to_approve.status_code, status.HTTP_200_OK)
        self.assertEqual(to_approve.data["count"], 0)

        # Gọi duyệt trực tiếp trên Order / Quotation / ApprovalStep đều bị chặn 403 rõ ràng
        r_order = self.client.post(f"/api/orders/orders/{self.order.id}/approve/", {}, format="json")
        self.assertEqual(r_order.status_code, status.HTTP_403_FORBIDDEN)
        self.assertIn("Nguyễn Anh Tuấn", r_order.data["detail"])

        r_quote = self.client.post(f"/api/sales/quotations/{self.quotation.id}/quick-approve/", {}, format="json")
        self.assertEqual(r_quote.status_code, status.HTTP_403_FORBIDDEN)
        self.assertIn("Nguyễn Anh Tuấn", r_quote.data["detail"])

        r_step = self.client.post(
            f"/api/approvals/requests/{self.order_req.id}/approve-step/",
            {"step_id": self.order_step.id},
            format="json",
        )
        self.assertEqual(r_step.status_code, status.HTTP_403_FORBIDDEN)

        # Đúng người được chỉ định (director_a) vẫn duyệt được bình thường
        self.client.force_authenticate(self.director_a)
        ok_quote = self.client.post(f"/api/sales/quotations/{self.quotation.id}/quick-approve/", {}, format="json")
        self.assertEqual(ok_quote.status_code, status.HTTP_200_OK)

    def test_delegate_mode_enabled_shows_in_to_approve_and_allows_cross_approval(self):
        self.settings.allow_delegate_approval = True
        self.settings.save(update_fields=["allow_delegate_approval"])
        self.client.force_authenticate(self.director_b)

        # Kiểu B: tab "Cần tôi duyệt" thấy cả Đơn hàng và Báo giá gán cho director_a
        to_approve = self.client.get("/api/approvals/requests/?mode=to_approve")
        self.assertEqual(to_approve.status_code, status.HTTP_200_OK)
        self.assertEqual(to_approve.data["count"], 2)

        # Duyệt hộ Báo giá qua quick-approve
        r_quote = self.client.post(f"/api/sales/quotations/{self.quotation.id}/quick-approve/", {}, format="json")
        self.assertEqual(r_quote.status_code, status.HTTP_200_OK)
        self.quote_req.refresh_from_db()
        self.assertEqual(self.quote_req.status, ApprovalRequest.STATUS_APPROVED)

        # Duyệt hộ Đơn hàng qua ApprovalStep trong module Phê duyệt
        r_step = self.client.post(
            f"/api/approvals/requests/{self.order_req.id}/approve-step/",
            {"step_id": self.order_step.id},
            format="json",
        )
        self.assertEqual(r_step.status_code, status.HTTP_200_OK)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_APPROVED)

