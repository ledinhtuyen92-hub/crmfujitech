from django.contrib.contenttypes.models import ContentType
from django.db.models import Q


def is_delegate_approval_allowed(company) -> bool:
    """Kiểm tra cấu hình công ty: có cho phép người có quyền duyệt hộ Đơn hàng/Báo giá hay không."""
    if not company:
        return True
    try:
        from users.models import CompanySettings

        return bool(
            CompanySettings.objects.only("allow_delegate_approval")
            .get(company=company)
            .allow_delegate_approval
        )
    except Exception:
        return True


def get_pending_approval_step(obj):
    """Lấy ApprovalStep đang chờ xử lý của Đơn hàng hoặc Báo giá (cache trên instance tránh N+1)."""
    if hasattr(obj, "_cached_pending_approval_step"):
        return obj._cached_pending_approval_step

    from approvals.models import ApprovalRequest, ApprovalStep

    ct = ContentType.objects.get_for_model(obj)
    req = (
        ApprovalRequest.objects.filter(
            content_type=ct,
            object_id=obj.id,
            status=ApprovalRequest.STATUS_PENDING,
        )
        .exclude(title__startswith="Duyệt xuất kho nợ")
        .order_by("-id")
        .first()
    )
    step = None
    if req:
        step = (
            req.steps.filter(status=ApprovalStep.STATUS_PENDING)
            .select_related("approver_user", "approver_role")
            .order_by("step_order", "id")
            .first()
        )
    obj._cached_pending_approval_step = step
    return step


def get_pending_approval_info(obj):
    """Trả về thông tin người/nhóm đang được chỉ định duyệt cho Serializer."""
    step = get_pending_approval_step(obj)
    if not step:
        return None
    approver_name = None
    if step.approver_user:
        approver_name = step.approver_user.full_name or step.approver_user.username
    elif step.approver_role:
        approver_name = f"Nhóm: {step.approver_role.name}"
    return {
        "approver_user_id": step.approver_user_id,
        "approver_role_id": step.approver_role_id,
        "approver_name": approver_name,
    }


def _user_has_model_approve_perm(user, ct_model: str) -> bool:
    if user.is_superuser:
        return True
    if not hasattr(user, "has_perm_code"):
        return False
    if ct_model == "order":
        return user.has_perm_code("orders.approve")
    if ct_model == "quotation":
        return user.has_perm_code("sales.approve")
    return user.has_perm_code("approvals.approve")


def can_user_act_on_pending_step(user, step, ct_model: str, company) -> tuple[bool, str | None]:
    """
    Kiểm tra user có được phép duyệt/từ chối step đang chờ hay không,
    tôn trọng công tắc CompanySettings.allow_delegate_approval đối với Order & Quotation.
    """
    if user.is_superuser:
        return True, None

    if not _user_has_model_approve_perm(user, ct_model):
        # Cho phép nếu được gán đích danh trực tiếp trên ApprovalStep (module Phê duyệt chung)
        if step is not None:
            if step.approver_user_id == user.id:
                return True, None
            if step.approver_user_id is None and step.approver_role_id and step.approver_role_id == user.role_id:
                return True, None
        return False, "Bạn không có quyền duyệt bước này."

    if step is None:
        return True, None

    if step.approver_user_id == user.id:
        return True, None
    if step.approver_user_id is None and step.approver_role_id and step.approver_role_id == user.role_id:
        return True, None
    if step.approver_user_id is None and step.approver_role_id is None:
        return True, None

    if ct_model in ("order", "quotation") and is_delegate_approval_allowed(company):
        return True, None

    target_name = None
    if step.approver_user:
        target_name = step.approver_user.full_name or step.approver_user.username
    elif step.approver_role:
        target_name = f"nhóm {step.approver_role.name}"

    doc_label = "Đơn hàng" if ct_model == "order" else ("Báo giá" if ct_model == "quotation" else "Phiếu")
    if target_name:
        return False, f"{doc_label} này đang được chỉ định cho {target_name} duyệt. Công ty đang tắt chế độ duyệt hộ."
    return False, "Bạn không có quyền duyệt bước này."


def filter_pending_approvals_for_user(qs, user):
    """
    Lọc danh sách ApprovalRequest (status=pending) hiển thị trong tab 'Cần tôi duyệt' & Badge.
    Khi allow_delegate_approval=True (Kiểu B), user có quyền orders.approve / sales.approve
    sẽ thấy tất cả yêu cầu duyệt Đơn hàng / Báo giá đang chờ trong công ty.
    """
    if user.is_superuser:
        return qs

    from approvals.models import ApprovalStep
    from orders.models import Order
    from sales.models import Quotation

    q_filter = Q(steps__status=ApprovalStep.STATUS_PENDING, steps__approver_user=user)
    if user.role:
        q_filter |= Q(
            steps__status=ApprovalStep.STATUS_PENDING,
            steps__approver_user__isnull=True,
            steps__approver_role=user.role,
        )

    fallback_q = Q(
        steps__status=ApprovalStep.STATUS_PENDING,
        steps__approver_user__isnull=True,
        steps__approver_role__isnull=True,
    )
    order_ct = ContentType.objects.get_for_model(Order)
    quote_ct = ContentType.objects.get_for_model(Quotation)
    allow_delegate = is_delegate_approval_allowed(user.company)

    perm_q = Q()
    delegate_q = Q()
    if hasattr(user, "has_perm_code"):
        if user.has_perm_code("orders.approve"):
            perm_q |= Q(content_type=order_ct)
            if allow_delegate:
                delegate_q |= Q(content_type=order_ct)
        if user.has_perm_code("sales.approve"):
            perm_q |= Q(content_type=quote_ct)
            if allow_delegate:
                delegate_q |= Q(content_type=quote_ct)
        if user.has_perm_code("approvals.approve"):
            perm_q |= ~Q(content_type__in=[order_ct, quote_ct])

    if perm_q != Q():
        q_filter |= fallback_q & perm_q
    if delegate_q != Q():
        q_filter |= delegate_q

    return qs.filter(q_filter).distinct()

