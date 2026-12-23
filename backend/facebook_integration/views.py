"""
facebook_integration/views.py
API Views cho module Facebook Multi-Page Inbox.
"""

import logging
import uuid
from django.core.files.storage import default_storage

from django.http import HttpResponse
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from users.permissions import ActionBasedPermission

from .models import (
    FacebookLead, FacebookMessage, FacebookPageConfig, QuickMediaAsset,
    FacebookLeadTag, FacebookLeadNote, FacebookQuickReply,
    FacebookPostRule, FacebookKeywordRule, FacebookBotActivityLog,
)
from core.pagination import InboxPagination
from .serializers import (
    FacebookLeadListSerializer,
    FacebookLeadSerializer,
    FacebookLeadUpdateSerializer,
    FacebookMessageSerializer,
    FacebookPageConfigSerializer,
    QuickMediaAssetSerializer,
    FacebookLeadTagSerializer,
    FacebookLeadNoteSerializer,
    FacebookQuickReplySerializer,
    FacebookPostRuleSerializer,
    FacebookKeywordRuleSerializer,
    FacebookBotActivityLogSerializer,
)
from .services import (
    add_or_update_backup_token,
    check_all_tokens_for_page,
    clear_facebook_token_alert_cooldown,
    convert_facebook_lead,
    debug_facebook_token,
    exchange_oauth_code_for_token,
    execute_with_fb_token_failover,
    extract_and_process_phone_fb,
    extract_and_process_phone_fb_regex,
    fb_get_page_published_posts,
    fb_get_page_published_posts_for_page,
    get_captured_post_id_redis,
    get_fb_oauth_user_profile,
    get_managed_pages,
    is_fb_token_invalid_error,
    process_fb_webhook_message,
    send_facebook_message,
    smart_extract_vn_phone,
    subscribe_app_to_page,
    sync_lead_messages,
    sync_page_conversations_history,
    validate_fb_page_token_live,
    verify_facebook_webhook_signature,
)

logger = logging.getLogger(__name__)


# ── Permission check helper ───────────────────────────────────────────────────

def check_facebook_module(company):
    """Kiểm tra công ty có được bật module Facebook không."""
    return getattr(company, "enable_facebook_integration", True)


# ── ViewSet: FacebookPageConfig ───────────────────────────────────────────────

class FacebookPageConfigViewSet(viewsets.ModelViewSet):
    """
    CRUD cấu hình Trang Facebook (Multi-Page).
    """
    serializer_class = FacebookPageConfigSerializer
    permission_classes = [IsAuthenticated, ActionBasedPermission]
    action_permissions = {
        "list": ["facebook.manage_config", "facebook.manage_bot", "facebook.view_inbox"],
        "retrieve": ["facebook.manage_config", "facebook.manage_bot", "facebook.view_inbox"],
        "create": "facebook.manage_config",
        "update": ["facebook.manage_config", "facebook.manage_bot"],
        "partial_update": ["facebook.manage_config", "facebook.manage_bot"],
        "destroy": "facebook.manage_config",
        "permanent_delete": "facebook.manage_config",
        "reconnect": "facebook.manage_config",
        "verify_token": "facebook.manage_config",
        "debug_token": "facebook.manage_config",
        "check_all_tokens": "facebook.manage_config",
        "set_system_token": "facebook.manage_config",
        "add_backup_token": "facebook.manage_config",
        "promote_backup_token": "facebook.manage_config",
        "remove_backup_token": "facebook.manage_config",
        "exchange_oauth_code": "facebook.manage_config",
        "select_page": "facebook.manage_config",
        "sync_history": ["facebook.manage_config", "facebook.view_inbox"],
        "subscribe_webhook": "facebook.manage_config",
        "published_posts": ["facebook.manage_bot", "facebook.manage_config"],
        "check_captured_post_id": ["facebook.manage_bot", "facebook.manage_config"],
    }

    def get_queryset(self):
        return FacebookPageConfig.objects.filter(company=self.request.user.company)

    def perform_create(self, serializer):
        company = self.request.user.company
        if not check_facebook_module(company):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Module Facebook chưa được kích hoạt cho công ty của bạn.")
        serializer.save(company=company)

    @action(detail=True, methods=["post"], url_path="verify-token")
    def verify_token(self, request, pk=None):
        """Kiểm tra Page Access Token có hợp lệ không thông qua Graph API /me."""
        config = self.get_object()
        if not config.page_access_token:
            return Response({"error": "Chưa có Page Access Token."}, status=status.HTTP_400_BAD_REQUEST)

        import requests as req
        from django.utils import timezone
        url = f"https://graph.facebook.com/v25.0/me"
        params = {"access_token": config.page_access_token, "fields": "id,name"}
        try:
            resp = req.get(url, params=params, timeout=8)
            data = resp.json()
            if "error" in data:
                err = data["error"]
                if is_fb_token_invalid_error(err):
                    config.token_status = FacebookPageConfig.TOKEN_STATUS_INVALID
                config.token_last_error = str(err.get("message", "Token không hợp lệ."))[:500]
                config.token_last_checked_at = timezone.now()
                config.save(update_fields=["token_status", "token_last_error", "token_last_checked_at"])
                return Response(
                    {"error": err.get("message", "Token không hợp lệ.")},
                    status=status.HTTP_400_BAD_REQUEST
                )
            # Cập nhật page_id và page_name từ Graph API
            config.page_id = data.get("id", config.page_id)
            config.page_name = data.get("name", config.page_name)
            config.token_status = FacebookPageConfig.TOKEN_STATUS_ACTIVE
            config.token_last_error = ""
            config.token_last_checked_at = timezone.now()
            config.save(update_fields=["page_id", "page_name", "token_status", "token_last_error", "token_last_checked_at"])
            return Response({
                "detail": f"Token hợp lệ! Trang Facebook: {config.page_name} (ID: {config.page_id})",
                "data": FacebookPageConfigSerializer(config).data,
            })
        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=["post"], url_path="debug-token")
    def debug_token(self, request, pk=None):
        """
        Dùng /debug_token để kiểm tra chi tiết thông tin token:
        thời hạn, loại token (PAGE/USER), danh sách quyền.
        """
        config = self.get_object()
        if not config.page_access_token:
            return Response({"error": "Chưa có Page Access Token."}, status=status.HTTP_400_BAD_REQUEST)

        app_id = config.get_app_id()
        app_secret = config.get_app_secret()
        if not app_id or not app_secret:
            return Response(
                {"error": "Chưa cấu hình App ID / App Secret. Vui lòng cấu hình trước."},
                status=status.HTTP_400_BAD_REQUEST
            )

        result = debug_facebook_token(app_id, app_secret, config.page_access_token)
        if not result.get("success"):
            return Response({"error": result.get("error")}, status=status.HTTP_400_BAD_REQUEST)

        from django.utils import timezone
        import datetime
        # Cập nhật token_expires_at nếu có thông tin từ Meta
        expires_at_unix = result.get("expires_at", 0)
        if expires_at_unix and expires_at_unix > 0:
            config.token_expires_at = timezone.datetime.fromtimestamp(
                expires_at_unix, tz=datetime.timezone.utc
            )
        else:
            config.token_expires_at = None  # Page Token: không hết hạn

        is_valid = bool(result.get("is_valid"))
        config.token_status = FacebookPageConfig.TOKEN_STATUS_ACTIVE if is_valid else FacebookPageConfig.TOKEN_STATUS_INVALID
        config.token_last_error = "" if is_valid else "Meta /debug_token báo Token không còn hợp lệ."
        config.token_last_checked_at = timezone.now()
        config.save(update_fields=["token_expires_at", "token_status", "token_last_error", "token_last_checked_at"])

        return Response({
            "is_valid": is_valid,
            "token_type": result["type"],
            "expires_at_unix": expires_at_unix,
            "token_expires_at_display": FacebookPageConfigSerializer(config).data.get("token_expires_at_display"),
            "scopes": result["scopes"],
            "app_id": result["app_id"],
            "is_token_near_expiry": config.is_token_near_expiry,
        })

    @action(detail=True, methods=["post"], url_path="check-all-tokens")
    def check_all_tokens(self, request, pk=None):
        """Kiểm tra trực tiếp sức khỏe Token chính + tất cả Token dự phòng, tự xoay nếu cần."""
        config = self.get_object()
        res = check_all_tokens_for_page(config, notify_on_issue=False)
        config.refresh_from_db()
        detail = f"Đã kiểm tra Token chính và {res['total_backup_count']} Token dự phòng."
        if res.get("auto_promoted_to"):
            detail = (
                f"Token chính cũ đã lỗi! Hệ thống đã tự động chuyển sang Token dự phòng "
                f"'{res['auto_promoted_to']}'."
            )
        elif not res.get("primary_valid"):
            detail = "Cảnh báo: Token chính đang không hợp lệ và chưa có Token dự phòng khả dụng."
        return Response({
            "detail": detail,
            "summary": res,
            "data": FacebookPageConfigSerializer(config).data,
        })

    @action(detail=True, methods=["post"], url_path="set-system-token")
    def set_system_token(self, request, pk=None):
        """
        Nhập trực tiếp System User Token (hoặc Page Token thủ công) cho Trang Facebook:
        - mode='primary': Đặt làm Token chính (tùy chọn giữ Token chính cũ làm dự phòng).
        - mode='backup': Thêm vào danh sách Token dự phòng tự xoay.
        Hệ thống tự kiểm tra token qua Graph API trước khi lưu.
        """
        from django.utils import timezone

        config = self.get_object()
        raw_token = (request.data.get("token") or "").strip()
        mode = (request.data.get("mode") or "primary").strip().lower()
        source = (request.data.get("token_source") or FacebookPageConfig.TOKEN_SOURCE_SYSTEM_USER).strip()
        label = (request.data.get("label") or "").strip()
        demote_old = request.data.get("demote_old_to_backup", True)

        if mode not in ("primary", "backup"):
            return Response({"error": "Chế độ mode phải là 'primary' hoặc 'backup'."}, status=status.HTTP_400_BAD_REQUEST)
        if source not in (
            FacebookPageConfig.TOKEN_SOURCE_SYSTEM_USER,
            FacebookPageConfig.TOKEN_SOURCE_OAUTH,
            FacebookPageConfig.TOKEN_SOURCE_MANUAL,
        ):
            source = FacebookPageConfig.TOKEN_SOURCE_SYSTEM_USER
        if not raw_token:
            return Response({"error": "Vui lòng dán chuỗi System User Token / Page Access Token."}, status=status.HTTP_400_BAD_REQUEST)

        # Kiểm tra trực tiếp Token với Meta Graph API
        app_id = config.get_app_id()
        app_secret = config.get_app_secret()
        check = validate_fb_page_token_live(raw_token, app_id=app_id, app_secret=app_secret)
        if not check.get("valid"):
            return Response(
                {"error": f"Token không hợp lệ hoặc không thể xác thực với Meta: {check.get('error')}"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        token_page_id = str(check.get("page_id") or "")
        token_page_name = check.get("page_name") or ""
        token_avatar = check.get("page_avatar") or ""

        if config.page_id and token_page_id and str(config.page_id) != token_page_id:
            return Response(
                {
                    "error": (
                        f"Token này thuộc Trang '{token_page_name}' (ID: {token_page_id}), "
                        f"không khớp với Trang hiện tại '{config.page_name}' (ID: {config.page_id})."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        default_label = "System User (Meta BM)" if source == FacebookPageConfig.TOKEN_SOURCE_SYSTEM_USER else (token_page_name or "Token thủ công")
        final_label = label or default_label
        added_by = getattr(request.user, "full_name", "") or request.user.username

        if not config.page_id and token_page_id:
            config.page_id = token_page_id
        if token_page_name and (not config.page_name or config.page_name.startswith("Trang mới")):
            config.page_name = token_page_name
        if token_avatar and not config.page_avatar:
            config.page_avatar = token_avatar
        config.save(update_fields=["page_id", "page_name", "page_avatar"])

        if mode == "backup":
            res = add_or_update_backup_token(
                config,
                token=raw_token,
                source=source,
                label=final_label,
                expires_at=check.get("expires_at"),
                added_by=added_by,
            )
            updated_cfg = res["config"]
            msg_detail = (
                "Token đã trùng với Token chính và đã được làm mới trạng thái."
                if res["action"] == "refreshed_primary"
                else f"Đã thêm Token dự phòng '{final_label}' thành công!"
            )
            return Response({
                "detail": msg_detail,
                "data": FacebookPageConfigSerializer(updated_cfg).data,
            })

        # mode == "primary"
        old_primary = (config.page_access_token or "").strip()
        if demote_old and old_primary and old_primary != raw_token and config.token_status != FacebookPageConfig.TOKEN_STATUS_INVALID:
            add_or_update_backup_token(
                config,
                token=old_primary,
                source=config.token_source or FacebookPageConfig.TOKEN_SOURCE_OAUTH,
                label=config.token_account_name or "Token chính cũ",
                expires_at=config.token_expires_at,
                added_by=added_by,
            )
            config.refresh_from_db()

        # Nếu token mới nằm sẵn trong danh sách dự phòng thì gỡ khỏi backup để tránh trùng
        cleaned_backups = [
            b for b in (config.backup_tokens or [])
            if isinstance(b, dict) and (b.get("token") or "").strip() != raw_token
        ]

        config.page_access_token = raw_token
        config.token_source = source
        config.token_account_name = final_label[:255]
        config.token_expires_at = check.get("expires_at")
        config.token_status = FacebookPageConfig.TOKEN_STATUS_ACTIVE
        config.token_last_error = ""
        config.token_last_checked_at = timezone.now()
        config.backup_tokens = cleaned_backups
        config.save(update_fields=[
            "page_access_token", "token_source", "token_account_name",
            "token_expires_at", "token_status", "token_last_error",
            "token_last_checked_at", "backup_tokens", "updated_at",
        ])
        clear_facebook_token_alert_cooldown(config.id)

        if config.page_id:
            subscribe_app_to_page(config.page_id, raw_token)

        return Response({
            "detail": f"Đã lưu '{final_label}' làm Token chính cho Trang {config.page_name}!",
            "data": FacebookPageConfigSerializer(config).data,
        })

    @action(detail=True, methods=["post"], url_path="add-backup-token")
    def add_backup_token(self, request, pk=None):
        """Alias tiện ích để thêm nhanh Token dự phòng thủ công hoặc từ System User."""
        mutable_data = request.data.copy()
        mutable_data["mode"] = "backup"
        request._full_data = mutable_data
        return self.set_system_token(request, pk=pk)

    @action(detail=True, methods=["post"], url_path="promote-backup-token")
    def promote_backup_token(self, request, pk=None):
        """Đôn 1 Token dự phòng lên làm Token chính (đẩy Token chính hiện tại xuống dự phòng nếu còn)."""
        from django.db import transaction
        from django.utils import timezone
        from django.utils.dateparse import parse_datetime

        config = self.get_object()
        backup_id = (request.data.get("backup_id") or "").strip()
        if not backup_id:
            return Response({"error": "Thiếu backup_id."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            cfg = FacebookPageConfig.objects.select_for_update().get(pk=config.pk)
            backups = list(cfg.backup_tokens or [])
            target_idx = next(
                (i for i, b in enumerate(backups) if isinstance(b, dict) and b.get("id") == backup_id),
                None,
            )
            if target_idx is None:
                return Response({"error": "Không tìm thấy Token dự phòng cần chuyển."}, status=status.HTTP_404_NOT_FOUND)

            chosen = dict(backups.pop(target_idx))
            chosen_tok = (chosen.get("token") or "").strip()
            if not chosen_tok:
                return Response({"error": "Token dự phòng bị trống."}, status=status.HTTP_400_BAD_REQUEST)

            old_primary = (cfg.page_access_token or "").strip()
            if old_primary and old_primary != chosen_tok:
                backups.append({
                    "id": uuid.uuid4().hex[:12],
                    "token": old_primary,
                    "source": cfg.token_source or FacebookPageConfig.TOKEN_SOURCE_OAUTH,
                    "label": cfg.token_account_name or "Token chính cũ",
                    "status": cfg.token_status if cfg.token_status == FacebookPageConfig.TOKEN_STATUS_INVALID else FacebookPageConfig.TOKEN_STATUS_ACTIVE,
                    "expires_at": cfg.token_expires_at.isoformat() if cfg.token_expires_at else None,
                    "last_error": cfg.token_last_error or "",
                    "added_at": timezone.now().isoformat(),
                    "added_by": getattr(request.user, "full_name", "") or request.user.username,
                    "last_used_at": None,
                })

            exp_raw = chosen.get("expires_at")
            cfg.page_access_token = chosen_tok
            cfg.token_source = chosen.get("source") or FacebookPageConfig.TOKEN_SOURCE_OAUTH
            cfg.token_account_name = chosen.get("label") or "Token dự phòng"
            cfg.token_expires_at = parse_datetime(exp_raw) if isinstance(exp_raw, str) and exp_raw else None
            cfg.token_status = chosen.get("status") if chosen.get("status") in (
                FacebookPageConfig.TOKEN_STATUS_ACTIVE, FacebookPageConfig.TOKEN_STATUS_INVALID
            ) else FacebookPageConfig.TOKEN_STATUS_ACTIVE
            cfg.token_last_error = chosen.get("last_error", "")
            cfg.backup_tokens = backups
            cfg.save(update_fields=[
                "page_access_token", "token_source", "token_account_name",
                "token_expires_at", "token_status", "token_last_error",
                "backup_tokens", "updated_at",
            ])
            clear_facebook_token_alert_cooldown(cfg.id)

        if cfg.page_id:
            subscribe_app_to_page(cfg.page_id, cfg.page_access_token)

        return Response({
            "detail": f"Đã chuyển '{cfg.token_account_name}' lên làm Token chính!",
            "data": FacebookPageConfigSerializer(cfg).data,
        })

    @action(detail=True, methods=["post"], url_path="remove-backup-token")
    def remove_backup_token(self, request, pk=None):
        """Xóa 1 Token dự phòng khỏi danh sách."""
        from django.db import transaction

        config = self.get_object()
        backup_id = (request.data.get("backup_id") or "").strip()
        if not backup_id:
            return Response({"error": "Thiếu backup_id."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            cfg = FacebookPageConfig.objects.select_for_update().get(pk=config.pk)
            before_len = len(cfg.backup_tokens or [])
            backups = [
                b for b in (cfg.backup_tokens or [])
                if isinstance(b, dict) and b.get("id") != backup_id
            ]
            if len(backups) == before_len:
                return Response({"error": "Không tìm thấy Token dự phòng."}, status=status.HTTP_404_NOT_FOUND)
            cfg.backup_tokens = backups
            cfg.save(update_fields=["backup_tokens", "updated_at"])

        return Response({
            "detail": "Đã xóa Token dự phòng.",
            "data": FacebookPageConfigSerializer(cfg).data,
        })

    @action(detail=True, methods=["get"], url_path="published-posts")
    def published_posts(self, request, pk=None):
        """Lấy danh sách bài viết gần đây của Fanpage để chọn nhanh."""
        config = self.get_object()
        if not config.has_any_valid_token:
            return Response({"error": "Chưa có Page Access Token."}, status=status.HTTP_400_BAD_REQUEST)
        posts = fb_get_page_published_posts_for_page(config, limit=30)
        return Response({"posts": posts})

    @action(detail=True, methods=["post"], url_path="scan-comments")
    def scan_comments(self, request, pk=None):
        """Quét và tự động phản hồi các bình luận mới cho Trang này."""
        config = self.get_object()
        from facebook_integration.services import scan_and_reply_page_comments
        res = scan_and_reply_page_comments(config)
        return Response({
            "status": "success",
            "message": f"Quét hoàn tất: Đã trả lời {res.get('processed', 0)} bình luận mới, bỏ qua {res.get('skipped', 0)} bình luận đã xử lý.",
            "data": res
        })

    @action(detail=True, methods=["get"], url_path="check-captured-post-id")
    def check_captured_post_id(self, request, pk=None):
        """Kiểm tra xem có Post ID nào vừa bắt được từ comment 'POSTID' không."""
        config = self.get_object()
        if not config.page_id:
            return Response({"success": False, "id": None})
        captured_id = get_captured_post_id_redis(config.page_id)
        if captured_id:
            return Response({"success": True, "id": captured_id})
        return Response({"success": False, "id": None})

    @action(detail=False, methods=["post"], url_path="exchange-oauth-code")
    def exchange_oauth_code(self, request):
        """
        Nhận Authorization Code từ Frontend,
        đổi lấy User Access Token → lấy danh sách Trang Facebook quản lý.
        Trả về list các trang để user chọn trang muốn kết nối.
        """
        config_id = request.data.get("config_id")
        code = request.data.get("code")
        redirect_uri = request.data.get("redirect_uri")
        
        if not code or not redirect_uri:
            return Response({"error": "Thiếu code hoặc redirect_uri từ Facebook Login."}, status=status.HTTP_400_BAD_REQUEST)

        # Lấy config
        if config_id:
            config = FacebookPageConfig.objects.filter(
                company=request.user.company, id=config_id
            ).first()
        else:
            config = FacebookPageConfig.objects.filter(
                company=request.user.company
            ).order_by("-id").first()

        if not config:
            return Response({"error": "Chưa có cấu hình Facebook nào. Hãy tạo trước."}, status=status.HTTP_400_BAD_REQUEST)

        app_id = config.get_app_id()
        app_secret = config.get_app_secret()
        if not app_id or not app_secret:
            return Response(
                {"error": "Chưa cấu hình App ID/Secret. Vui lòng nhập hoặc dùng cấu hình hệ thống."},
                status=status.HTTP_400_BAD_REQUEST
            )

        # 1. Đổi authorization code → user token
        exchange_result = exchange_oauth_code_for_token(app_id, app_secret, code, redirect_uri)
        if not exchange_result.get("success"):
            return Response({"error": exchange_result.get("error")}, status=status.HTTP_400_BAD_REQUEST)

        long_lived_token = exchange_result["access_token"]
        oauth_user = get_fb_oauth_user_profile(long_lived_token)

        # 2. Lấy danh sách Trang Facebook user quản lý
        pages = get_managed_pages(long_lived_token)
        if not pages:
            return Response(
                {"error": "Không tìm thấy Trang Facebook nào. Tài khoản này có thể không quản lý trang nào."},
                status=status.HTTP_400_BAD_REQUEST
            )

        return Response({
            "detail": f"Đăng nhập thành công! Tìm thấy {len(pages)} Trang Facebook.",
            "pages": pages,
            "config_id": config.id,
            "oauth_user_name": oauth_user.get("name", ""),
        })

    @action(detail=True, methods=["post"], url_path="select-page")
    def select_page(self, request, pk=None):
        """
        Sau khi user chọn trang từ danh sách /exchange-oauth-code:
        - mode='primary' (mặc định): Lưu làm Token chính (tự giữ Token chính cũ sang dự phòng nếu còn sống).
        - mode='backup': Lưu vào danh sách Token dự phòng tự xoay mà không ghi đè Token chính.
        """
        from django.utils import timezone

        config = self.get_object()
        page_id = request.data.get("page_id")
        page_name = request.data.get("page_name", "")
        page_access_token = (request.data.get("access_token") or "").strip()
        mode = (request.data.get("mode") or "primary").strip().lower()
        account_label = (request.data.get("account_label") or "").strip()
        page_avatar = request.data.get("picture", {})
        if isinstance(page_avatar, dict):
            page_avatar = page_avatar.get("data", {}).get("url", "")

        if not page_id or not page_access_token:
            return Response({"error": "Thiếu page_id hoặc access_token."}, status=status.HTTP_400_BAD_REQUEST)

        added_by = getattr(request.user, "full_name", "") or request.user.username
        resolved_label = account_label or (f"FB OAuth ({added_by})" if added_by else "Facebook Login")

        if mode == "backup":
            if config.page_id and str(config.page_id) != str(page_id):
                return Response(
                    {
                        "error": (
                            f"Bạn vừa chọn Trang '{page_name}' (ID: {page_id}), "
                            f"không khớp với Trang hiện tại '{config.page_name}' (ID: {config.page_id})."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not config.page_id:
                config.page_id = page_id
            if page_name and not config.page_name:
                config.page_name = page_name
            if page_avatar and not config.page_avatar:
                config.page_avatar = page_avatar
            config.save(update_fields=["page_id", "page_name", "page_avatar"])

            res = add_or_update_backup_token(
                config,
                token=page_access_token,
                source=FacebookPageConfig.TOKEN_SOURCE_OAUTH,
                label=resolved_label,
                expires_at=None,
                added_by=added_by,
            )
            subscribe_app_to_page(page_id, page_access_token)
            updated_cfg = res["config"]
            msg_detail = (
                f"Token từ '{resolved_label}' trùng với Token chính và đã được làm mới."
                if res["action"] == "refreshed_primary"
                else f"Đã thêm Token dự phòng từ '{resolved_label}' cho Trang {updated_cfg.page_name}!"
            )
            return Response({
                "detail": msg_detail,
                "data": FacebookPageConfigSerializer(updated_cfg).data,
            })

        # mode == 'primary': giữ lại Token chính cũ hợp lệ vào backup nếu khác token mới
        old_primary = (config.page_access_token or "").strip()
        if old_primary and old_primary != page_access_token and config.token_status != FacebookPageConfig.TOKEN_STATUS_INVALID:
            add_or_update_backup_token(
                config,
                token=old_primary,
                source=config.token_source or FacebookPageConfig.TOKEN_SOURCE_OAUTH,
                label=config.token_account_name or "Token chính cũ",
                expires_at=config.token_expires_at,
                added_by=added_by,
            )
            config.refresh_from_db()

        cleaned_backups = [
            b for b in (config.backup_tokens or [])
            if isinstance(b, dict) and (b.get("token") or "").strip() != page_access_token
        ]

        config.page_id = page_id
        config.page_name = page_name or config.page_name
        config.page_access_token = page_access_token
        config.page_avatar = page_avatar or config.page_avatar or ""
        config.token_expires_at = None  # Page Access Token từ OAuth = không hết hạn định kỳ
        config.token_source = FacebookPageConfig.TOKEN_SOURCE_OAUTH
        config.token_account_name = resolved_label[:255]
        config.token_status = FacebookPageConfig.TOKEN_STATUS_ACTIVE
        config.token_last_error = ""
        config.token_last_checked_at = timezone.now()
        config.backup_tokens = cleaned_backups
        config.save(update_fields=[
            "page_id", "page_name", "page_access_token", "page_avatar",
            "token_expires_at", "token_source", "token_account_name",
            "token_status", "token_last_error", "token_last_checked_at", "backup_tokens",
        ])
        clear_facebook_token_alert_cooldown(config.id)

        # TỰ ĐỘNG ĐĂNG KÝ APP VÀO PAGE (Subscribe)
        sub_res = subscribe_app_to_page(page_id, page_access_token)
        if not sub_res.get("success"):
            logger.warning(f"Could not auto-subscribe app to page {page_id}: {sub_res.get('error')}")

        return Response({
            "detail": f"Đã kết nối Trang Facebook: {config.page_name} (ID: {config.page_id}) thành công!",
            "data": FacebookPageConfigSerializer(config).data,
        })

    @action(detail=True, methods=["post"], url_path="sync-history")
    def sync_history(self, request, pk=None):
        """
        Đồng bộ lịch sử hội thoại và tin nhắn từ Facebook Graph API.
        Nhận tham số max_conversations, limit_messages từ request.
        """
        config = self.get_object()
        if not config.has_any_valid_token or not config.page_id:
            return Response(
                {"error": "Trang Facebook chưa được kết nối Page Access Token hợp lệ."},
                status=status.HTTP_400_BAD_REQUEST
            )

        max_conversations = int(request.data.get("max_conversations", 100))
        limit_messages = int(request.data.get("limit_messages", 50))

        try:
            res = sync_page_conversations_history(config, max_conversations=max_conversations, limit_messages=limit_messages)
            return Response({
                "detail": f"Đã đồng bộ thành công {res['synced_conversations']} hội thoại và {res['synced_messages']} tin nhắn cho Trang {config.page_name}.",
                "data": res
            })
        except Exception as e:
            logger.error(f"[SyncHistory Action] Lỗi: {e}")
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def perform_destroy(self, instance):
        """Soft delete: Ngắt kết nối Trang (is_active=False) để giữ an toàn toàn bộ lịch sử hội thoại/tin nhắn."""
        instance.is_active = False
        instance.page_access_token = ""
        instance.token_status = FacebookPageConfig.TOKEN_STATUS_MISSING
        instance.token_last_error = ""
        instance.backup_tokens = []
        instance.save(update_fields=[
            "is_active", "page_access_token", "token_status", "token_last_error", "backup_tokens", "updated_at",
        ])

    @action(detail=True, methods=["delete", "post"], url_path="permanent-delete")
    def permanent_delete(self, request, pk=None):
        """Xóa vĩnh viễn Trang và toàn bộ hội thoại/tin nhắn liên quan (chỉ dùng khi thực sự cần)."""
        instance = self.get_object()
        page_name = instance.page_name
        leads_count = instance.leads.count()
        instance.delete()
        return Response({
            "detail": f"Đã xóa vĩnh viễn Trang {page_name} và {leads_count} hội thoại liên quan."
        })

    @action(detail=True, methods=["post"], url_path="reconnect")
    def reconnect(self, request, pk=None):
        """Khôi phục trạng thái hoạt động cho Trang (is_active=True)."""
        instance = self.get_object()
        instance.is_active = True
        instance.save(update_fields=["is_active", "updated_at"])
        return Response({
            "detail": f"Đã khôi phục kết nối cho Trang {instance.page_name}.",
            "data": FacebookPageConfigSerializer(instance).data
        })




# ── ViewSet: FacebookLead ─────────────────────────────────────────────────────

class FacebookLeadViewSet(mixins.UpdateModelMixin, mixins.DestroyModelMixin, viewsets.ReadOnlyModelViewSet):
    """
    Danh sách hội thoại Facebook và chi tiết.
    Yêu cầu quyền: facebook.view_inbox
    """
    permission_classes = [IsAuthenticated, ActionBasedPermission]
    pagination_class = InboxPagination
    action_permissions = {
        "destroy": "facebook.delete_conversation",
        "send_message": "facebook.chat",
        "create_customer": "facebook.create_customer",
        "assign": "facebook.assign",
        "mark_all_read": "facebook.view_inbox",
    }

    def get_queryset(self):
        user = self.request.user
        qs = FacebookLead.objects.filter(company=user.company).select_related(
            "page_config", "customer", "assigned_to"
        )

        # ── Cơ chế tầm nhìn giới hạn (giống Pancake) ─────────────────────────
        # Admin công ty và Superuser luôn thấy tất cả hội thoại
        # Nhân viên có quyền "facebook.view_all_inbox" thấy tất cả hội thoại
        # Nhân viên có quyền "facebook.view_unassigned_inbox" thấy: Chưa phân công + Đã phân công cho chính mình
        # Nhân viên KHÔNG có quyền đó chỉ thấy: Đã phân công cho chính mình
        is_admin = user.is_superuser or user.is_company_admin
        if not is_admin:
            has_view_all = (
                user.role and user.role.permissions.filter(code="facebook.view_all_inbox").exists()
            )
            if not has_view_all:
                from django.db.models import Q
                has_view_unassigned = (
                    user.role and user.role.permissions.filter(code="facebook.view_unassigned_inbox").exists()
                )
                if has_view_unassigned:
                    qs = qs.filter(Q(assigned_to__isnull=True) | Q(assigned_to=user))
                else:
                    qs = qs.filter(assigned_to=user)
        # ─────────────────────────────────────────────────────────────────────

        show_inactive = self.request.query_params.get("show_inactive")
        if show_inactive != "true":
            qs = qs.filter(page_config__is_active=True)


        page_config_id = self.request.query_params.get("page_config")
        if page_config_id and page_config_id != "all":
            qs = qs.filter(page_config_id=page_config_id)

        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q
            qs = qs.filter(
                Q(fb_user_name__icontains=search) |
                Q(last_message_preview__icontains=search) |
                Q(detected_phone__icontains=search) |
                Q(detected_email__icontains=search) |
                Q(detected_address__icontains=search) |
                Q(customer__name__icontains=search) |
                Q(customer__phone__icontains=search)
            )

        is_archived_param = self.request.query_params.get("is_archived")
        if is_archived_param == "true":
            qs = qs.filter(is_archived=True)
        else:
            qs = qs.filter(is_archived=False)

        is_starred_param = self.request.query_params.get("is_starred")
        if is_starred_param == "true":
            qs = qs.filter(is_starred=True)

        tag_id = self.request.query_params.get("tag_id")
        if tag_id and tag_id != "all":
            qs = qs.filter(tags__id=tag_id)

        assigned_to = self.request.query_params.get("assigned_to")
        if assigned_to:
            if assigned_to == "me":
                qs = qs.filter(assigned_to=self.request.user)
            elif assigned_to == "unassigned":
                qs = qs.filter(assigned_to__isnull=True)
            elif assigned_to != "all":
                qs = qs.filter(assigned_to_id=assigned_to)

        has_phone = self.request.query_params.get("has_phone")
        if has_phone == "true":
            qs = qs.exclude(detected_phone__isnull=True).exclude(detected_phone="")
        elif has_phone == "false":
            qs = qs.filter(detected_phone__isnull=True) | qs.filter(detected_phone="")

        has_unread = self.request.query_params.get("has_unread")
        if has_unread == "true":
            qs = qs.filter(has_unread_message=True)

        conv_status = self.request.query_params.get("status")
        if conv_status == "not_added":
            qs = qs.filter(is_customer_converted=False)
        elif conv_status == "converted":
            qs = qs.filter(is_customer_converted=True)

        from django.db.models import Subquery, OuterRef
        latest_sender_sq = Subquery(
            FacebookMessage.objects.filter(lead=OuterRef("pk"))
            .order_by("-created_at")
            .values("sender_type")[:1]
        )
        qs = qs.annotate(latest_sender=latest_sender_sq)

        reply_filter = self.request.query_params.get("reply_filter")
        if reply_filter == "unanswered":
            qs = qs.filter(latest_sender="customer")
        elif reply_filter == "read_unanswered":
            qs = qs.filter(latest_sender="customer", has_unread_message=False)

        sort_by = self.request.query_params.get("sort_by")
        if sort_by == "waiting_longest":
            if not reply_filter:
                qs = qs.filter(latest_sender="customer")
            return qs.order_by("last_message_at").distinct()
        elif sort_by == "time_asc":
            return qs.order_by("last_message_at").distinct()
        else:
            return qs.order_by("-last_message_at").distinct()

    def get_serializer_class(self):
        if self.action in ["update", "partial_update"]:
            return FacebookLeadUpdateSerializer
        if self.action == "retrieve":
            return FacebookLeadSerializer
        return FacebookLeadListSerializer

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.has_unread_message or (instance.unread_count and instance.unread_count > 0):
            instance.has_unread_message = False
            instance.unread_count = 0
            instance.save(update_fields=["has_unread_message", "unread_count"])
        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    def destroy(self, request, *args, **kwargs):
        has_perm = (
            request.user.is_superuser
            or request.user.is_company_admin
            or (request.user.role and request.user.role.permissions.filter(code="facebook.delete_conversation").exists())
        )
        if not has_perm:
            return Response(
                {"error": "Bạn không có quyền xóa hội thoại Facebook. Vui lòng liên hệ quản trị viên để được cấp quyền."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"], url_path="send-message")
    def send_message(self, request, pk=None):
        """Gửi tin nhắn từ Trang Facebook tới khách hàng."""
        lead = self.get_object()
        text = request.data.get("text", "").strip()
        attachment_url = request.data.get("attachment_url")
        file_obj = request.FILES.get("file")
        request_phone = request.data.get("request_phone") in ["true", "True", True, 1, "1"]
        request_email = request.data.get("request_email") in ["true", "True", True, 1, "1"]

        config = lead.page_config
        quick_replies = []

        if request_phone and request_email and not text:
            p_tpl = config.request_phone_template if config and config.request_phone_template else "Dạ chào bạn, bạn cho mình xin số điện thoại liên hệ với ạ ❤️"
            e_tpl = config.request_email_template if config and config.request_email_template else "Dạ bạn cho mình xin địa chỉ Email để bên em gửi catalogue và thông tin cho mình nhé 📧"
            text = f"{p_tpl.strip()}\n{e_tpl.strip()}"
            quick_replies = [{"content_type": "user_phone_number"}, {"content_type": "user_email"}]
        elif request_phone:
            if not text:
                text = config.request_phone_template if config and config.request_phone_template else "Dạ chào bạn, bạn cho mình xin số điện thoại liên hệ với ạ ❤️"
            quick_replies = [{"content_type": "user_phone_number"}]
        elif request_email:
            if not text:
                text = config.request_email_template if config and config.request_email_template else "Dạ bạn cho mình xin địa chỉ Email để bên em gửi catalogue và thông tin cho mình nhé 📧"
            quick_replies = [{"content_type": "user_email"}]

        if not text and not attachment_url and not file_obj and not quick_replies:
            return Response({"error": "Vui lòng nhập nội dung hoặc chọn file/ảnh đính kèm."}, status=status.HTTP_400_BAD_REQUEST)

        saved_file_url = ""
        attachment_type = request.data.get("attachment_type") or "image"

        if file_obj:
            if file_obj.content_type and file_obj.content_type.startswith("image/"):
                attachment_type = "image"
            else:
                attachment_type = "file"

            try:
                ext = file_obj.name.split(".")[-1] if "." in file_obj.name else "bin"
                saved_path = default_storage.save(f"facebook_attachments/{uuid.uuid4().hex}.{ext}", file_obj)
                saved_file_url = default_storage.url(saved_path)
            except Exception as e:
                logger.error(f"[Facebook] Lỗi lưu file local: {e}")

        if not file_obj and attachment_url and ("/media/" in attachment_url or attachment_url.startswith("/media/")):
            try:
                rel_path = attachment_url.split("/media/")[-1]
                if default_storage.exists(rel_path):
                    file_obj = default_storage.open(rel_path, "rb")
                    if not getattr(file_obj, "name", None):
                        file_obj.name = rel_path.split("/")[-1]
            except Exception as e:
                logger.error(f"[Facebook] Lỗi mở local file từ attachment_url: {e}")

        result = execute_with_fb_token_failover(
            config,
            lambda tok: send_facebook_message(
                page_access_token=tok,
                recipient_psid=lead.fb_user_id,
                message_text=text,
                attachment_url=attachment_url if not file_obj else None,
                file_obj=file_obj,
                attachment_type=attachment_type,
                quick_replies=quick_replies or None,
                page_id=str(config.page_id) if config.page_id else None,
            ),
        )

        if result.get("success"):
            msg = FacebookMessage.objects.create(
                lead=lead,
                fb_message_id=result.get("message_id"),
                sender_type="page",
                text=text,
                attachment_url=saved_file_url or attachment_url or "",
                attachment_type=attachment_type if (saved_file_url or file_obj or attachment_url) else "",
                sender_role="sale",
                sender_name=getattr(request.user, 'fullname', request.user.username),
            )
            lead.last_message_at = msg.created_at
            lead.last_message_preview = (text or "[Đính kèm]")[:255]
            lead.save(update_fields=["last_message_at", "last_message_preview"])
            return Response(FacebookMessageSerializer(msg).data, status=status.HTTP_201_CREATED)
        else:
            return Response({"error": result.get("error")}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=["post"], url_path="sync-messages")
    def sync_messages(self, request, pk=None):
        """
        Đồng bộ tin nhắn bị thiếu cho hội thoại này từ Facebook Graph API.
        Dùng khi Meta AI Business đã bật và chặn webhook, khiến tin nhắn
        của khách không được nhận về hệ thống.
        """
        lead = self.get_object()
        limit_messages = int(request.data.get("limit_messages", 100))
        try:
            res = sync_lead_messages(lead, limit_messages=limit_messages)
            new_count = res["synced_messages"]
            if new_count > 0:
                detail = f"Đã đồng bộ {new_count} tin nhắn mới cho hội thoại này."
            else:
                detail = "Hội thoại đã cập nhật đầy đủ, không có tin nhắn mới nào cần đồng bộ."
            return Response({
                "detail": detail,
                "data": res,
            })
        except Exception as e:
            logger.error(f"[SyncMessages Action] Lead {pk}: {e}")
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=["post"], url_path="mark-all-read")
    def mark_all_read(self, request):
        """Đánh dấu tất cả hội thoại Facebook chưa đọc (trong phạm vi quyền) là đã đọc."""
        qs = self.get_queryset().filter(has_unread_message=True)
        page_config_id = request.data.get("page_config")
        if page_config_id and str(page_config_id) != "all":
            qs = qs.filter(page_config_id=page_config_id)
        updated = qs.update(has_unread_message=False, unread_count=0)
        return Response({
            "detail": f"Đã đánh dấu {updated} hội thoại Facebook là đã đọc.",
            "updated": updated,
        })

    @action(detail=True, methods=["post"], url_path="rescan-phone")
    def rescan_phone(self, request, pk=None):
        """Quét lại tất cả tin nhắn cũ để tìm SĐT, Email, Địa chỉ."""
        lead = self.get_object()
        
        messages = lead.messages.filter(sender_type="customer").order_by("-created_at")
        text_pool = "\n".join([m.text for m in messages if m.text])
        # Dùng Regex trực tiếp (không qua AI) để kết quả đồng bộ ngay lập tức
        phone = extract_and_process_phone_fb_regex(lead, text_pool)
        
        if phone or lead.detected_email or lead.detected_address:
            return Response({
                "detail": f"Đã quét thành công. SĐT: {lead.detected_phone or '---'}, Email: {lead.detected_email or '---'}, Địa chỉ: {lead.detected_address or '---'}",
                "phone": lead.detected_phone,
                "email": lead.detected_email,
                "address": lead.detected_address
            })
        
        return Response(
            {"error": "Không tìm thấy thông tin liên hệ nào trong lịch sử tin nhắn của hội thoại này."},
            status=status.HTTP_400_BAD_REQUEST
        )

    @action(detail=False, methods=["post"], url_path="scan-phones")
    def scan_phones(self, request):
        """Quét toàn bộ hội thoại Facebook để phát hiện SĐT, Email, Địa chỉ & tự động cập nhật khách hàng."""
        leads = FacebookLead.objects.filter(company=request.user.company)
        scanned_count = 0
        detected_count = 0
        for lead in leads:
            msgs = lead.messages.filter(sender_type="customer").order_by("-created_at")[:30]
            text_pool = "\n".join([m.text for m in msgs if m.text])
            phone = extract_and_process_phone_fb_regex(lead, text_pool)
            scanned_count += 1
            if phone or lead.detected_email or lead.detected_address:
                detected_count += 1
        return Response({
            "detail": f"Đã quét {scanned_count} hội thoại, phát hiện thông tin liên hệ trong {detected_count} hội thoại.",
            "scanned_count": scanned_count,
            "detected_count": detected_count
        })

    @action(detail=True, methods=["post"], url_path="toggle-star")
    def toggle_star(self, request, pk=None):
        """Bật/tắt đánh dấu sao (VIP) cho hội thoại."""
        lead = self.get_object()
        lead.is_starred = not lead.is_starred
        lead.save(update_fields=["is_starred"])
        return Response({
            "detail": "Đã cập nhật đánh dấu sao.",
            "is_starred": lead.is_starred,
        })

    @action(detail=True, methods=["post"], url_path="update-tags")
    def update_tags(self, request, pk=None):
        """Cập nhật danh sách nhãn/tag cho hội thoại."""
        lead = self.get_object()
        tag_ids = request.data.get("tag_ids", [])
        valid_tags = FacebookLeadTag.objects.filter(company=request.user.company, id__in=tag_ids)
        lead.tags.set(valid_tags)
        return Response({
            "detail": "Đã cập nhật nhãn hội thoại.",
            "tags": FacebookLeadTagSerializer(valid_tags, many=True).data,
        })

    @action(detail=True, methods=["post"], url_path="assign")
    def assign(self, request, pk=None):
        """Chỉ định nhân viên (Sale) phụ trách hội thoại."""
        lead = self.get_object()
        assigned_to_id = request.data.get("assigned_to")
        if not assigned_to_id or assigned_to_id in ["unassigned", "none", "None"]:
            lead.assigned_to = None
        else:
            from django.contrib.auth import get_user_model
            User = get_user_model()
            user = User.objects.filter(company=request.user.company, id=assigned_to_id).first()
            if not user:
                return Response({"error": "Nhân viên không tồn tại hoặc không thuộc công ty."}, status=status.HTTP_400_BAD_REQUEST)
            lead.assigned_to = user
        lead.save(update_fields=["assigned_to"])
        return Response({
            "detail": "Đã phân công hội thoại.",
            "assigned_to": lead.assigned_to_id,
            "assigned_to_name": lead.assigned_to.full_name if lead.assigned_to else None,
        })

    @action(detail=True, methods=["post"], url_path="add-note")
    def add_note(self, request, pk=None):
        """Thêm ghi chú nội bộ cho hội thoại (chỉ nhân viên thấy)."""
        lead = self.get_object()
        content = request.data.get("content", "").strip()
        if not content:
            return Response({"error": "Vui lòng nhập nội dung ghi chú."}, status=status.HTTP_400_BAD_REQUEST)
        note = FacebookLeadNote.objects.create(
            lead=lead,
            user=request.user,
            content=content,
        )
        return Response(FacebookLeadNoteSerializer(note).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="create-customer")
    def create_customer(self, request, pk=None):
        """Tạo khách hàng thủ công từ hội thoại Facebook."""
        lead = self.get_object()
        phone = request.data.get("phone", lead.detected_phone or "")
        name = request.data.get("name", lead.fb_user_name or "")
        email = request.data.get("email", lead.detected_email or "")
        address = request.data.get("address", lead.detected_address or "")

        if not phone:
            return Response({"error": "Vui lòng nhập số điện thoại."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            customer = convert_facebook_lead(lead, phone, customer_name=name, email=email, address=address, action_user=request.user)
            return Response({
                "detail": f"Đã tạo khách hàng '{customer.name}' thành công!",
                "customer_id": customer.id,
            })
        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=["post"], url_path="assign")
    def assign(self, request, pk=None):
        """Phân công nhân viên cho FacebookLead."""
        lead = self.get_object()
        assigned_to_id = request.data.get("assigned_to")

        if not assigned_to_id:
            lead.assigned_to = None
            lead.save(update_fields=["assigned_to"])
            return Response({"detail": "Đã xóa phân công."})

        from users.models import User
        try:
            user = User.objects.get(id=assigned_to_id, company=request.user.company)
        except User.DoesNotExist:
            return Response(
                {"detail": "Nhân viên không hợp lệ."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        lead.assigned_to = user
        lead.save(update_fields=["assigned_to"])
        return Response({"detail": f"Đã phân công cho {user.get_full_name() or user.username}."})

    @action(detail=True, methods=["post"], url_path="scan-phone")
    def scan_phone(self, request, pk=None):
        """Thủ công kích hoạt quét SĐT lại cho hội thoại này."""
        lead = self.get_object()
        messages_qs = lead.messages.filter(sender_type="customer").order_by("-created_at")
        found_phone = None
        for msg in messages_qs:
            if msg.text:
                # Dùng Regex trực tiếp — không qua AI để kết quả đồng bộ ngay
                found_phone = extract_and_process_phone_fb_regex(lead, msg.text)
                if found_phone:
                    break

        if found_phone:
            return Response({"detail": f"Đã phát hiện SĐT: {found_phone}", "phone": found_phone})
        return Response({"detail": "Không tìm thấy số điện thoại trong hội thoại này."})

    @action(detail=False, methods=["post"], url_path="scan-all-phones")
    def scan_all_phones(self, request):
        """Quét SĐT cho tất cả hội thoại có tin nhắn văn bản."""
        page_config_id = request.data.get("page_config_id")
        qs = FacebookLead.objects.filter(company=request.user.company, detected_phone__isnull=True)
        if page_config_id:
            qs = qs.filter(page_config_id=page_config_id)

        found = 0
        for lead in qs:
            # Gộp tất cả tin nhắn của khách để tăng độ chính xác
            msgs = lead.messages.filter(sender_type="customer").order_by("-created_at")[:50]
            text_pool = "\n".join([m.text for m in msgs if m.text])
            if text_pool:
                # Dùng Regex trực tiếp — không qua AI để kết quả đồng bộ ngay lập tức
                phone = extract_and_process_phone_fb_regex(lead, text_pool)
                if phone:
                    found += 1

        return Response({"detail": f"Đã quét xong. Phát hiện {found} SĐT mới."})


# ── Webhook: Meta Facebook Messenger ─────────────────────────────────────────

class FacebookWebhookView(APIView):
    """
    Webhook endpoint cho Meta Facebook Messenger.
    GET: Xác nhận Webhook Challenge từ Meta Developers.
    POST: Nhận tin nhắn thời gian thực từ khách hàng.
    """
    permission_classes = [AllowAny]

    def get(self, request):
        """Webhook Verification (Facebook Challenge)."""
        mode = request.query_params.get("hub.mode")
        challenge = request.query_params.get("hub.challenge")
        token = request.query_params.get("hub.verify_token")

        if mode == "subscribe" and challenge:
            from users.models import SystemSettings
            sys_settings = SystemSettings.objects.first()
            
            # Kiểm tra verify token với config của system HOẶC các pages đang active
            valid = False
            if sys_settings and sys_settings.facebook_webhook_secret == token:
                valid = True
            
            if not valid:
                valid = FacebookPageConfig.objects.filter(
                    webhook_verify_token=token, is_active=True
                ).exists()

            if valid:
                logger.info(f"[Facebook Webhook] Verification successful.")
                return HttpResponse(challenge, content_type="text/plain")

        logger.warning(f"[Facebook Webhook] Verification failed. Token: {token}")
        return HttpResponse("Forbidden", status=403)

    def post(self, request):
        """Nhận tin nhắn từ Facebook Messenger Webhook."""
        data = request.data
        if data.get("object") != "page":
            return Response({"status": "ignored"})
            
        # Xác thực chữ ký Facebook
        from users.models import SystemSettings
        sys_settings = SystemSettings.objects.first()
        app_secret = sys_settings.facebook_app_secret if sys_settings else None
        
        if app_secret:
            received_sig = request.META.get("HTTP_X_HUB_SIGNATURE_256", "")
            if not received_sig:
                logger.warning("[Facebook Webhook] Missing signature header.")
                return Response({"error": "Missing signature"}, status=403)
                
            if not verify_facebook_webhook_signature(request.body, received_sig, app_secret):
                logger.warning("[Facebook Webhook] Invalid signature.")
                return Response({"error": "Invalid signature"}, status=403)

        entries = data.get("entry", [])
        for entry in entries:
            page_id = str(entry.get("id", ""))

            # 1. Xử lý sự kiện Feed (Bình luận bài viết)
            changes = entry.get("changes", [])
            for change in changes:
                if change.get("field") == "feed":
                    val = change.get("value", {})
                    # Chỉ bắt sự kiện có bình luận mới
                    if val.get("item") == "comment" and val.get("verb") == "add":
                        import time
                        created_time = val.get("created_time", 0)
                        logger.info(f"[Facebook Webhook Feed] Received comment on page {page_id}: comment_id={val.get('comment_id')}, post_id={val.get('post_id')}")
                        # Bỏ qua tin cũ hơn 10 phút (600s) để tránh webhook trễ/lệch giờ máy chủ
                        if created_time and (time.time() - created_time) > 600:
                            logger.info(f"[Facebook Webhook Feed] Bỏ qua bình luận cũ (> 600s): {created_time}")
                            continue
                        try:
                            # Chạy ngay lập tức bằng daemon thread để xử lý thời gian thực, không bị nghẽn hay phụ thuộc Celery worker
                            import threading
                            from facebook_integration.services import process_fb_comment_bot_event
                            threading.Thread(target=process_fb_comment_bot_event, args=(page_id, val), daemon=True).start()
                        except Exception as e:
                            logger.error(f"[Facebook Webhook] Error starting comment thread: {e}")

            # 2. Xử lý sự kiện Messaging (Tin nhắn Messenger)
            if "messaging" in entry:
                try:
                    process_fb_webhook_message(entry)
                except Exception as e:
                    logger.error(f"[Facebook Webhook] Error processing entry: {e}")

        return Response({"status": "EVENT_RECEIVED"})


# ── ViewSet: QuickMediaAsset ──────────────────────────────────────────────────

class QuickMediaAssetViewSet(viewsets.ModelViewSet):
    """
    Quản lý Thư viện file gửi nhanh (ảnh, video, báo giá...).
    """
    serializer_class = QuickMediaAssetSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return QuickMediaAsset.objects.filter(company=self.request.user.company).order_by("-created_at")

    def perform_create(self, serializer):
        file_obj = self.request.FILES.get("file")
        file_url = self.request.data.get("file_url", "").strip()
        media_type = self.request.data.get("media_type", "image")

        if file_obj and not file_url:
            # Xác thực phần mở rộng file (Bảo mật)
            import os
            ext = os.path.splitext(file_obj.name)[1].lower()
            allowed_extensions = {'.jpg', '.jpeg', '.png', '.gif', '.mp4', '.mov', '.pdf', '.doc', '.docx', '.xls', '.xlsx'}
            if ext not in allowed_extensions:
                from rest_framework.exceptions import ValidationError
                raise ValidationError({"file": f"Loại file không được hỗ trợ. Chỉ cho phép các định dạng ảnh, video và tài liệu an toàn."})

            filename = f"quick_media/{uuid.uuid4().hex[:12]}_{file_obj.name}"
            saved_path = default_storage.save(filename, file_obj)
            file_url = f"/media/{saved_path}"

        folder = self.request.data.get("folder", "Chung").strip() or "Chung"
        serializer.save(
            company=self.request.user.company,
            created_by=self.request.user,
            file_url=file_url,
            media_type=media_type,
            folder=folder,
        )


# ── ViewSet: FacebookLeadTag ──────────────────────────────────────────────────

class FacebookLeadTagViewSet(viewsets.ModelViewSet):
    """Quản lý các thẻ/nhãn hội thoại Facebook của công ty."""
    serializer_class = FacebookLeadTagSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return FacebookLeadTag.objects.filter(company=self.request.user.company)

    def perform_create(self, serializer):
        serializer.save(company=self.request.user.company)


# ── ViewSet: FacebookLeadNote ─────────────────────────────────────────────────

class FacebookLeadNoteViewSet(viewsets.ModelViewSet):
    """Quản lý ghi chú nội bộ cho hội thoại."""
    serializer_class = FacebookLeadNoteSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        lead_id = self.request.query_params.get("lead")
        qs = FacebookLeadNote.objects.filter(lead__company=self.request.user.company)
        if lead_id:
            qs = qs.filter(lead_id=lead_id)
        return qs

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


# ── ViewSet: FacebookQuickReply ───────────────────────────────────────────────

class FacebookQuickReplyViewSet(viewsets.ModelViewSet):
    """Quản lý tin nhắn mẫu (văn bản gõ tắt) của công ty."""
    serializer_class = FacebookQuickReplySerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return FacebookQuickReply.objects.filter(company=self.request.user.company)

    def perform_create(self, serializer):
        serializer.save(company=self.request.user.company, created_by=self.request.user)


# ── ViewSet: FacebookPostRule ─────────────────────────────────────────────────

class FacebookPostRuleViewSet(viewsets.ModelViewSet):
    """
    CRUD Cấu hình bài viết cụ thể (Post Rules - Tầng 1).
    Yêu cầu quyền: facebook.manage_bot
    """
    serializer_class = FacebookPostRuleSerializer
    permission_classes = [IsAuthenticated, ActionBasedPermission]
    action_permissions = {
        "list": "facebook.manage_bot",
        "retrieve": "facebook.manage_bot",
        "create": "facebook.manage_bot",
        "update": "facebook.manage_bot",
        "partial_update": "facebook.manage_bot",
        "destroy": "facebook.manage_bot",
    }

    def get_queryset(self):
        qs = FacebookPostRule.objects.filter(company=self.request.user.company).select_related("page_config")
        page_config_id = self.request.query_params.get("page_config")
        if page_config_id:
            qs = qs.filter(page_config_id=page_config_id)
        return qs.order_by("-created_at")

    def perform_create(self, serializer):
        serializer.save(company=self.request.user.company)


# ── ViewSet: FacebookKeywordRule ──────────────────────────────────────────────

class FacebookKeywordRuleViewSet(viewsets.ModelViewSet):
    """
    CRUD Cấu hình quy tắc từ khóa (Keyword Rules - Tầng 2).
    Yêu cầu quyền: facebook.manage_bot
    """
    serializer_class = FacebookKeywordRuleSerializer
    permission_classes = [IsAuthenticated, ActionBasedPermission]
    action_permissions = {
        "list": "facebook.manage_bot",
        "retrieve": "facebook.manage_bot",
        "create": "facebook.manage_bot",
        "update": "facebook.manage_bot",
        "partial_update": "facebook.manage_bot",
        "destroy": "facebook.manage_bot",
    }

    def get_queryset(self):
        qs = FacebookKeywordRule.objects.filter(company=self.request.user.company).select_related("page_config")
        page_config_id = self.request.query_params.get("page_config")
        if page_config_id:
            qs = qs.filter(page_config_id=page_config_id)
        return qs.order_by("-created_at")

    def perform_create(self, serializer):
        serializer.save(company=self.request.user.company)


# ── ViewSet: FacebookBotActivityLog ───────────────────────────────────────────

class FacebookBotActivityLogViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Xem nhật ký tương tác của Bot Facebook.
    Yêu cầu quyền: facebook.manage_bot
    """
    serializer_class = FacebookBotActivityLogSerializer
    permission_classes = [IsAuthenticated, ActionBasedPermission]
    action_permissions = {
        "list": "facebook.manage_bot",
        "retrieve": "facebook.manage_bot",
        "clear_history": "facebook.manage_bot",
    }

    def get_queryset(self):
        qs = FacebookBotActivityLog.objects.filter(company=self.request.user.company).select_related("page_config")
        page_config_id = self.request.query_params.get("page_config")
        if page_config_id:
            qs = qs.filter(page_config_id=page_config_id)
        event_type = self.request.query_params.get("event_type")
        if event_type:
            qs = qs.filter(event_type=event_type)
        status_filter = self.request.query_params.get("status")
        if status_filter:
            qs = qs.filter(status=status_filter)
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q
            qs = qs.filter(
                Q(customer_name__icontains=search) |
                Q(trigger_content__icontains=search) |
                Q(post_id__icontains=search) |
                Q(details__icontains=search) |
                Q(action_taken__icontains=search)
            )
        return qs.order_by("-created_at")

    @action(detail=False, methods=["delete"], url_path="clear-history")
    def clear_history(self, request):
        """Xóa nhật ký hoạt động của Bot."""
        page_config_id = request.query_params.get("page_config")
        qs = FacebookBotActivityLog.objects.filter(company=request.user.company)
        if page_config_id:
            qs = qs.filter(page_config_id=page_config_id)
        count = qs.count()
        qs.delete()
        return Response({"detail": f"Đã xóa {count} bản ghi nhật ký hoạt động của Bot."})



