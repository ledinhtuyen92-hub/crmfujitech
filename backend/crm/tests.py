from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from crm.models import CustomerTag
from users.models import Company, CompanySettings, Department, Permission, Role

User = get_user_model()


class CustomerTagViewSetTests(APITestCase):
    def setUp(self):
        self.company_a = Company.objects.create(name="CRM Tag Co A", workspace_id="TAGA1", tax_code="TAG_TAX_A")
        self.company_b = Company.objects.create(name="CRM Tag Co B", workspace_id="TAGB1", tax_code="TAG_TAX_B")
        CompanySettings.objects.update_or_create(
            company=self.company_a,
            defaults={"active_modules": ["crm"]},
        )
        CompanySettings.objects.update_or_create(
            company=self.company_b,
            defaults={"active_modules": ["crm"]},
        )

        self.perm_manage_tags, _ = Permission.objects.get_or_create(
            code="crm.manage_tags",
            defaults={"name": "Quản lý tag khách hàng", "module": "crm"},
        )
        self.perm_manage_users, _ = Permission.objects.get_or_create(
            code="settings.users",
            defaults={"name": "Quản lý nhân sự", "module": "settings"},
        )

        self.role_manager = Role.objects.create(company=self.company_a, name="Manager")
        self.role_manager.permissions.add(self.perm_manage_tags, self.perm_manage_users)

        self.role_staff = Role.objects.create(company=self.company_a, name="Staff")

        self.user_a = User.objects.create_user(
            username="tag_manager_a",
            email="tag_manager_a@test.com",
            password="Password123!",
            company=self.company_a,
            role=self.role_manager,
        )
        self.user_no_perm = User.objects.create_user(
            username="tag_staff_a",
            email="tag_staff_a@test.com",
            password="Password123!",
            company=self.company_a,
            role=self.role_staff,
        )
        self.role_manager_b = Role.objects.create(company=self.company_b, name="Manager B")
        self.role_manager_b.permissions.add(self.perm_manage_tags)
        self.user_b = User.objects.create_user(
            username="tag_manager_b",
            email="tag_manager_b@test.com",
            password="Password123!",
            company=self.company_b,
            role=self.role_manager_b,
        )

    def test_create_update_delete_and_list_customer_tags(self):
        self.client.force_authenticate(user=self.user_a)

        res = self.client.post(
            "/api/crm/tags/",
            {"name": "  Khách VIP  ", "color": "#006604"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED, res.data)
        self.assertEqual(res.data["name"], "Khách VIP")
        self.assertEqual(res.data["color"], "#006604")
        tag_id = res.data["id"]

        list_res = self.client.get("/api/crm/tags/")
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertIsInstance(list_res.data, list)
        self.assertEqual(len(list_res.data), 1)

        patch_res = self.client.patch(
            f"/api/crm/tags/{tag_id}/",
            {"name": "VIP Priority", "color": "#ff0000"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK, patch_res.data)
        self.assertEqual(patch_res.data["name"], "VIP Priority")

        del_res = self.client.delete(f"/api/crm/tags/{tag_id}/")
        self.assertEqual(del_res.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(CustomerTag.objects.filter(id=tag_id).exists())

    def test_duplicate_and_blank_tag_validation_and_tenant_isolation(self):
        self.client.force_authenticate(user=self.user_a)
        CustomerTag.objects.create(company=self.company_a, name="Khách VIP", color="#112233")

        dup_res = self.client.post(
            "/api/crm/tags/",
            {"name": "khách vip", "color": "#006604"},
            format="json",
        )
        self.assertEqual(dup_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("name", dup_res.data)

        blank_res = self.client.post(
            "/api/crm/tags/",
            {"name": "   ", "color": "#006604"},
            format="json",
        )
        self.assertEqual(blank_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("name", blank_res.data)

        # Công ty B vẫn tạo được tag trùng tên và không nhìn thấy tag của công ty A
        self.client.force_authenticate(user=self.user_b)
        other_co_res = self.client.post(
            "/api/crm/tags/",
            {"name": "Khách VIP", "color": "#006604"},
            format="json",
        )
        self.assertEqual(other_co_res.status_code, status.HTTP_201_CREATED, other_co_res.data)
        list_b = self.client.get("/api/crm/tags/")
        self.assertEqual(len(list_b.data), 1)
        self.assertEqual(list_b.data[0]["id"], other_co_res.data["id"])

    def test_requires_manage_tags_permission(self):
        self.client.force_authenticate(user=self.user_no_perm)
        res = self.client.post(
            "/api/crm/tags/",
            {"name": "Blocked Tag", "color": "#006604"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_creation_inherits_department_auto_assign_target(self):
        dept = Department.objects.create(
            company=self.company_a,
            name="Sale Auto",
            is_auto_assign_target=True,
        )
        self.client.force_authenticate(user=self.user_a)
        res = self.client.post(
            "/api/users/users/",
            {
                "username": "new_sale_auto",
                "email": "new_sale_auto@test.com",
                "password": "StrongPassword123!",
                "full_name": "Sale Auto",
                "department": dept.id,
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED, res.data)
        self.assertTrue(res.data["is_auto_assign_target"])

