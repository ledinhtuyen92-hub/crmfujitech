"""
Web Push (VAPID) delivery utilities for CRM, Internal Chat, Zalo, and Facebook.
"""
import json
import logging
import threading

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)


def get_vapid_credentials():
    """Trả về (public_key, private_key, claims_email). Ưu tiên env, fallback singleton DB."""
    pub = getattr(settings, "VAPID_PUBLIC_KEY", None)
    priv = getattr(settings, "VAPID_PRIVATE_KEY", None)
    claims_email = getattr(settings, "VAPID_CLAIMS_EMAIL", "mailto:contact@fujitechgroup.com")
    if pub and priv:
        return pub, priv, claims_email

    from .models import WebPushConfig
    cfg = WebPushConfig.get_or_generate()
    return cfg.public_key, cfg.private_key, cfg.claims_email or claims_email


def _build_vapid_instance(private_key_raw: str):
    from py_vapid import Vapid

    if "BEGIN" in private_key_raw:
        return Vapid.from_pem(private_key_raw.encode("utf-8"))
    return Vapid.from_string(private_key_raw)


def _scoped_omnichannel_unread_qs(model_cls, user, perm_codes: set[str], view_all_perm: str, view_unassigned_perm: str, view_perm: str, exclude_archived: bool = False):
    """Trả về QuerySet các hội thoại chưa đọc thuộc phạm vi quyền của user (hoặc None nếu không có quyền)."""
    from django.db.models import Q

    if not user.company_id:
        return None

    is_admin = bool(user.is_superuser or user.is_company_admin)
    if not is_admin and not ({view_all_perm, view_unassigned_perm, view_perm} & perm_codes):
        return None

    qs = model_cls.objects.filter(company_id=user.company_id, has_unread_message=True)
    if exclude_archived:
        qs = qs.filter(is_archived=False)

    if not is_admin and view_all_perm not in perm_codes:
        if view_unassigned_perm in perm_codes:
            qs = qs.filter(Q(assigned_to__isnull=True) | Q(assigned_to_id=user.id))
        else:
            qs = qs.filter(assigned_to_id=user.id)
    return qs


def _count_omnichannel_unread(model_cls, user, perm_codes: set[str], view_all_perm: str, view_unassigned_perm: str, view_perm: str, exclude_archived: bool = False) -> int:
    """Đếm tổng số tin nhắn chưa đọc trên Zalo / Facebook theo đúng phạm vi quyền của user."""
    from django.db.models import Case, IntegerField, Sum, Value, When

    qs = _scoped_omnichannel_unread_qs(
        model_cls, user, perm_codes, view_all_perm, view_unassigned_perm, view_perm, exclude_archived=exclude_archived
    )
    if qs is None:
        return 0

    agg = qs.aggregate(
        total=Sum(
            Case(
                When(unread_count__gt=0, then="unread_count"),
                default=Value(1),
                output_field=IntegerField(),
            )
        )
    )
    return int(agg.get("total") or 0)


def clear_user_app_badge_unread(user_id: int) -> dict[str, int]:
    """Đánh dấu đã đọc toàn bộ thông báo CRM, Chat nội bộ, Zalo và Facebook thuộc phạm vi của user."""
    from django.db.models import Max
    from users.models import User
    from .models import Notification

    result = {"notifications": 0, "chat": 0, "zalo": 0, "facebook": 0}
    user = User.objects.select_related("role").filter(id=user_id, is_active=True).first()
    if not user:
        return result

    perm_codes: set[str] = set()
    if not (user.is_superuser or user.is_company_admin) and user.role_id:
        perm_codes = set(user.role.permissions.values_list("code", flat=True))

    result["notifications"] = Notification.objects.filter(recipient_id=user_id, is_read=False).update(is_read=True)

    try:
        from chat.models import ChatMessage, ConversationParticipant

        participants = list(ConversationParticipant.objects.filter(user_id=user_id, is_hidden=False))
        conv_ids = [p.conversation_id for p in participants]
        latest_by_conv = {}
        if conv_ids:
            latest_by_conv = dict(
                ChatMessage.objects.filter(conversation_id__in=conv_ids, is_deleted=False)
                .order_by()
                .values("conversation_id")
                .annotate(max_id=Max("id"))
                .values_list("conversation_id", "max_id")
            )
        now = timezone.now()
        updated_chat = 0
        for part in participants:
            max_id = latest_by_conv.get(part.conversation_id) or 0
            if max_id > (part.last_read_message_id or 0):
                part.last_read_message_id = max_id
                part.last_read_at = now
                part.save(update_fields=["last_read_message_id", "last_read_at"])
                updated_chat += 1
        result["chat"] = updated_chat
    except Exception as exc:
        logger.warning("Không thể xóa trạng thái chưa đọc chat nội bộ: %s", exc)

    try:
        from zalo_integration.models import SocialLead

        z_qs = _scoped_omnichannel_unread_qs(
            SocialLead, user, perm_codes, "zalo.view_all_inbox", "zalo.view_unassigned_inbox", "zalo.view"
        )
        if z_qs is not None:
            result["zalo"] = z_qs.update(has_unread_message=False, unread_count=0)
    except Exception:
        pass

    try:
        from facebook_integration.models import FacebookLead

        f_qs = _scoped_omnichannel_unread_qs(
            FacebookLead, user, perm_codes, "facebook.view_all_inbox", "facebook.view_unassigned_inbox", "facebook.view_inbox",
            exclude_archived=False,
        )
        if f_qs is not None:
            result["facebook"] = f_qs.update(has_unread_message=False, unread_count=0)
    except Exception:
        pass

    return result


def get_user_app_badge_count(user_id: int, min_badge: int = 1) -> int:
    """
    Tính tổng số thông báo chưa đọc (Hệ thống CRM + Chat nội bộ + Zalo OA + Facebook Fanpage)
    theo quyền và tùy chọn đẩy của user để hiển thị badge số đỏ trên icon ứng dụng.
    """
    from django.db.models import F, Q
    from users.models import User
    from .models import Notification, WebPushPreference

    user = User.objects.select_related("role").filter(id=user_id, is_active=True).first()
    if not user:
        return max(min_badge, 0)

    prefs = WebPushPreference.get_normalized_for_user(user)
    perm_codes: set[str] = set()
    if not (user.is_superuser or user.is_company_admin) and user.role_id:
        perm_codes = set(user.role.permissions.values_list("code", flat=True))

    total = 0

    # 1. Thông báo CRM (Đơn hàng, Khách hàng CRM, Thông báo nội bộ...)
    try:
        allowed_types = []
        if prefs.get("orders", True):
            allowed_types.extend([
                Notification.TYPE_ORDER_NEW,
                Notification.TYPE_ORDER_APPROVED,
                Notification.TYPE_ORDER_REJECTED,
            ])
        if prefs.get("crm", True):
            allowed_types.extend([
                Notification.TYPE_CRM_ASSIGNED,
                Notification.TYPE_INVENTORY_LOW,
            ])
        if prefs.get("crm", True) or prefs.get("announcements", True):
            allowed_types.append(Notification.TYPE_SYSTEM_UPDATE)

        if allowed_types:
            total += Notification.objects.filter(
                recipient_id=user_id,
                is_read=False,
                type__in=allowed_types,
            ).count()
    except Exception:
        pass

    # 2. Chat nội bộ chưa đọc
    if prefs.get("chat", True):
        try:
            from django.db.models import OuterRef, Subquery
            from django.db.models.functions import Coalesce
            from chat.models import ChatMessage, ConversationParticipant

            visible_conv_ids = ConversationParticipant.objects.filter(
                user_id=user_id,
                is_hidden=False,
                conversation__is_active=True,
            ).values_list("conversation_id", flat=True)
            my_last_read_subq = ConversationParticipant.objects.filter(
                conversation_id=OuterRef("conversation_id"),
                user_id=user_id,
            ).values("last_read_message_id")[:1]

            total += (
                ChatMessage.objects.filter(
                    conversation_id__in=visible_conv_ids,
                    is_deleted=False,
                )
                .annotate(my_last_read=Coalesce(Subquery(my_last_read_subq), 0))
                .filter(id__gt=F("my_last_read"))
                .exclude(sender_id=user_id)
                .count()
            )
        except Exception as exc:
            logger.warning("Không thể đếm tin nhắn chat nội bộ chưa đọc: %s", exc)

    # 3. Tin nhắn Zalo OA chưa đọc
    if prefs.get("zalo", True):
        try:
            from zalo_integration.models import SocialLead

            total += _count_omnichannel_unread(
                SocialLead,
                user,
                perm_codes,
                view_all_perm="zalo.view_all_inbox",
                view_unassigned_perm="zalo.view_unassigned_inbox",
                view_perm="zalo.view",
            )
        except Exception:
            pass

    # 4. Tin nhắn Facebook Fanpage chưa đọc
    if prefs.get("facebook", True):
        try:
            from facebook_integration.models import FacebookLead

            total += _count_omnichannel_unread(
                FacebookLead,
                user,
                perm_codes,
                view_all_perm="facebook.view_all_inbox",
                view_unassigned_perm="facebook.view_unassigned_inbox",
                view_perm="facebook.view_inbox",
                exclude_archived=True,
            )
        except Exception:
            pass

    return max(min_badge, total)


def send_web_push_sync(
    user_ids,
    title: str,
    body: str,
    url: str = "/",
    tag: str | None = None,
    extra_data: dict | None = None,
) -> dict:
    """
    Gửi Web Push đồng bộ tới danh sách user_ids.
    Trả về thống kê {"sent": int, "failed": int, "removed": int}.
    """
    from .models import PushSubscription

    clean_ids = list({int(uid) for uid in (user_ids or []) if uid})
    if not clean_ids:
        return {"sent": 0, "failed": 0, "removed": 0}

    subs = list(PushSubscription.objects.filter(user_id__in=clean_ids, is_active=True))
    if not subs:
        return {"sent": 0, "failed": 0, "removed": 0}

    try:
        from pywebpush import WebPushException, webpush
    except ImportError:
        logger.warning("pywebpush chưa được cài đặt — bỏ qua gửi Web Push.")
        return {
            "sent": 0,
            "failed": len(subs),
            "removed": 0,
            "errors": ["Server chưa cài thư viện pywebpush trong container."],
        }

    _, priv_key, claims_email = get_vapid_credentials()
    vapid_obj = _build_vapid_instance(priv_key)

    base_payload = {
        "title": (title or "Fujitech Hub CRM")[:120],
        "body": (body or "")[:240],
        "url": url or "/",
        "tag": tag or "crm-notification",
        "icon": "/pwa-192x192.png",
        "badge": "/pwa-badge-72x72.png",
        "timestamp": int(timezone.now().timestamp() * 1000),
    }
    if extra_data and isinstance(extra_data, dict):
        base_payload.update(extra_data)

    badge_cache: dict[int, int] = {}
    sent_ids = []
    removed_ids = []
    failed_count = 0
    errors = []

    for sub in subs:
        if sub.user_id not in badge_cache:
            badge_cache[sub.user_id] = get_user_app_badge_count(sub.user_id)

        payload_dict = dict(base_payload)
        payload_dict["badge_count"] = badge_cache[sub.user_id]
        payload_json = json.dumps(payload_dict, ensure_ascii=False)

        subscription_info = {
            "endpoint": sub.endpoint,
            "keys": {
                "p256dh": sub.p256dh,
                "auth": sub.auth,
            },
        }
        try:
            webpush(
                subscription_info=subscription_info,
                data=payload_json,
                vapid_private_key=vapid_obj,
                vapid_claims={"sub": claims_email},
                ttl=86400,
                timeout=10,
            )
            sent_ids.append(sub.id)
        except WebPushException as exc:
            status_code = getattr(exc.response, "status_code", None) if exc.response is not None else None
            resp_body = getattr(exc.response, "text", "") if exc.response is not None else ""
            if status_code in (404, 410):
                removed_ids.append(sub.id)
                logger.info("PushSubscription %s hết hạn (%s) — xóa khỏi DB.", sub.id, status_code)
            else:
                failed_count += 1
                err_detail = f"HTTP {status_code}: {resp_body or exc}"
                errors.append(err_detail[:220])
                logger.warning("Web Push tới subscription %s lỗi (%s): %s", sub.id, status_code, exc)
        except Exception as exc:
            failed_count += 1
            errors.append(str(exc)[:220])
            logger.warning("Web Push tới subscription %s lỗi không xác định: %s", sub.id, exc)

    if sent_ids:
        PushSubscription.objects.filter(id__in=sent_ids).update(last_used_at=timezone.now())
    if removed_ids:
        PushSubscription.objects.filter(id__in=removed_ids).delete()

    return {"sent": len(sent_ids), "failed": failed_count, "removed": len(removed_ids), "errors": errors}


def filter_users_for_push_category(user_ids: list[int], category: str | None) -> list[int]:
    """Lọc danh sách user_ids theo tùy chọn Web Push của từng nhân viên (mặc định bật)."""
    from .models import PUSH_CATEGORY_DEFAULTS, WebPushPreference

    if not user_ids or not category or category not in PUSH_CATEGORY_DEFAULTS:
        return user_ids

    disabled_user_ids: set[int] = set()
    prefs = WebPushPreference.objects.filter(user_id__in=user_ids).only("user_id", "categories")
    for pref in prefs:
        cats = pref.categories if isinstance(pref.categories, dict) else {}
        if category in cats and not bool(cats[category]):
            disabled_user_ids.add(int(pref.user_id))

    if not disabled_user_ids:
        return user_ids
    return [uid for uid in user_ids if uid not in disabled_user_ids]


def send_web_push_to_users(
    user_ids,
    title: str,
    body: str,
    url: str = "/",
    tag: str | None = None,
    extra_data: dict | None = None,
    category: str | None = None,
) -> None:
    """
    Gửi Web Push bất đồng bộ qua Celery (hoặc Thread fallback) để không làm chậm request chính.
    """
    from .models import PushSubscription

    clean_ids = list({int(uid) for uid in (user_ids or []) if uid})
    if not clean_ids:
        return

    clean_ids = filter_users_for_push_category(clean_ids, category)
    if not clean_ids:
        return

    # Thoát sớm nếu không có thiết bị nào đăng ký nhận push
    if not PushSubscription.objects.filter(user_id__in=clean_ids, is_active=True).exists():
        return

    from django.db import transaction

    def _dispatch():
        try:
            from .tasks import send_web_push_task
            send_web_push_task.delay(clean_ids, title, body, url, tag, extra_data)
        except Exception as exc:
            logger.debug("Celery enqueue lỗi, chuyển sang thread nền: %s", exc)
            t = threading.Thread(
                target=send_web_push_sync,
                args=(clean_ids, title, body, url, tag, extra_data),
                daemon=True,
            )
            t.start()

    # Đợi DB commit xong rồi mới đẩy Celery task để tránh đọc badge/dữ liệu chưa commit
    transaction.on_commit(_dispatch)


def get_omnichannel_push_recipients(
    company_id: int,
    assigned_to_id: int | None,
    view_all_perm: str,
    view_unassigned_perm: str,
) -> list[int]:
    """
    Trả về danh sách user_id nhận Web Push cho tin nhắn khách hàng từ Zalo / Facebook.
    - Đã phân công: gửi cho nhân viên phụ trách.
    - Chưa phân công: gửi cho nhân sự có quyền xem hội thoại chưa phân công / toàn bộ.
    """
    if assigned_to_id:
        return [int(assigned_to_id)]
    if not company_id:
        return []

    from django.db.models import Q
    from users.models import User

    return list(
        User.objects.filter(company_id=company_id, is_active=True)
        .filter(
            Q(role__permissions__code=view_all_perm)
            | Q(role__permissions__code=view_unassigned_perm)
            | Q(role__isnull=True, is_company_admin=True)
        )
        .values_list("id", flat=True)
        .distinct()
    )
