from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from ai_agents.models import AiAgent
from ai_agents.tasks import process_ai_reply_facebook
from facebook_integration.models import FacebookLead, FacebookMessage, FacebookPageConfig
from facebook_integration.services import (
    execute_with_fb_token_failover,
    is_fb_token_invalid_error,
)
from facebook_integration.tasks import check_facebook_tokens_health_task
from notifications.models import Notification
from users.models import Company, CompanySettings, Permission, Role, User


class FacebookMultiTokenFailoverTests(TestCase):
    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Fujitech FB Test", tax_code="0987654321")
        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["facebook", "ai_agent"]},
        )

        self.perm_manage = Permission.objects.create(
            code="facebook.manage_config",
            name="Quản lý cấu hình Facebook",
            module="facebook",
        )
        self.role_fb_manager = Role.objects.create(company=self.company, name="Quản lý FB")
        self.role_fb_manager.permissions.add(self.perm_manage)

        self.admin_user = User.objects.create_user(
            username="fb_admin",
            email="fb_admin@test.com",
            password="Password123!",
            full_name="Giám Đốc Admin",
            company=self.company,
            is_company_admin=True,
        )
        self.manager_user = User.objects.create_user(
            username="fb_manager",
            email="fb_mgr@test.com",
            password="Password123!",
            full_name="Trưởng Phòng MKT",
            company=self.company,
            role=self.role_fb_manager,
        )
        self.staff_user = User.objects.create_user(
            username="fb_staff",
            email="fb_staff@test.com",
            password="Password123!",
            full_name="Nhân Viên Sale",
            company=self.company,
        )

        self.page = FacebookPageConfig.objects.create(
            company=self.company,
            page_name="FujiTech Composite",
            page_id="100200300400",
            page_access_token="EAA_PRIMARY_DEAD_TOKEN_111",
            token_source=FacebookPageConfig.TOKEN_SOURCE_OAUTH,
            token_account_name="FB: Nhân Viên A",
            token_status=FacebookPageConfig.TOKEN_STATUS_ACTIVE,
            backup_tokens=[
                {
                    "id": "bk_001",
                    "token": "EAA_BACKUP_DEAD_TOKEN_222",
                    "source": "oauth",
                    "label": "FB: Nhân Viên B",
                    "status": "active",
                    "expires_at": None,
                    "last_error": "",
                },
                {
                    "id": "bk_002",
                    "token": "EAA_BACKUP_LIVE_SYSTEM_333",
                    "source": "system_user",
                    "label": "System User Meta BM",
                    "status": "active",
                    "expires_at": None,
                    "last_error": "",
                },
            ],
            is_active=True,
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.admin_user)

    def test_is_fb_token_invalid_error_detection(self):
        self.assertTrue(is_fb_token_invalid_error({"code": 190, "message": "Invalid OAuth 2.0 Access Token"}))
        self.assertTrue(is_fb_token_invalid_error({"code": 102, "message": "Session key invalid"}))
        self.assertTrue(
            is_fb_token_invalid_error(
                "Error validating access token: The session has been invalidated because the user changed their password"
            )
        )
        # Non-token errors must NOT trigger rotation
        self.assertFalse(is_fb_token_invalid_error({"code": 10, "message": "Application does not have permission for this action"}))
        self.assertFalse(is_fb_token_invalid_error({"code": 551, "message": "This person isn't available right now"}))

    @patch("notifications.webpush.send_web_push_to_users")
    def test_cascading_failover_promotes_live_backup_and_notifies_admins(self, _mock_push):
        calls = []

        def fake_graph_call(tok):
            calls.append(tok)
            if tok in ("EAA_PRIMARY_DEAD_TOKEN_111", "EAA_BACKUP_DEAD_TOKEN_222"):
                return {
                    "success": False,
                    "is_token_error": True,
                    "error_code": 190,
                    "error": "Error validating access token: The session has been invalidated because the user changed their password.",
                }
            return {"success": True, "message_id": "mid.rotated.123"}

        res = execute_with_fb_token_failover(self.page, fake_graph_call)
        self.assertTrue(res["success"])
        self.assertEqual(res["message_id"], "mid.rotated.123")
        self.assertEqual(
            calls,
            ["EAA_PRIMARY_DEAD_TOKEN_111", "EAA_BACKUP_DEAD_TOKEN_222", "EAA_BACKUP_LIVE_SYSTEM_333"],
        )

        self.page.refresh_from_db()
        self.assertEqual(self.page.page_access_token, "EAA_BACKUP_LIVE_SYSTEM_333")
        self.assertEqual(self.page.token_source, FacebookPageConfig.TOKEN_SOURCE_SYSTEM_USER)
        self.assertEqual(self.page.token_account_name, "System User Meta BM")
        self.assertEqual(self.page.token_status, FacebookPageConfig.TOKEN_STATUS_ACTIVE)
        # Both dead tokens stay recorded as invalid in backup_tokens for visibility
        self.assertEqual(len(self.page.backup_tokens), 2)
        self.assertTrue(all(b["status"] == "invalid" for b in self.page.backup_tokens))

        # Admin & FB Manager received bell notification, normal staff did not
        notif_recipients = set(
            Notification.objects.filter(company=self.company, link="/settings/facebook").values_list("recipient_id", flat=True)
        )
        self.assertEqual(notif_recipients, {self.admin_user.id, self.manager_user.id})

    @patch("notifications.webpush.send_web_push_to_users")
    def test_non_token_error_does_not_rotate_primary(self, _mock_push):
        calls = []

        def fake_thread_error(tok):
            calls.append(tok)
            return {"success": False, "is_token_error": False, "error_code": 551, "error": "This person isn't available right now"}

        res = execute_with_fb_token_failover(self.page, fake_thread_error)
        self.assertFalse(res["success"])
        self.assertEqual(calls, ["EAA_PRIMARY_DEAD_TOKEN_111"])
        self.page.refresh_from_db()
        self.assertEqual(self.page.page_access_token, "EAA_PRIMARY_DEAD_TOKEN_111")
        self.assertEqual(self.page.token_status, FacebookPageConfig.TOKEN_STATUS_ACTIVE)

    @patch("notifications.webpush.send_web_push_to_users")
    def test_all_tokens_dead_marks_invalid_and_alerts_urgently(self, _mock_push):
        def all_dead(_tok):
            return {"success": False, "is_token_error": True, "error_code": 190, "error": "Session invalidated"}

        res = execute_with_fb_token_failover(self.page, all_dead)
        self.assertFalse(res["success"])
        self.page.refresh_from_db()
        self.assertEqual(self.page.token_status, FacebookPageConfig.TOKEN_STATUS_INVALID)
        self.assertFalse(self.page.is_token_valid)
        self.assertFalse(self.page.has_any_valid_token)
        self.assertTrue(
            Notification.objects.filter(company=self.company, title__icontains="KHẨN CẤP").exists()
        )

    @patch("ai_agents.tasks.generate_ai_reply", return_value={"reply": "Em chào anh chị ạ!", "sentiment": "neutral", "extracted_info": {}, "tags": [], "summary": "ok"})
    @patch("ai_agents.rag_processor.search_knowledge", return_value="")
    @patch("ai_agents.tasks.send_facebook_message")
    @patch("notifications.webpush.send_web_push_to_users")
    def test_ai_reply_auto_failover_keeps_ai_running(self, _mock_push, mock_send_fb, _mock_rag, _mock_gen):
        def send_side_effect(tok, *_args, **_kwargs):
            if tok == "EAA_PRIMARY_DEAD_TOKEN_111":
                return {"success": False, "is_token_error": True, "error_code": 190, "error": "Session invalidated"}
            if tok == "EAA_BACKUP_DEAD_TOKEN_222":
                return {"success": False, "is_token_error": True, "error_code": 190, "error": "Session invalidated"}
            return {"success": True, "message_id": "mid.ai.failover.999"}

        mock_send_fb.side_effect = send_side_effect

        agent = AiAgent.objects.create(
            company=self.company,
            name="AI Test FB",
            model_name="gemini-flash-latest",
            enable_human_typing=False,
            debounce_delay=0,
        )
        self.page.ai_agent = agent
        self.page.is_ai_active = True
        self.page.save()

        lead = FacebookLead.objects.create(
            company=self.company,
            page_config=self.page,
            fb_user_id="psid_cust_01",
            fb_user_name="Khách Hàng Test",
            is_ai_active=True,
        )
        msg = FacebookMessage.objects.create(
            lead=lead,
            sender_type="customer",
            text="Cửa composite giá sao shop",
            fb_message_id="mid.in.1",
        )

        process_ai_reply_facebook(lead.id, trigger_msg_id=msg.id)

        lead.refresh_from_db()
        self.page.refresh_from_db()
        self.assertTrue(lead.is_ai_active)
        self.assertEqual(self.page.page_access_token, "EAA_BACKUP_LIVE_SYSTEM_333")
        self.assertTrue(
            FacebookMessage.objects.filter(lead=lead, fb_message_id="mid.ai.failover.999", sender_role="ai").exists()
        )

    @patch("facebook_integration.views.subscribe_app_to_page", return_value={"success": True})
    @patch("facebook_integration.views.validate_fb_page_token_live")
    def test_api_set_system_token_oauth_backup_and_serializer_masking(self, mock_validate, _mock_sub):
        # 0. Staff without facebook.manage_config permission must be rejected (403)
        self.client.force_authenticate(user=self.staff_user)
        res_forbidden = self.client.post(
            f"/api/facebook/pages/{self.page.id}/set-system-token/",
            {"token": "EAA_BLOCKED", "mode": "primary"},
            format="json",
        )
        self.assertEqual(res_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Authenticate as user with facebook.manage_config permission
        self.client.force_authenticate(user=self.manager_user)

        # 1. Paste System User Token as Primary (demotes old active primary if desired)
        mock_validate.return_value = {
            "valid": True,
            "page_id": "100200300400",
            "page_name": "FujiTech Composite",
            "page_avatar": "",
            "expires_at": None,
            "token_type": "PAGE",
            "scopes": ["pages_messaging"],
            "is_token_error": False,
        }
        res = self.client.post(
            f"/api/facebook/pages/{self.page.id}/set-system-token/",
            {
                "token": "EAA_NEW_SYSTEM_USER_TOKEN_777777",
                "mode": "primary",
                "token_source": "system_user",
                "label": "System User Chính Meta BM",
                "demote_old_to_backup": True,
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["data"]["token_source"], "system_user")
        self.assertEqual(res.data["data"]["token_account_name"], "System User Chính Meta BM")
        # Raw tokens must NOT appear in GET / serialized backup_tokens_info
        serialized_str = str(res.data["data"])
        self.assertNotIn("EAA_NEW_SYSTEM_USER_TOKEN_777777", serialized_str)
        self.assertNotIn("EAA_BACKUP_LIVE_SYSTEM_333", serialized_str)
        self.assertEqual(res.data["data"]["primary_token_preview"], "EAA_NE...7777")

        # 2. Reject System User Token from a different Facebook Page
        mock_validate.return_value = {
            "valid": True,
            "page_id": "999999999999",
            "page_name": "Wrong Other Page",
            "page_avatar": "",
            "expires_at": None,
        }
        res_mismatch = self.client.post(
            f"/api/facebook/pages/{self.page.id}/set-system-token/",
            {"token": "EAA_WRONG_PAGE_TOKEN", "mode": "primary"},
            format="json",
        )
        self.assertEqual(res_mismatch.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Wrong Other Page", res_mismatch.data["error"])

        # 3. Add OAuth token as Backup via select-page (mode='backup') without overwriting System User primary
        res_oauth_bk = self.client.post(
            f"/api/facebook/pages/{self.page.id}/select-page/",
            {
                "page_id": "100200300400",
                "page_name": "FujiTech Composite",
                "access_token": "EAA_OAUTH_BACKUP_ADMIN_888888",
                "mode": "backup",
                "account_label": "FB: Quản Lý Kho",
            },
            format="json",
        )
        self.assertEqual(res_oauth_bk.status_code, status.HTTP_200_OK)
        self.page.refresh_from_db()
        self.assertEqual(self.page.page_access_token, "EAA_NEW_SYSTEM_USER_TOKEN_777777")
        added_bk = [b for b in self.page.backup_tokens if b.get("label") == "FB: Quản Lý Kho"]
        self.assertEqual(len(added_bk), 1)

        # 4. Promote, Check-All, & Remove backup token endpoints
        bk_id = added_bk[0]["id"]
        res_promote = self.client.post(
            f"/api/facebook/pages/{self.page.id}/promote-backup-token/",
            {"backup_id": bk_id},
            format="json",
        )
        self.assertEqual(res_promote.status_code, status.HTTP_200_OK)
        self.page.refresh_from_db()
        self.assertEqual(self.page.page_access_token, "EAA_OAUTH_BACKUP_ADMIN_888888")

        with patch("facebook_integration.services.validate_fb_page_token_live") as mock_chk:
            mock_chk.return_value = {"valid": True, "page_id": "100200300400", "page_name": "FujiTech Composite", "expires_at": None}
            res_chk = self.client.post(f"/api/facebook/pages/{self.page.id}/check-all-tokens/", {}, format="json")
            self.assertEqual(res_chk.status_code, status.HTTP_200_OK)
            self.assertTrue(res_chk.data["summary"]["primary_valid"])

        any_bk_id = self.page.backup_tokens[0]["id"]
        res_remove = self.client.post(
            f"/api/facebook/pages/{self.page.id}/remove-backup-token/",
            {"backup_id": any_bk_id},
            format="json",
        )
        self.assertEqual(res_remove.status_code, status.HTTP_200_OK)

    @patch("notifications.webpush.send_web_push_to_users")
    @patch("facebook_integration.services.validate_fb_page_token_live")
    def test_periodic_health_check_task_auto_rotates_proactively(self, mock_validate, _mock_push):
        def validate_side_effect(tok, **_kwargs):
            if tok == "EAA_BACKUP_LIVE_SYSTEM_333":
                return {"valid": True, "page_id": "100200300400", "page_name": "FujiTech Composite", "expires_at": None}
            return {
                "valid": False,
                "is_token_error": True,
                "error_code": 190,
                "error": "Session invalidated because password changed",
            }

        mock_validate.side_effect = validate_side_effect

        summary = check_facebook_tokens_health_task()
        self.assertEqual(summary["checked"], 1)
        self.assertEqual(summary["auto_rotated"], 1)
        self.assertEqual(summary["broken_pages"], 0)

        self.page.refresh_from_db()
        self.assertEqual(self.page.page_access_token, "EAA_BACKUP_LIVE_SYSTEM_333")
        self.assertEqual(self.page.token_status, FacebookPageConfig.TOKEN_STATUS_ACTIVE)
        self.assertTrue(
            Notification.objects.filter(company=self.company, title__icontains="Tự động đổi Token Facebook").exists()
        )

