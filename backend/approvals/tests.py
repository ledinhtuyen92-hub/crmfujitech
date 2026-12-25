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

