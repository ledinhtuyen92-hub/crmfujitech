from datetime import timedelta
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from notifications.models import Notification
from users.models import Company, CompanySettings, Permission, Role
from zalo_integration.models import ZaloOaConfig, ZaloTokenRefreshLog
from zalo_integration.services import refresh_zalo_access_token
from zalo_integration.tasks import refresh_all_zalo_tokens

User = get_user_model()


class ZaloTokenRefreshHardeningTests(APITestCase):
    def setUp(self):
        self.company = Company.objects.create(
            name="Zalo Test Co",
            workspace_id="ZALO1",
            tax_code="ZALO_TAX_1",
        )
        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["zalo"]},
        )
        self.perm_zalo_config, _ = Permission.objects.get_or_create(
            code="zalo.config",
            defaults={"name": "Cấu hình Zalo OA", "module": "zalo"},
        )
        self.role_admin = Role.objects.create(company=self.company, name="Zalo Admin")
        self.role_admin.permissions.add(self.perm_zalo_config)
        self.user = User.objects.create_user(
            username="zalo_admin",
            email="zalo_admin@test.com",
            password="Password123!",
            company=self.company,
            role=self.role_admin,
            is_superuser=True,
        )
        self.oa = ZaloOaConfig.objects.create(
            company=self.company,
            oa_name="Fujitech Test OA",
            use_system_config=False,
            app_id="1234567890",
            secret_key="secret_abc",
            access_token="old_access",
            refresh_token="single_use_refresh_1",
            token_expires_at=timezone.now() + timedelta(hours=2),
            is_active=True,
        )

    def test_is_token_near_expiry_triggers_within_6_hours(self):
        self.oa.token_expires_at = timezone.now() + timedelta(hours=5)
        self.assertTrue(self.oa.is_token_near_expiry)

        self.oa.token_expires_at = timezone.now() + timedelta(hours=8)
        self.assertFalse(self.oa.is_token_near_expiry)

    def test_double_check_skips_second_api_call_when_already_refreshed(self):
        # Giả lập token đã được tiến trình khác gia hạn còn 20h
        self.oa.token_expires_at = timezone.now() + timedelta(hours=20)
        self.oa.save(update_fields=["token_expires_at"])

        with patch("zalo_integration.services.requests.post") as mock_post:
            ok = refresh_zalo_access_token(self.oa, trigger="auto")

        self.assertTrue(ok)
        mock_post.assert_not_called()

    @override_settings(ZALO_AUTO_REFRESH_ENABLED=True)
    def test_fatal_14014_sets_needs_reauth_and_stops_hourly_spam(self):
        fake_resp = MagicMock()
        fake_resp.json.return_value = {
            "error": -14014,
            "error_name": "Invalid refresh token.",
        }
        fake_resp.raise_for_status.return_value = None

        with patch("zalo_integration.services.requests.post", return_value=fake_resp) as mock_post:
            res1 = refresh_all_zalo_tokens()
            res2 = refresh_all_zalo_tokens()

        # Lần 1 gọi Zalo và đánh dấu needs_reauth=True + gửi 1 thông báo; lần 2 bỏ qua hoàn toàn
        self.assertEqual(mock_post.call_count, 1)
        self.assertEqual(res1["failed"], 1)
        self.assertEqual(res2["total_configs"], 0)
        self.oa.refresh_from_db()
        self.assertTrue(self.oa.needs_reauth)
        self.assertIn("-14014", self.oa.last_refresh_error)
        self.assertEqual(Notification.objects.filter(recipient=self.user).count(), 1)
        self.assertEqual(ZaloTokenRefreshLog.objects.filter(oa_config=self.oa).count(), 1)

    @override_settings(ZALO_AUTO_REFRESH_ENABLED=False)
    def test_auto_refresh_disabled_on_localhost_dev(self):
        with patch("zalo_integration.services.requests.post") as mock_post:
            res = refresh_all_zalo_tokens()

        mock_post.assert_not_called()
        self.assertTrue(res.get("skipped_env"))

    def test_clear_token_logs_endpoint(self):
        ZaloTokenRefreshLog.objects.create(
            oa_config=self.oa,
            status="failed",
            trigger="auto",
            error_message="Zalo error=-14014: Invalid refresh token.",
        )
        ZaloTokenRefreshLog.objects.create(
            oa_config=self.oa,
            status="success",
            trigger="manual",
        )
        self.client.force_authenticate(user=self.user)

        list_res = self.client.get(f"/api/zalo/config/{self.oa.id}/token-logs/")
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_res.data), 2)

        del_res = self.client.delete(f"/api/zalo/config/{self.oa.id}/token-logs/")
        self.assertEqual(del_res.status_code, status.HTTP_200_OK)
        self.assertEqual(del_res.data["deleted_count"], 2)
        self.assertEqual(ZaloTokenRefreshLog.objects.filter(oa_config=self.oa).count(), 0)

