"""
Dashboard API — trả về thống kê tổng quan phân theo vai trò.

GET /api/dashboard/summary/  → Tóm tắt KPIs
GET /api/dashboard/revenue-chart/?period=12  → Doanh thu theo tháng
GET /api/dashboard/orders-by-status/  → Đơn hàng theo trạng thái
GET /api/dashboard/top-customers/?limit=5  → Top khách hàng
GET /api/dashboard/top-sellers/?limit=5  → Top nhân viên (admin only)
"""
from datetime import date, timedelta

from django.db.models import Count, Q, Sum
from django.db.models.functions import TruncMonth
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response


from django.utils import timezone

def _company_filter(user):
    """Trả về company filter phù hợp với user."""
    if user.is_superuser and user.company_id is None:
        return Q()  # Superuser hệ thống xem tất cả
    return Q(company=user.company)


def get_date_range(time_filter):
    """Tính toán start_date, end_date dựa trên time_filter."""
    today = timezone.localtime().date()
    if time_filter == "today":
        return today, today
    elif time_filter == "yesterday":
        yesterday = today - timedelta(days=1)
        return yesterday, yesterday
    elif time_filter == "week":
        start = today - timedelta(days=today.weekday())
        return start, today
    elif time_filter == "last_week":
        start = today - timedelta(days=today.weekday() + 7)
        end = start + timedelta(days=6)
        return start, end
    elif time_filter == "month":
        start = today.replace(day=1)
        return start, today
    elif time_filter == "last_month":
        first_day_this_month = today.replace(day=1)
        end = first_day_this_month - timedelta(days=1)
        start = end.replace(day=1)
        return start, end
    elif time_filter == "quarter":
        quarter = (today.month - 1) // 3 + 1
        start = today.replace(month=3 * quarter - 2, day=1)
        return start, today
    elif time_filter == "last_quarter":
        current_quarter = (today.month - 1) // 3 + 1
        if current_quarter == 1:
            last_quarter = 4
            year = today.year - 1
        else:
            last_quarter = current_quarter - 1
            year = today.year
        start_month = 3 * last_quarter - 2
        start = today.replace(year=year, month=start_month, day=1)
        
        # Calculate end of last quarter
        if start_month == 10:
            end = today.replace(year=year, month=12, day=31)
        else:
            end = today.replace(year=year, month=start_month + 3, day=1) - timedelta(days=1)
        return start, end
    elif time_filter == "year":
        start = today.replace(month=1, day=1)
        return start, today
    elif time_filter == "last_year":
        start = today.replace(year=today.year - 1, month=1, day=1)
        end = today.replace(year=today.year - 1, month=12, day=31)
        return start, end
    return None, None


def _require_dashboard_perm(user):
    if not user.is_superuser and not user.has_perm_code("dashboard.view"):
        from rest_framework.exceptions import PermissionDenied
        raise PermissionDenied("Bạn không có quyền xem Dashboard.")


def _has_revenue_perm(user):
    return (
        user.is_superuser
        or user.has_perm_code("dashboard.view_revenue")
        or user.has_perm_code("reports.view_all")
    )


def apply_dashboard_scope(qs, request, user, user_field="created_by"):
    """
    Áp dụng filter dữ liệu dựa theo scope và phân quyền.
    user_field: Trường lưu người tạo/phụ trách. Nếu qs là bảng User thì truyền None.
    """
    scope = request.query_params.get("scope", "personal")
    dept_id = request.query_params.get("department_id")

    is_admin = user.is_superuser
    prefix = f"{user_field}__" if user_field else ""
    user_filter_key = user_field if user_field else "pk"

    if scope == "company":
        if is_admin or user.has_perm_code("dashboard.scope_company"):
            return qs 
        else:
            scope = "personal" 

    if scope == "any_department":
        if is_admin or user.has_perm_code("dashboard.scope_any_department") or user.has_perm_code("dashboard.scope_company"):
            if dept_id:
                return qs.filter(**{f"{prefix}department_id": dept_id})
            return qs 
        else:
            scope = "personal"

    if scope == "my_department":
        if is_admin or user.has_perm_code("dashboard.scope_my_department") or user.has_perm_code("dashboard.scope_company"):
            if user.department_id:
                return qs.filter(**{f"{prefix}department_id": user.department_id})
            return qs.filter(**{user_filter_key: user})
        else:
            scope = "personal"

    return qs.filter(**{user_filter_key: user})


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def summary(request):
    """
    Trả về các KPI tóm tắt:
    - Số khách hàng (tổng / hôm nay)
    - Số báo giá (theo trạng thái)
    - Số đơn hàng (theo trạng thái / hôm nay)
    - Doanh thu tháng này
    - Tồn kho cảnh báo thấp
    - Số đơn chờ duyệt (dành cho có quyền approve)
    """
    from crm.models import Customer
    from sales.models import Quotation
    from orders.models import Order
    from inventory.models import StockLevel, Product
    from users.models import User
    from orders.models import OrderItem

    user = request.user
    _require_dashboard_perm(user)
    today = date.today()
    cf = _company_filter(user)

    time_filter = request.query_params.get("time_filter", "month")
    start_date, end_date = get_date_range(time_filter)

    # ── Khách hàng ────────────────────────────────────────────────
    customer_qs = Customer.objects.filter(cf)
    customer_qs = apply_dashboard_scope(customer_qs, request, user, user_field="assigned_to")
    
    if start_date and end_date:
        customer_qs = customer_qs.filter(created_at__date__gte=start_date, created_at__date__lte=end_date)

    customer_stats = customer_qs.aggregate(
        total=Count("id"),
        new_today=Count("id", filter=Q(created_at__date=today)),
        by_status_lead=Count("id", filter=Q(status="lead")),
        by_status_potential=Count("id", filter=Q(status="potential")),
        by_status_customer=Count("id", filter=Q(status="customer")),
    )

    # ── Báo giá ────────────────────────────────────────────────
    quotation_qs = Quotation.objects.filter(cf)
    quotation_qs = apply_dashboard_scope(quotation_qs, request, user, user_field="created_by")
            
    if start_date and end_date:
        quotation_qs = quotation_qs.filter(created_at__date__gte=start_date, created_at__date__lte=end_date)

    quotation_stats = quotation_qs.aggregate(
        total=Count("id", distinct=True),
        draft=Count("id", filter=Q(status="draft"), distinct=True),
        sent=Count("id", filter=Q(status="sent"), distinct=True),
        accepted=Count("id", filter=Q(status="accepted"), distinct=True),
        rejected=Count("id", filter=Q(status="rejected"), distinct=True),
        won=Count("id", filter=Q(orders__status__in=["approved", "completed"]), distinct=True),
    )

    # ── Đơn hàng ────────────────────────────────────────────────
    order_qs = Order.objects.filter(cf)
    order_qs = apply_dashboard_scope(order_qs, request, user, user_field="created_by")
            
    if start_date and end_date:
        order_qs = order_qs.filter(created_at__date__gte=start_date, created_at__date__lte=end_date)

    revenue_in_period = order_qs.filter(
        status__in=["approved", "completed"]
    ).aggregate(total=Sum("total_amount"))["total"] or 0

    order_stats = order_qs.aggregate(
        pending=Count("id", filter=Q(status="pending")),
        approved=Count("id", filter=Q(status="approved")),
        rejected=Count("id", filter=Q(status="rejected")),
        completed=Count("id", filter=Q(status="completed")),
    )
    # Tổng đơn chốt (approved + completed)
    order_stats["total"] = order_stats["approved"] + order_stats["completed"]
    order_stats["revenue_in_period"] = float(revenue_in_period) if _has_revenue_perm(user) else 0.0

    valid_product_ids = list(Product.objects.filter(category__is_sales_target=True).values_list('id', flat=True))
    is_accessory_cond = Q(custom_data__is_custom_size=True)
    is_main_cond = Q(custom_data__is_custom_size=False) | ~Q(custom_data__has_key='is_custom_size')
    accessory_sales_cond = is_accessory_cond & Q(custom_data__actual_product_id__in=valid_product_ids)
    main_sales_cond = is_main_cond & (Q(product__category__is_sales_target=True) | Q(product__isnull=True))
    sales_target_cond = accessory_sales_cond | main_sales_cond
    order_items_qs = OrderItem.objects.filter(order__in=order_qs, item_type="product").filter(sales_target_cond)
    won_products = order_items_qs.filter(
        order__status__in=["approved", "completed"]
    ).aggregate(total=Sum("quantity"))["total"] or 0
    completed_products = order_items_qs.filter(
        order__status="completed"
    ).aggregate(total=Sum("quantity"))["total"] or 0
    
    order_stats["won_products_count"] = float(won_products)
    order_stats["completed_products_count"] = float(completed_products)

    # ── Tồn kho thấp ────────────────────────────────────────────
    low_stock_count = 0
    if user.is_superuser or user.has_perm_code("inventory.view"):
        stock_qs = StockLevel.objects.filter(
            product__company=user.company if user.company else None,
            min_quantity__gt=0,
        ).select_related("product")
        low_stock_count = sum(1 for s in stock_qs if s.is_low_stock)

    # ── Nhân viên ───────────────────────────────────────────────
    employee_qs = User.objects.filter(cf, is_active=True)
    if not user.is_superuser and not user.has_perm_code("settings.users"):
        managed_deps = user.managed_departments.all()
        if managed_deps.exists():
            employee_qs = employee_qs.filter(department__in=managed_deps)
        else:
            if user.department:
                employee_qs = employee_qs.filter(department=user.department)
            else:
                employee_qs = employee_qs.filter(id=user.id)
            
    employee_count = employee_qs.count()

    # ── Tính Win Rate ───────────────────────────────────────────
    # Tính theo số lượng khách hàng chốt đơn / Số data cấp
    assigned_customers = customer_stats.get("total") or 0
    unique_customers_won = order_qs.filter(
        status__in=["approved", "completed"]
    ).values("customer_id").distinct().count()
    
    win_rate = 0
    if assigned_customers > 0:
        win_rate = (unique_customers_won / assigned_customers) * 100

    return Response({
        "customers": customer_stats,
        "quotations": {
            **quotation_stats,
            "win_rate": float(round(win_rate, 1)),
        },
        "orders": {
            **order_stats,
            "revenue_in_period": float(order_stats.get("revenue_in_period") or 0),
        },
        "inventory": {
            "low_stock_count": low_stock_count,
        },
        "employees": {
            "total_active": employee_count
        }
    })


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def revenue_chart(request):
    """
    Doanh thu theo thời gian.
    Query param: ?time_filter=...
    """
    from orders.models import Order
    from django.db.models.functions import TruncMonth, TruncDay

    user = request.user
    _require_dashboard_perm(user)
    if not _has_revenue_perm(user):
        return Response([])
    time_filter = request.query_params.get("time_filter", "month")
    
    start_date, end_date = get_date_range(time_filter)
    # Nếu không có time_filter, mặc định lấy 6 tháng (giống period=6 cũ)
    if not start_date:
        start_date = date.today().replace(day=1) - timedelta(days=30 * 5)
        end_date = date.today()

    cf = _company_filter(user)

    # Chỉ tính doanh thu của đơn hàng đã được duyệt hoặc hoàn thành
    order_qs = Order.objects.filter(
        cf,
        status__in=["approved", "completed"],
        created_at__date__gte=start_date,
        created_at__date__lte=end_date,
    )
    order_qs = apply_dashboard_scope(order_qs, request, user, user_field="created_by")

    use_daily = time_filter in ["today", "yesterday", "week", "last_week", "month", "last_month"]
    trunc_func = TruncDay("created_at") if use_daily else TruncMonth("created_at")
    date_format = "%Y-%m-%d" if use_daily else "%Y-%m"

    grouped = (
        order_qs
        .annotate(date_group=trunc_func)
        .values("date_group")
        .annotate(revenue=Sum("total_amount"), count=Count("id"))
        .order_by("date_group")
    )

    return Response([
        {
            "month": item["date_group"].strftime(date_format) if item["date_group"] else "",
            "revenue": float(item["revenue"] or 0),
            "count": item["count"],
        }
        for item in grouped
    ])


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def orders_by_status(request):
    """Phân phối đơn hàng theo trạng thái (cho biểu đồ Pie/Donut)."""
    from orders.models import Order

    user = request.user
    _require_dashboard_perm(user)
    cf = _company_filter(user)

    order_qs = Order.objects.filter(cf)
    order_qs = apply_dashboard_scope(order_qs, request, user, user_field="created_by")

    STATUS_LABELS = {
        "pending": "Chờ duyệt",
        "approved": "Đã duyệt",
        "rejected": "Từ chối",
        "in_production": "Đang sản xuất",
        "completed": "Hoàn thành",
        "cancelled": "Huỷ",
    }

    data = (
        order_qs
        .values("status")
        .annotate(count=Count("id"))
        .order_by("-count")
    )

    return Response([
        {
            "status": item["status"],
            "label": STATUS_LABELS.get(item["status"], item["status"]),
            "count": item["count"],
        }
        for item in data
    ])


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def top_customers(request):
    """Top khách hàng theo doanh thu đơn hàng đã duyệt."""
    from orders.models import Order

    user = request.user
    _require_dashboard_perm(user)
    limit = min(int(request.query_params.get("limit", 5)), 20)
    cf = _company_filter(user)

    order_qs = Order.objects.filter(cf, status__in=["approved", "completed"])
    order_qs = apply_dashboard_scope(order_qs, request, user, user_field="created_by")

    top = (
        order_qs
        .values("customer_id", "customer__name", "customer__phone")
        .annotate(
            total_revenue=Sum("total_amount"),
            order_count=Count("id"),
        )
        .order_by("-total_revenue")[:limit]
    )

    return Response([
        {
            "customer_id": item["customer_id"],
            "name": item["customer__name"],
            "phone": item["customer__phone"],
            "total_revenue": float(item["total_revenue"] or 0),
            "order_count": item["order_count"],
        }
        for item in top
    ])


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def top_sellers(request):
    """Top nhân viên Sale theo doanh thu toàn công ty."""
    from users.models import User
    from orders.models import Order, OrderItem
    from inventory.models import Product
    from django.db.models.functions import Coalesce
    from django.db.models import Sum, Count, Q, DecimalField, IntegerField
    from decimal import Decimal

    user = request.user
    _require_dashboard_perm(user)
    if not _has_revenue_perm(user):
        return Response([])
    cf = _company_filter(user)
    
    time_filter = request.query_params.get("time_filter", "month")
    start_date, end_date = get_date_range(time_filter)

    # Sử dụng Subquery để tránh lỗi Cartesian Product khi tính tổng (do join nhiều bảng)
    from django.db.models import Subquery, OuterRef
    
    order_qs = Order.objects.filter(
        created_by=OuterRef('pk'), 
        status__in=["approved", "completed"]
    )
    if start_date and end_date:
        order_qs = order_qs.filter(created_at__date__gte=start_date, created_at__date__lte=end_date)
        
    revenue_subquery = order_qs.values('created_by').annotate(t=Sum('total_amount')).values('t')
    order_count_subquery = order_qs.values('created_by').annotate(t=Count('id')).values('t')
    
    valid_product_ids = list(Product.objects.filter(category__is_sales_target=True).values_list('id', flat=True))
    is_accessory_cond = Q(custom_data__is_custom_size=True)
    is_main_cond = Q(custom_data__is_custom_size=False) | ~Q(custom_data__has_key='is_custom_size')
    accessory_sales_cond = is_accessory_cond & Q(custom_data__actual_product_id__in=valid_product_ids)
    main_sales_cond = is_main_cond & (Q(product__category__is_sales_target=True) | Q(product__isnull=True))
    sales_target_cond = accessory_sales_cond | main_sales_cond
    product_qs = OrderItem.objects.filter(
        order__created_by=OuterRef('pk'),
        order__status__in=["approved", "completed"],
        item_type='product'
    ).filter(sales_target_cond)
    if start_date and end_date:
        product_qs = product_qs.filter(order__created_at__date__gte=start_date, order__created_at__date__lte=end_date)
        
    product_count_subquery = product_qs.values('order__created_by').annotate(t=Sum('quantity')).values('t')

    # Lấy nhân viên thuộc phòng ban có bật Thống kê Doanh số Sales
    users = User.objects.filter(cf, is_active=True, is_superuser=False, department__is_sales_department=True)
    users = apply_dashboard_scope(users, request, user, user_field=None)
    users = users.annotate(
        total_revenue=Coalesce(Subquery(revenue_subquery), Decimal('0.0'), output_field=DecimalField()),
        order_count=Coalesce(Subquery(order_count_subquery), 0, output_field=IntegerField()),
        product_count=Coalesce(Subquery(product_count_subquery), 0, output_field=IntegerField())
    ).exclude(order_count=0).order_by("-total_revenue")

    return Response([
        {
            "user_id": item.id,
            "full_name": item.full_name or item.email,
            "total_revenue": float(item.total_revenue),
            "order_count": item.order_count,
            "product_count": item.product_count,
        }
        for item in users
    ])


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def debt_stats(request):
    """
    Trả về tổng công nợ và biểu đồ công nợ (theo tháng) của các đơn hàng.
    Kiểm tra dashboard.view_revenue hoặc reports.view_all hoặc orders.view_all.
    """
    from orders.models import Order
    from finance.models import PaymentReceipt
    from django.db.models.functions import TruncMonth, Coalesce
    from django.db.models import Sum, OuterRef, Subquery, F, DecimalField
    from django.db.models.functions import TruncMonth, TruncDay

    user = request.user
    _require_dashboard_perm(user)
    if not (_has_revenue_perm(user) or user.has_perm_code("orders.view_all")):
        return Response({"total_debt": 0, "chart_data": []})
    cf = _company_filter(user)
    
    time_filter = request.query_params.get("time_filter", "month")
    start_date, end_date = get_date_range(time_filter)

    order_qs = Order.objects.filter(cf).filter(status__in=["approved", "completed"])
    
    if start_date and end_date:
        order_qs = order_qs.filter(created_at__date__gte=start_date, created_at__date__lte=end_date)

    # Phân quyền
    order_qs = apply_dashboard_scope(order_qs, request, user, user_field="created_by")

    # Subquery tính tổng đã thanh toán cho từng Order
    receipts_subquery = PaymentReceipt.objects.filter(
        order=OuterRef("pk")
    ).values("order").annotate(
        total_paid=Sum("amount")
    ).values("total_paid")

    # Annotate total_paid và debt
    order_qs = order_qs.annotate(
        paid=Coalesce(Subquery(receipts_subquery), 0.0, output_field=DecimalField()),
    ).annotate(
        debt=F("total_amount") - F("paid")
    )
    
    # Lọc ra những đơn còn nợ (debt > 0)
    debt_qs = order_qs.filter(debt__gt=0)

    # 1. Tổng công nợ hiện tại
    total_debt = debt_qs.aggregate(t=Sum("debt"))["t"] or 0

    # 2. Biểu đồ công nợ
    # Nếu không có time_filter thì lấy 6 tháng gần nhất
    if not start_date:
        start_date = date.today().replace(day=1) - timedelta(days=30 * 5)
    
    monthly_qs = debt_qs.filter(created_at__date__gte=start_date)
    
    use_daily = time_filter in ["today", "yesterday", "week", "last_week", "month", "last_month"]
    trunc_func = TruncDay("created_at") if use_daily else TruncMonth("created_at")
    date_format = "%Y-%m-%d" if use_daily else "%Y-%m"
    monthly = (
        monthly_qs
        .annotate(date_group=trunc_func)
        .values("date_group")
        .annotate(total_debt=Sum("debt"))
        .order_by("date_group")
    )

    return Response({
        "total_debt": float(total_debt),
        "chart_data": [
            {
                "month": item["date_group"].strftime(date_format) if item["date_group"] else "",
                "debt": float(item["total_debt"] or 0),
            }
            for item in monthly
        ]
    })

@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def employee_stats(request):
    """
    Trả về báo cáo chi tiết năng lực Sales của từng nhân viên.
    Query param: ?time_filter=...&scope=...&department_id=...
    """
    from users.models import User
    from crm.models import Customer
    from orders.models import Order
    from django.db.models import Sum, Count, Q
    
    user = request.user
    _require_dashboard_perm(user)
    time_filter = request.query_params.get("time_filter", "month")
    start_date, end_date = get_date_range(time_filter)
    
    # Lấy danh sách nhân viên theo scope và thuộc phòng Sales
    users_qs = User.objects.filter(
        is_active=True, 
        is_superuser=False, 
        department__is_sales_department=True
    ).filter(_company_filter(user))
    users_qs = apply_dashboard_scope(users_qs, request, user, user_field=None)
    
    # Tính số data cấp (customers assigned)
    customer_filters = Q()
    if start_date:
        customer_filters &= Q(created_at__date__gte=start_date)
    if end_date:
        customer_filters &= Q(created_at__date__lte=end_date)
        
    # Đơn chốt (approved, completed)
    order_filters = Q(status__in=[Order.STATUS_APPROVED, Order.STATUS_COMPLETED])
    if start_date:
        order_filters &= Q(created_at__date__gte=start_date)
    if end_date:
        order_filters &= Q(created_at__date__lte=end_date)

    stats = []
    users_list = list(users_qs)
    if not users_list:
        return Response([])

    user_ids = [u.id for u in users_list]
    
    # 1. Số data cấp
    assigned_counts = dict(
        Customer.objects.filter(customer_filters, assigned_to_id__in=user_ids)
        .values('assigned_to_id')
        .annotate(total=Count('id'))
        .values_list('assigned_to_id', 'total')
    )
    
    from finance.models import PaymentReceipt
    from django.db.models.functions import Coalesce
    from django.db.models import OuterRef, Subquery, F, DecimalField

    receipts_subquery = PaymentReceipt.objects.filter(
        order=OuterRef("pk")
    ).values("order").annotate(
        total_paid=Sum("amount")
    ).values("total_paid")
    
    order_qs = Order.objects.filter(order_filters, created_by_id__in=user_ids)
    order_qs = order_qs.annotate(
        paid=Coalesce(Subquery(receipts_subquery), 0.0, output_field=DecimalField())
    ).annotate(
        debt_calc=F("total_amount") - F("paid")
    )
    
    # 2. Số đơn chốt, doanh thu, công nợ, số khách hàng chốt, số SP chốt (đúng logic is_sales_target)
    from orders.models import OrderItem
    from inventory.models import Product as InventoryProduct
    
    valid_product_ids = list(InventoryProduct.objects.filter(category__is_sales_target=True).values_list('id', flat=True))
    is_accessory_cond = Q(items__custom_data__is_custom_size=True)
    is_main_cond = Q(items__custom_data__is_custom_size=False) | ~Q(items__custom_data__has_key='is_custom_size')
    accessory_sales_cond = is_accessory_cond & Q(items__custom_data__actual_product_id__in=valid_product_ids)
    main_sales_cond = is_main_cond & (Q(items__product__category__is_sales_target=True) | Q(items__product__isnull=True))
    sales_target_cond = (accessory_sales_cond | main_sales_cond) & Q(items__item_type='product')
    
    order_stats_query = (
        order_qs
        .values('created_by_id')
        .annotate(
            total_orders=Count('id', distinct=True),
            revenue=Sum('total_amount', distinct=True),
            debt=Sum('debt_calc', distinct=True),
            unique_customers=Count('customer_id', distinct=True),
            products_sold=Sum('items__quantity', filter=sales_target_cond)
        )
    )
    
    order_stats = {
        item['created_by_id']: (
            item['total_orders'], 
            item['revenue'], 
            item['debt'], 
            item['unique_customers'],
            item['products_sold'] or 0
        ) 
        for item in order_stats_query
    }
    
    for u in users_list:
        assigned = assigned_counts.get(u.id, 0)
        o_stats = order_stats.get(u.id, (0, 0, 0, 0, 0))
        total_orders, revenue, debt, unique_customers, products_sold = o_stats
        
        conversion_rate = (unique_customers / assigned * 100) if assigned > 0 else 0
        
        stats.append({
            "id": u.id,
            "name": u.full_name or u.username,
            "department": u.department.name if u.department else None,
            "assigned_customers": assigned,
            "closed_orders": total_orders,
            "products_sold": int(products_sold),
            "revenue": float(revenue or 0),
            "debt": float(debt or 0),
            "conversion_rate": round(conversion_rate, 2)
        })
        
    # Sắp xếp theo doanh thu giảm dần
    stats.sort(key=lambda x: x["revenue"], reverse=True)
    
    return Response(stats)

from rest_framework import viewsets
from rest_framework.decorators import action
from .models import SystemBackupConfig, BackupHistoryLog
from .serializers import SystemBackupConfigSerializer, BackupHistoryLogSerializer

class SystemBackupConfigViewSet(viewsets.ModelViewSet):
    queryset = SystemBackupConfig.objects.all()
    serializer_class = SystemBackupConfigSerializer
    permission_classes = [permissions.IsAdminUser]

    def get_object(self):
        obj, created = SystemBackupConfig.objects.get_or_create(id=1)
        return obj

    def list(self, request, *args, **kwargs):
        # Vì chỉ có 1 cấu hình hệ thống, method list sẽ trả về object duy nhất thay vì array
        instance = self.get_object()
        serializer = self.get_serializer(instance)
        return Response(serializer.data)
    
    @action(detail=False, methods=['post'])
    def trigger_backup(self, request):
        # Tính năng chạy backup ngay lập tức
        from core.tasks import run_automated_backup
        run_automated_backup.delay()
        return Response({"status": "success", "message": "Tiến trình backup đã được bắt đầu dưới nền."})

    @action(detail=False, methods=['get'])
    def list_r2_backups(self, request):
        config = self.get_object()
        if not config.r2_endpoint_url or not config.r2_access_key or not config.r2_secret_key:
            return Response({"error": "Chưa cấu hình Cloudflare R2."}, status=400)
        
        import boto3
        from botocore.client import Config
        
        try:
            s3_client = boto3.client(
                's3',
                endpoint_url=config.r2_endpoint_url,
                aws_access_key_id=config.r2_access_key,
                aws_secret_access_key=config.r2_secret_key,
                config=Config(signature_version='s3v4'),
                region_name='auto'
            )
            response = s3_client.list_objects_v2(Bucket=config.r2_bucket_name)
            files = []
            if 'Contents' in response:
                for obj in response['Contents']:
                    if obj['Key'].endswith('.tar.gz'):
                        files.append({
                            'key': obj['Key'],
                            'size': obj['Size'],
                            'last_modified': obj['LastModified'].isoformat()
                        })
                # Sắp xếp mới nhất lên đầu
                files = sorted(files, key=lambda x: x['last_modified'], reverse=True)
            return Response(files)
        except Exception as e:
            return Response({"error": str(e)}, status=500)

    @action(detail=False, methods=['post'])
    def trigger_restore(self, request):
        password = request.data.get('password')
        filename = request.data.get('filename')
        raw_sync_media = request.data.get('sync_media', True)
        if isinstance(raw_sync_media, bool):
            sync_media = raw_sync_media
        else:
            sync_media = str(raw_sync_media).strip().lower() not in ('false', '0', 'no')

        if not password or not filename:
            return Response({"error": "Thiếu thông tin mật khẩu hoặc tên file."}, status=400)
        
        # Xác thực mật khẩu
        if not request.user.check_password(password):
            return Response({"error": "Mật khẩu quản trị không chính xác."}, status=403)
        
        # Gọi tiến trình khôi phục
        from core.tasks import run_restore_task
        run_restore_task.delay(filename, sync_media=sync_media)
        return Response({"status": "success", "message": "Đã bắt đầu tiến trình khôi phục dữ liệu dưới nền."})


class BackupHistoryLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = BackupHistoryLog.objects.all()
    serializer_class = BackupHistoryLogSerializer
    permission_classes = [permissions.IsAdminUser]

    @action(detail=False, methods=['delete'])
    def clear_logs(self, request):
        count, _ = BackupHistoryLog.objects.all().delete()
        return Response({"status": "success", "message": f"Đã xoá {count} bản ghi lịch sử."})
