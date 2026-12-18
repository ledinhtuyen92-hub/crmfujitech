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
