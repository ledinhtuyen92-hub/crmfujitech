from unittest.mock import MagicMock, patch

from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from chat.models import Conversation, ConversationParticipant
from chat.utils import send_chat_message_web_push
from notifications.models import Notification, PushSubscription, WebPushConfig
from notifications.utils import create_notification
from notifications.webpush import get_omnichannel_push_recipients, send_web_push_sync
from users.models import Company, Permission, Role, User


class WebPushIntegrationTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Fujitech Test", tax_code="0123456789")
        self.role_zalo = Role.objects.create(company=self.company, name="CSKH Zalo")
        perm_zalo_unassigned, _ = Permission.objects.get_or_create(
            code="zalo.view_unassigned_inbox",
            defaults={"name": "Xem Zalo chưa phân công", "module": "zalo"},
        )
        self.role_zalo.permissions.add(perm_zalo_unassigned)

        self.user_a = User.objects.create_user(
            username="push_user_a",
            email="push_a@test.com",
            password="Password123!",
            full_name="Nguyễn Văn A",
            company=self.company,
            role=self.role_zalo,
        )
        self.user_b = User.objects.create_user(
            username="push_user_b",
            email="push_b@test.com",
            password="Password123!",
            full_name="Trần Thị B",
            company=self.company,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user_a)

    def test_vapid_public_key_endpoint_auto_generates_singleton(self):
        res = self.client.get("/api/notifications/push/vapid-public-key/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(res.data.get("public_key"))
        self.assertEqual(WebPushConfig.objects.count(), 1)

    def test_subscribe_status_and_unsubscribe_flow(self):
        endpoint = "https://web.push.apple.com/QTestEndpoint123"
        res = self.client.post(
            "/api/notifications/push/subscribe/",
            {
                "endpoint": endpoint,
                "keys": {"p256dh": "BTestP256DHKey", "auth": "TestAuthSecret"},
                "device_label": "iPhone (App MH chính)",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(PushSubscription.objects.filter(user=self.user_a, is_active=True).count(), 1)

        status_res = self.client.get("/api/notifications/push/status/", {"endpoint": endpoint})
        self.assertEqual(status_res.status_code, status.HTTP_200_OK)
        self.assertTrue(status_res.data["subscribed"])
        self.assertEqual(status_res.data["device_count"], 1)

        unsub_res = self.client.post(
            "/api/notifications/push/unsubscribe/",
            {"endpoint": endpoint},
            format="json",
        )
        self.assertEqual(unsub_res.status_code, status.HTTP_200_OK)
        self.assertEqual(PushSubscription.objects.filter(user=self.user_a).count(), 0)

    @patch("pywebpush.webpush")
    def test_send_web_push_sync_and_410_cleanup(self, mock_webpush):
        sub_valid = PushSubscription.objects.create(
            user=self.user_a,
            company=self.company,
            endpoint="https://web.push.apple.com/valid-1",
            p256dh="key1",
            auth="auth1",
        )
        sub_expired = PushSubscription.objects.create(
            user=self.user_b,
            company=self.company,
            endpoint="https://web.push.apple.com/expired-2",
            p256dh="key2",
            auth="auth2",
        )

        from pywebpush import WebPushException

        mock_resp = MagicMock()
        mock_resp.status_code = 410

        def side_effect(subscription_info, **kwargs):
            if subscription_info["endpoint"] == sub_expired.endpoint:
                raise WebPushException("Gone", response=mock_resp)
            return MagicMock(status_code=201)

        mock_webpush.side_effect = side_effect

        result = send_web_push_sync(
            user_ids=[self.user_a.id, self.user_b.id],
            title="Test",
            body="Hello",
            url="/orders",
        )
        self.assertEqual(result["sent"], 1)
        self.assertEqual(result["removed"], 1)
        self.assertTrue(PushSubscription.objects.filter(id=sub_valid.id).exists())
        self.assertFalse(PushSubscription.objects.filter(id=sub_expired.id).exists())

        import json as _json
        sent_payload = _json.loads(mock_webpush.call_args_list[0].kwargs["data"])
        self.assertGreaterEqual(sent_payload.get("badge_count", 0), 1)

    @patch("notifications.webpush.send_web_push_to_users")
    def test_create_notification_and_chat_hooks(self, mock_dispatch):
        create_notification(
            company=self.company,
            recipient=self.user_a,
            notif_type=Notification.TYPE_ORDER_NEW,
            title="Đơn hàng mới cần duyệt",
            message="Đơn DH-001",
            link="/orders/1",
            sender=self.user_b,
        )
        self.assertTrue(mock_dispatch.called)
        args, kwargs = mock_dispatch.call_args
        self.assertEqual(args[0], [self.user_a.id])
        self.assertEqual(kwargs["title"], "Đơn hàng mới cần duyệt")

        mock_dispatch.reset_mock()
        conv = Conversation.objects.create(company=self.company, type=Conversation.TYPE_DIRECT, created_by=self.user_b)
        ConversationParticipant.objects.create(conversation=conv, user=self.user_b)
        ConversationParticipant.objects.create(conversation=conv, user=self.user_a)

        send_chat_message_web_push(
            conv,
            self.user_b,
            {"id": 99, "message_type": "text", "content": "Alo anh ơi"},
        )
        self.assertTrue(mock_dispatch.called)
        chat_args, chat_kwargs = mock_dispatch.call_args
        self.assertEqual(chat_args[0], [self.user_a.id])
        self.assertEqual(chat_kwargs["url"], f"/internal-chat?conv={conv.id}")

    def test_omnichannel_recipient_resolution(self):
        assigned_recipients = get_omnichannel_push_recipients(
            company_id=self.company.id,
            assigned_to_id=self.user_b.id,
            view_all_perm="zalo.view_all_inbox",
            view_unassigned_perm="zalo.view_unassigned_inbox",
        )
        self.assertEqual(assigned_recipients, [self.user_b.id])

        unassigned_recipients = get_omnichannel_push_recipients(
            company_id=self.company.id,
            assigned_to_id=None,
            view_all_perm="zalo.view_all_inbox",
            view_unassigned_perm="zalo.view_unassigned_inbox",
        )
        self.assertEqual(unassigned_recipients, [self.user_a.id])

    @patch("ai_agents.tasks.send_facebook_message", return_value={"success": True, "message_id": "mid.ai.1"})
    @patch("ai_agents.tasks.generate_ai_reply", return_value={"reply": "Em chao anh chi a!", "sentiment": "neutral", "extracted_info": {}, "tags": [], "summary": "ok"})
    @patch("ai_agents.rag_processor.search_knowledge", return_value="")
    @patch("requests.post", side_effect=TimeoutError("typing_on timeout"))
    @patch("time.sleep")
    @patch("ai_agents.tasks.async_extract_contact_info_hybrid.delay")
    @patch("notifications.webpush.send_web_push_to_users")
    @patch("facebook_integration.services.get_fb_user_profile", return_value={"name": "Khach Test", "avatar": ""})
    def test_fb_webhook_push_and_ai_reply_coexist(
        self,
        _mock_profile,
        mock_push,
        _mock_extract,
        _mock_sleep,
        _mock_typing_post,
        _mock_rag,
        mock_gen,
        mock_send_fb,
    ):
        from ai_agents.models import AiAgent
        from ai_agents.tasks import process_ai_reply_facebook, process_ai_reply_zalo
        from facebook_integration.models import FacebookLead, FacebookMessage, FacebookPageConfig
        from facebook_integration.services import process_fb_webhook_message
        from users.models import CompanySettings
        from zalo_integration.models import SocialLead, ZaloMessage, ZaloOaConfig
        from zalo_integration.views import ZaloWebhookView

        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["facebook", "zalo", "ai_agent"]},
        )
        perm_fb_unassigned, _ = Permission.objects.get_or_create(
            code="facebook.view_unassigned_inbox",
            defaults={"name": "Xem FB chưa phân công", "module": "facebook"},
        )
        self.role_zalo.permissions.add(perm_fb_unassigned)

        agent = AiAgent.objects.create(
            company=self.company,
            name="Test AI",
            model_name="gemini-flash-latest",
            enable_human_typing=True,
            debounce_delay=0,
        )
        FacebookPageConfig.objects.create(
            company=self.company,
            page_name="Test Page",
            page_id="page_test_001",
            page_access_token="tok",
            is_active=True,
            is_ai_active=True,
            ai_agent=agent,
        )
        with patch("ai_agents.tasks.trigger_facebook_ai") as mock_trigger_fb:
            process_fb_webhook_message({
                "id": "page_test_001",
                "messaging": [{
                    "sender": {"id": "cust_test_001"},
                    "recipient": {"id": "page_test_001"},
                    "timestamp": 1700000001,
                    "message": {"mid": "mid.cust.1", "text": "Tu van cua composite"},
                }],
            })
            self.assertTrue(mock_push.called)
            self.assertTrue(mock_trigger_fb.called)
            lead_id = mock_trigger_fb.call_args[0][0]
            trigger_msg_id = mock_trigger_fb.call_args[1]["trigger_msg_id"]

        # Verify process_ai_reply_facebook completes even if typing_on fails
        process_ai_reply_facebook(lead_id, trigger_msg_id=trigger_msg_id)
        self.assertTrue(mock_gen.called)
        self.assertTrue(mock_send_fb.called)
        lead = FacebookLead.objects.get(id=lead_id)
        self.assertTrue(lead.is_ai_active)
        self.assertTrue(
            FacebookMessage.objects.filter(lead=lead, fb_message_id="mid.ai.1", sender_role="ai").exists()
        )

        # Also verify Zalo webhook push + AI auto-reply coexist cleanly
        mock_push.reset_mock()
        mock_gen.reset_mock()
        oa_cfg = ZaloOaConfig.objects.create(
            company=self.company,
            oa_name="Test OA",
            oa_id="oa_test_001",
            access_token="zalo_tok",
            is_active=True,
            is_ai_active=True,
            ai_agent=agent,
        )
        with patch("zalo_integration.views.fetch_zalo_user_profile", return_value={"display_name": "Khach Zalo", "avatar_url": ""}), \
             patch("ai_agents.tasks.trigger_zalo_ai") as mock_trigger_zalo, \
             patch("ai_agents.tasks.send_zalo_chat_message", return_value={"error": 0, "data": {"message_id": "z_ai_1"}}) as mock_send_zalo:
            view = ZaloWebhookView()
            view._handle_message(self.company, oa_cfg, {
                "sender": {"id": "zuid_test_001", "display_name": "Khach Zalo"},
                "message": {"msg_id": "z_cust_1", "text": "Tu van cua zalo"},
            })
            self.assertTrue(mock_push.called)
            self.assertTrue(mock_trigger_zalo.called)
            z_lead_id = mock_trigger_zalo.call_args[0][0]
            z_msg_id = mock_trigger_zalo.call_args[1]["trigger_msg_id"]
            process_ai_reply_zalo(z_lead_id, trigger_msg_id=z_msg_id)
            self.assertTrue(mock_gen.called)
            self.assertTrue(mock_send_zalo.called)
            z_lead = SocialLead.objects.get(id=z_lead_id)
            self.assertTrue(z_lead.is_ai_active)
            self.assertTrue(
                ZaloMessage.objects.filter(social_lead=z_lead, zalo_msg_id="z_ai_1", sender_role="ai").exists()
            )

    @patch("notifications.tasks.send_web_push_task.delay")
    def test_push_preferences_api_and_category_filtering(self, mock_delay):
        from notifications.webpush import send_web_push_to_users

        PushSubscription.objects.create(
            user=self.user_a,
            company=self.company,
            endpoint="https://push.test/pref-a",
            p256dh="k",
            auth="a",
            is_active=True,
        )
        PushSubscription.objects.create(
            user=self.user_b,
            company=self.company,
            endpoint="https://push.test/pref-b",
            p256dh="k",
            auth="a",
            is_active=True,
        )

        # Default: all categories enabled
        res = self.client.get("/api/notifications/push/preferences/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(res.data["preferences"]["zalo"])
        self.assertTrue(res.data["preferences"]["orders"])

        # Turn off zalo & facebook push for user_a, keep orders on
        patch_res = self.client.patch(
            "/api/notifications/push/preferences/",
            {"preferences": {"zalo": False, "facebook": False}},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertFalse(patch_res.data["preferences"]["zalo"])
        self.assertFalse(patch_res.data["preferences"]["facebook"])
        self.assertTrue(patch_res.data["preferences"]["orders"])

        # status endpoint also returns updated preferences
        status_res = self.client.get("/api/notifications/push/status/")
        self.assertEqual(status_res.status_code, status.HTTP_200_OK)
        self.assertFalse(status_res.data["preferences"]["zalo"])

        # Dispatching zalo push skips user_a, while user_b still receives it
        with self.captureOnCommitCallbacks(execute=True):
            send_web_push_to_users([self.user_a.id, self.user_b.id], title="Zalo", body="Hi", category="zalo")
        self.assertEqual(mock_delay.call_count, 1)
        self.assertEqual(mock_delay.call_args[0][0], [self.user_b.id])

        # If only user_a is targeted for zalo, nothing is queued
        mock_delay.reset_mock()
        with self.captureOnCommitCallbacks(execute=True):
            send_web_push_to_users([self.user_a.id], title="Zalo", body="Hi", category="zalo")
        self.assertFalse(mock_delay.called)

        # Orders push still delivers to user_a
        with self.captureOnCommitCallbacks(execute=True):
            send_web_push_to_users([self.user_a.id], title="Order", body="New", category="orders")
        self.assertEqual(mock_delay.call_count, 1)
        self.assertEqual(mock_delay.call_args[0][0], [self.user_a.id])

    def test_app_badge_counts_zalo_and_fb_unread_messages(self):
        from facebook_integration.models import FacebookLead, FacebookPageConfig
        from notifications.models import WebPushPreference
        from notifications.webpush import get_user_app_badge_count
        from zalo_integration.models import SocialLead, ZaloOaConfig

        perm_fb_view, _ = Permission.objects.get_or_create(
            code="facebook.view_inbox",
            defaults={"name": "Xem Facebook Inbox", "module": "facebook"},
        )
        self.role_zalo.permissions.add(perm_fb_view)

        oa = ZaloOaConfig.objects.create(company=self.company, oa_name="OA", oa_id="oa_badge_1", is_active=True)
        SocialLead.objects.create(
            company=self.company, oa_config=oa, social_id="z1", display_name="Z1",
            has_unread_message=True, unread_count=2,
        )
        SocialLead.objects.create(
            company=self.company, oa_config=oa, social_id="z2", display_name="Z2",
            has_unread_message=True, unread_count=3,
        )
        page = FacebookPageConfig.objects.create(company=self.company, page_name="Page", page_id="fb_badge_1", is_active=True)
        FacebookLead.objects.create(
            company=self.company, page_config=page, fb_user_id="f1", fb_user_name="F1",
            has_unread_message=True, unread_count=4, assigned_to=self.user_a,
        )

        # user_a has zalo.view_unassigned_inbox -> sees 5 Zalo unread + 4 assigned FB unread = 9
        self.assertEqual(get_user_app_badge_count(self.user_a.id, min_badge=0), 9)

        # If user_a disables facebook push preference, badge drops to 5 (Zalo only)
        WebPushPreference.objects.create(user=self.user_a, categories={"facebook": False})
        self.assertEqual(get_user_app_badge_count(self.user_a.id, min_badge=0), 5)

        # unread-count API also exposes app_badge_count
        res = self.client.get("/api/notifications/unread-count/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["app_badge_count"], 5)

    def test_mark_all_read_and_clear_badge_endpoints(self):
        from chat.models import ChatMessage
        from facebook_integration.models import FacebookLead, FacebookPageConfig
        from users.models import CompanySettings
        from zalo_integration.models import SocialLead, ZaloOaConfig

        CompanySettings.objects.get_or_create(
            company=self.company,
            defaults={"active_modules": ["crm", "zalo", "facebook"]},
        )

        # Without zalo.view / facebook.view_inbox, mark-all-read endpoints return 403
        self.assertEqual(
            self.client.post("/api/zalo/social-leads/mark-all-read/", {}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post("/api/facebook/leads/mark-all-read/", {}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        perm_zalo_view, _ = Permission.objects.get_or_create(
            code="zalo.view",
            defaults={"name": "Xem Zalo Inbox", "module": "zalo"},
        )
        perm_fb_view, _ = Permission.objects.get_or_create(
            code="facebook.view_inbox",
            defaults={"name": "Xem Facebook Inbox", "module": "facebook"},
        )
        self.role_zalo.permissions.add(perm_zalo_view, perm_fb_view)

        oa1 = ZaloOaConfig.objects.create(company=self.company, oa_name="OA1", oa_id="oa_mr_1", is_active=True)
        oa2 = ZaloOaConfig.objects.create(company=self.company, oa_name="OA2", oa_id="oa_mr_2", is_active=True)
        z1 = SocialLead.objects.create(
            company=self.company, oa_config=oa1, social_id="zmr1", display_name="Z1",
            has_unread_message=True, unread_count=3,
        )
        z2 = SocialLead.objects.create(
            company=self.company, oa_config=oa2, social_id="zmr2", display_name="Z2",
            has_unread_message=True, unread_count=4,
        )

        res_z_oa1 = self.client.post(
            "/api/zalo/social-leads/mark-all-read/",
            {"oa_config": oa1.id},
            format="json",
        )
        self.assertEqual(res_z_oa1.status_code, status.HTTP_200_OK)
        self.assertEqual(res_z_oa1.data["updated"], 1)
        z1.refresh_from_db()
        z2.refresh_from_db()
        self.assertFalse(z1.has_unread_message)
        self.assertEqual(z1.unread_count, 0)
        self.assertTrue(z2.has_unread_message)

        res_z_all = self.client.post("/api/zalo/social-leads/mark-all-read/", {}, format="json")
        self.assertEqual(res_z_all.status_code, status.HTTP_200_OK)
        self.assertEqual(res_z_all.data["updated"], 1)
        z2.refresh_from_db()
        self.assertFalse(z2.has_unread_message)

        page1 = FacebookPageConfig.objects.create(company=self.company, page_name="P1", page_id="fb_mr_1", is_active=True)
        fb_a = FacebookLead.objects.create(
            company=self.company, page_config=page1, fb_user_id="fbmr_a", fb_user_name="FB A",
            has_unread_message=True, unread_count=2, assigned_to=self.user_a,
        )
        fb_b = FacebookLead.objects.create(
            company=self.company, page_config=page1, fb_user_id="fbmr_b", fb_user_name="FB B",
            has_unread_message=True, unread_count=5, assigned_to=self.user_b,
        )
        res_fb = self.client.post(
            "/api/facebook/leads/mark-all-read/",
            {"page_config": page1.id},
            format="json",
        )
        self.assertEqual(res_fb.status_code, status.HTTP_200_OK)
        self.assertEqual(res_fb.data["updated"], 1)
        fb_a.refresh_from_db()
        fb_b.refresh_from_db()
        self.assertFalse(fb_a.has_unread_message)
        self.assertEqual(fb_a.unread_count, 0)
        self.assertTrue(fb_b.has_unread_message)

        # Now seed unread items across Notification, Chat, Zalo, and scoped Facebook for clear-badge
        create_notification(
            company=self.company,
            recipient=self.user_a,
            notif_type=Notification.TYPE_ORDER_NEW,
            title="Bell",
            message="Hi",
        )
        conv = Conversation.objects.create(company=self.company, type="direct", created_by=self.user_b)
        part_a = ConversationParticipant.objects.create(conversation=conv, user=self.user_a, last_read_message_id=0)
        ConversationParticipant.objects.create(conversation=conv, user=self.user_b, last_read_message_id=0)
        msg = ChatMessage.objects.create(conversation=conv, sender=self.user_b, content="Ping")
        SocialLead.objects.filter(pk=z1.pk).update(has_unread_message=True, unread_count=2)
        FacebookLead.objects.filter(pk=fb_a.pk).update(has_unread_message=True, unread_count=3)

        clear_res = self.client.post("/api/notifications/push/clear-badge/", {}, format="json")
        self.assertEqual(clear_res.status_code, status.HTTP_200_OK)
        self.assertEqual(clear_res.data["app_badge_count"], 0)

        self.assertEqual(Notification.objects.filter(recipient=self.user_a, is_read=False).count(), 0)
        part_a.refresh_from_db()
        self.assertEqual(part_a.last_read_message_id, msg.id)
        z1.refresh_from_db()
        fb_a.refresh_from_db()
        fb_b.refresh_from_db()
        self.assertFalse(z1.has_unread_message)
        self.assertFalse(fb_a.has_unread_message)
        # user_b's assigned lead stays unread
        self.assertTrue(fb_b.has_unread_message)

    @patch("notifications.tasks.send_web_push_task.delay")
    def test_order_approval_and_resubmit_push_hooks(self, mock_delay):
        from django.db import transaction
        from crm.models import Customer
        from orders.models import Order
        from notifications.models import WebPushPreference
        from users.models import CompanySettings

        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["crm", "orders", "approvals"]},
        )
        self.user_b.company = self.company
        self.user_b.is_company_admin = True
        self.user_b.save(update_fields=["company", "is_company_admin"])
        PushSubscription.objects.create(
            user=self.user_b,
            company=self.company,
            endpoint="https://push.test/order-mgr",
            p256dh="k",
            auth="a",
            is_active=True,
        )

        # notif_type="approval" obeys the "orders" push preference category
        pref, _ = WebPushPreference.objects.get_or_create(user=self.user_b, defaults={"categories": {"orders": False}})
        pref.categories = {"orders": False}
        pref.save()
        with self.captureOnCommitCallbacks(execute=True):
            create_notification(
                company=self.company,
                recipient=self.user_b,
                notif_type="approval",
                title="Yêu cầu duyệt báo giá",
                message="BG-001",
            )
        self.assertFalse(mock_delay.called)

        pref.categories = {"orders": True}
        pref.save()
        with self.captureOnCommitCallbacks(execute=True):
            create_notification(
                company=self.company,
                recipient=self.user_b,
                notif_type="approval",
                title="Yêu cầu duyệt báo giá",
                message="BG-001",
            )
        self.assertEqual(mock_delay.call_count, 1)
        mock_delay.reset_mock()

        cust = Customer.objects.create(company=self.company, name="Khach Test DH", phone="0901234567")

        # Creating an already-approved order should NOT notify "Đơn hàng mới cần duyệt"
        with self.captureOnCommitCallbacks(execute=True):
            Order.objects.create(
                company=self.company,
                order_number="DH-APP-01",
                customer=cust,
                created_by=self.user_a,
                status=Order.STATUS_APPROVED,
            )
        self.assertFalse(mock_delay.called)
        self.assertEqual(
            Notification.objects.filter(recipient=self.user_b, title="Đơn hàng mới cần duyệt").count(),
            0,
        )

        # Creating a pending order inside transaction.atomic() notifies & enqueues push on commit
        with self.captureOnCommitCallbacks(execute=True):
            with transaction.atomic():
                pending_order = Order.objects.create(
                    company=self.company,
                    order_number="DH-PEND-01",
                    customer=cust,
                    created_by=self.user_a,
                    status=Order.STATUS_PENDING,
                )
        self.assertEqual(mock_delay.call_count, 1)
        self.assertTrue(
            Notification.objects.filter(
                recipient=self.user_b,
                type=Notification.TYPE_ORDER_NEW,
                link=f"/orders/{pending_order.id}",
            ).exists()
        )
        mock_delay.reset_mock()

        # resubmit & request_credit_approval both notify + push user_b
        perm_orders_create, _ = Permission.objects.get_or_create(
            code="orders.create",
            defaults={"name": "Tạo đơn", "module": "orders"},
        )
        self.role_zalo.permissions.add(perm_orders_create)

        Order.objects.filter(pk=pending_order.pk).update(status=Order.STATUS_REJECTED)
        with self.captureOnCommitCallbacks(execute=True):
            res_resub = self.client.post(
                f"/api/orders/orders/{pending_order.id}/resubmit/",
                {"approver_id": self.user_b.id, "description": "Điều chỉnh đơn giá"},
                format="json",
            )
        self.assertEqual(res_resub.status_code, status.HTTP_200_OK)
        self.assertEqual(mock_delay.call_count, 1)
        self.assertTrue(
            Notification.objects.filter(
                recipient=self.user_b,
                title=f"Yêu cầu duyệt lại đơn hàng {pending_order.order_number}",
            ).exists()
        )
        mock_delay.reset_mock()

        with self.captureOnCommitCallbacks(execute=True):
            res_credit = self.client.post(
                f"/api/orders/orders/{pending_order.id}/request_credit_approval/",
                {"approver_id": self.user_b.id},
                format="json",
            )
        self.assertEqual(res_credit.status_code, status.HTTP_201_CREATED)
        self.assertEqual(mock_delay.call_count, 1)
        self.assertTrue(
            Notification.objects.filter(
                recipient=self.user_b,
                title=f"Duyệt xuất kho nợ - {pending_order.order_number}",
            ).exists()
        )

    def test_pending_orders_badge_and_pending_approver_name(self):
        from django.contrib.contenttypes.models import ContentType
        from approvals.models import ApprovalRequest, ApprovalStep
        from crm.models import Customer
        from orders.models import Order
        from users.models import CompanySettings

        CompanySettings.objects.update_or_create(
            company=self.company,
            defaults={"active_modules": ["crm", "orders", "approvals"]},
        )
        for code in ("orders.view", "orders.view_all", "orders.approve"):
            perm, _ = Permission.objects.get_or_create(
                code=code, defaults={"name": code, "module": "orders"}
            )
            self.role_zalo.permissions.add(perm)

        self.user_b.company = self.company
        self.user_b.full_name = "Nguyễn Anh Tuấn"
        self.user_b.save(update_fields=["company", "full_name"])

        cust = Customer.objects.create(company=self.company, name="Khach Badge", phone="0909999999")
        order_shared = Order.objects.create(
            company=self.company,
            order_number="DH-SHARED-1",
            customer=cust,
            created_by=self.user_b,
            status=Order.STATUS_PENDING,
        )
        order_assigned = Order.objects.create(
            company=self.company,
            order_number="DH-OTHER-2",
            customer=cust,
            created_by=self.user_b,
            status=Order.STATUS_PENDING,
        )
        ct = ContentType.objects.get_for_model(Order)
        req_shared = ApprovalRequest.objects.create(
            company=self.company,
            content_type=ct,
            object_id=order_shared.id,
            requester=self.user_b,
            title="Phê duyệt Đơn hàng DH-SHARED-1",
            status=ApprovalRequest.STATUS_PENDING,
        )
        ApprovalStep.objects.create(request=req_shared, step_order=1, status=ApprovalStep.STATUS_PENDING)

        req_assigned = ApprovalRequest.objects.create(
            company=self.company,
            content_type=ct,
            object_id=order_assigned.id,
            requester=self.user_b,
            title="Phê duyệt Đơn hàng DH-OTHER-2",
            status=ApprovalRequest.STATUS_PENDING,
        )
        ApprovalStep.objects.create(
            request=req_assigned,
            step_order=1,
            approver_user=self.user_b,
            status=ApprovalStep.STATUS_PENDING,
        )

        self.client.force_authenticate(user=self.user_a)
        # Khi allow_delegate_approval=True (mặc định Kiểu B): cả Phê duyệt và Đơn hàng đều là 2
        badge_on = self.client.get("/api/notifications/unread-count/")
        self.assertEqual(badge_on.status_code, status.HTTP_200_OK)
        self.assertEqual(badge_on.data["pending_approval_count"], 2)
        self.assertEqual(badge_on.data["pending_orders_count"], 2)

        # Khi tắt chế độ duyệt hộ: Phê duyệt chỉ còn 1 (của riêng user_a), Đơn hàng vẫn 2
        CompanySettings.objects.filter(company=self.company).update(allow_delegate_approval=False)
        badge_res = self.client.get("/api/notifications/unread-count/")
        self.assertEqual(badge_res.status_code, status.HTTP_200_OK)
        self.assertEqual(badge_res.data["pending_approval_count"], 1)
        self.assertEqual(badge_res.data["pending_orders_count"], 2)

        orders_res = self.client.get("/api/orders/orders/?status=pending")
        self.assertEqual(orders_res.status_code, status.HTTP_200_OK)
        rows = {r["order_number"]: r for r in orders_res.data["results"]}
        self.assertIsNone(rows["DH-SHARED-1"]["pending_approver_name"])
        self.assertEqual(rows["DH-OTHER-2"]["pending_approver_name"], "Nguyễn Anh Tuấn")
