from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from users.views import TenantQuerySetMixin
from users.permissions import ActionBasedPermission
from core.pagination import StandardPagination
from django.db.models import Sum, Q, Count

from .models import Order, OrderItem
from .serializers import OrderItemSerializer, OrderSerializer


class OrderViewSet(TenantQuerySetMixin, viewsets.ModelViewSet):
    """
    CRUD đơn hàng — cô lập theo company.
    Action đặc biệt: POST /orders/{id}/approve/ — duyệt đơn hàng.
    Backend chặn cứng: chỉ user có quyền orders.approve mới duyệt được.
    """
    module_code = "orders"

    queryset = Order.objects.select_related(
        "company", "customer", "quotation", "created_by", "approved_by",
        "delivery_order", "warranty_card"
    ).prefetch_related(
        "items", "production_orders", "inventory_transactions"
    ).order_by("-created_at")
    serializer_class = OrderSerializer
    pagination_class = StandardPagination
    permission_classes = [permissions.IsAuthenticated, ActionBasedPermission]
    
    action_permissions = {
        "list": "orders.view",
        "retrieve": ["orders.view", "delivery.shipper"],
        "create": "orders.create",
        "update": "orders.edit",
        "partial_update": "orders.edit",
        "destroy": "orders.delete",
        "approve": "orders.approve",
        "release_fulfillment": "orders.release_fulfillment",
        "trigger_production": "orders.approve",
        "reject": "orders.approve",
        "cancel": "orders.cancel",
        "request_credit_approval": "finance.request_credit",
        "export_excel": "orders.export_single_excel",
        "export_accounting_excel": "orders.export_excel",
    }

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        # Phân quyền xem dữ liệu
        if not user.is_superuser and not user.has_perm_code("orders.view_all"):
            from django.db.models import Q
            managed_deps = user.managed_departments.all()
            
            base_q = Q(created_by=user)
            if managed_deps.exists():
                base_q |= Q(created_by__department__in=managed_deps)
                
            if user.has_perm_code("delivery.shipper"):
                base_q |= Q(delivery_order__shipper_user=user)
                
            qs = qs.filter(base_q)
        # Filter theo trạng thái
        order_status = self.request.query_params.get("status")
        if order_status:
            qs = qs.filter(status=order_status)
            
        # Filter theo người tạo / phụ trách
        created_by = self.request.query_params.get("created_by")
        if created_by:
            qs = qs.filter(created_by_id=created_by)

        # Filter theo thanh toán & công nợ
        fin_status = self.request.query_params.get("financial_status")
        
        # Filter theo đối tượng thanh toán
        payment_target = self.request.query_params.get("payment_target")
        if payment_target:
            qs = qs.filter(payment_target=payment_target)

        if fin_status == "pending_credit":
            from approvals.models import ApprovalRequest
            from django.contrib.contenttypes.models import ContentType
            from django.db.models import Exists, OuterRef
            ct = ContentType.objects.get_for_model(qs.model)
            pending_requests = ApprovalRequest.objects.filter(
                content_type=ct, 
                object_id=OuterRef('pk'), 
                status=ApprovalRequest.STATUS_PENDING,
                title__startswith="Duyệt xuất kho nợ"
            )
            qs = qs.filter(Exists(pending_requests))
        elif fin_status:
            qs = qs.filter(financial_status=fin_status)

        # Filter theo vận hành kho
        export_status = self.request.query_params.get("export_status")
        if export_status == "rejected":
            from inventory.models import InventoryTransaction
            from django.db.models import Exists, OuterRef
            active_exports = InventoryTransaction.objects.filter(
                reference_order=OuterRef('pk'),
                type=InventoryTransaction.TYPE_EXPORT
            ).exclude(status=InventoryTransaction.STATUS_REJECTED)
            rejected_exports = InventoryTransaction.objects.filter(
                reference_order=OuterRef('pk'),
                type=InventoryTransaction.TYPE_EXPORT,
                status=InventoryTransaction.STATUS_REJECTED
            )
            qs = qs.filter(
                status="approved",
                financial_status__in=["fully_paid", "deposit_paid", "credit_approved"]
            ).filter(~Exists(active_exports), Exists(rejected_exports))
        elif export_status == "pending_release":
            qs = qs.filter(status="approved", is_fulfillment_released=False)
        elif export_status == "pending_export":
            from inventory.models import InventoryTransaction
            from django.db.models import Exists, OuterRef
            pending_exports = InventoryTransaction.objects.filter(
                reference_order=OuterRef('pk'),
                type=InventoryTransaction.TYPE_EXPORT,
                status=InventoryTransaction.STATUS_PENDING
            )
            qs = qs.filter(Exists(pending_exports))

        # Tìm kiếm theo tên khách, SĐT khách, mã đơn hàng
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q
            qs = qs.filter(
                Q(order_number__icontains=search) | 
                Q(customer__name__icontains=search) |
                Q(customer__phone__icontains=search)
            )

        without_warranty = self.request.query_params.get("without_warranty")
        if without_warranty == "true":
            qs = qs.filter(warranty_card__isnull=True)

        ready_for_delivery = self.request.query_params.get("ready_for_delivery")
        if ready_for_delivery == "true":
            qs = qs.filter(production_orders__status="completed", delivery_order__isnull=True)
            
        return qs

    def list(self, request, *args, **kwargs):
        qs = self.filter_queryset(self.get_queryset()).prefetch_related("items__product", "payment_receipts")
        
        stats = qs.aggregate(
            total_pending=Count('id', filter=Q(status='pending')),
            total_approved=Count('id', filter=Q(status='approved')),
            total_completed=Count('id', filter=Q(status='completed')),
            total_pending_release=Count('id', filter=Q(status='approved', is_fulfillment_released=False)),
            total_revenue=Sum('total_amount', filter=Q(status__in=['approved', 'completed']))
        )
        
        # Xử lý trường hợp Sum trả về None nếu không có đơn hàng nào
        if stats['total_revenue'] is None:
            stats['total_revenue'] = 0
        
        # Đếm tổng số đơn đang chờ duyệt từ queryset gốc (không bị ảnh hưởng bởi filter hiện tại)
        base_qs = self.get_queryset()
        stats['global_pending'] = base_qs.filter(status='pending').count()

        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            response = self.get_paginated_response(serializer.data)
            response.data['stats'] = stats
            return response

        serializer = self.get_serializer(qs, many=True)
        return Response({'results': serializer.data, 'stats': stats})

    def destroy(self, request, *args, **kwargs):
        order = self.get_object()
        
        # Kiểm tra Lệnh xuất kho (InventoryTransaction)
        # Chỉ cho phép xóa nếu KHÔNG có phiếu xuất kho nào, hoặc tất cả đều đã bị Hủy/Từ chối
        has_active_inventory = order.inventory_transactions.filter(type='export').exclude(status='rejected').exists()
        if has_active_inventory:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"detail": "Không thể xóa đơn hàng. Vui lòng Hủy hoặc Từ chối lệnh xuất kho trước."})
            
        # Kiểm tra Lệnh sản xuất (ProductionOrder)
        if hasattr(order, 'production_order') and order.production_order.status != 'cancelled':
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"detail": "Không thể xóa đơn hàng. Đang có Lệnh sản xuất chưa bị hủy."})
            
        # Kiểm tra Lệnh giao hàng (DeliveryOrder)
        if hasattr(order, 'delivery_order') and order.delivery_order.status not in ['failed']:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"detail": "Không thể xóa đơn hàng. Đang có Lệnh giao hàng chưa bị hủy hoặc thất bại."})

        return super().destroy(request, *args, **kwargs)

    def perform_create(self, serializer):
        from core.numbering import generate_order_number
        company = self.request.user.company
        order_number = generate_order_number(company)
        
        user = self.request.user
        require_approval = user.role and user.role.permissions.filter(code="orders.require_approval").exists()
        initial_status = "pending" if require_approval else "approved"
        
        serializer.validated_data["status"] = initial_status
        if initial_status == "approved":
            raw_release = self.request.data.get("release_fulfillment", True)
            release_flag = raw_release.lower() not in ("false", "0", "no") if isinstance(raw_release, str) else bool(raw_release)
            serializer.validated_data["is_fulfillment_released"] = release_flag
            if release_flag:
                from django.utils import timezone
                serializer.validated_data["fulfillment_released_at"] = timezone.now()
                serializer.validated_data["fulfillment_released_by"] = user
        
        order = serializer.save(
            company=company,
            created_by=self.request.user,
            order_number=order_number,
        )
        order.generate_payment_milestones()
        
        if require_approval:
            try:
                from approvals.models import ApprovalRequest, ApprovalStep
                from django.contrib.contenttypes.models import ContentType
                ct = ContentType.objects.get_for_model(order)
                req = ApprovalRequest.objects.create(
                    company=company,
                    content_type=ct,
                    object_id=order.id,
                    requester=self.request.user,
                    title=f"Phê duyệt Đơn hàng {order.order_number}",
                    description=f"Đơn hàng {order.order_number} — Khách hàng: {order.customer.name if order.customer else 'Khách lẻ'}",
                    status=ApprovalRequest.STATUS_PENDING,
                )
                ApprovalStep.objects.create(
                    request=req,
                    step_order=1,
                    status=ApprovalStep.STATUS_PENDING,
                )
            except Exception as e:
                import traceback
                with open("error_approval.txt", "w", encoding="utf-8") as f:
                    f.write(traceback.format_exc())

    def perform_update(self, serializer):
        instance = self.get_object()
        
        # Nếu chỉ cập nhật các trường phụ (như payment_target), không reset trạng thái
        safe_fields = {"payment_target"}
        updated_fields = set(serializer.validated_data.keys())
        if updated_fields and updated_fields.issubset(safe_fields):
            serializer.save()
            return
            
        old_status = instance.status
        old_total = instance.total_amount or 0
        old_qty = sum(item.quantity for item in instance.items.all())
        edit_reason = str(self.request.data.get("edit_reason") or "").strip()

        new_status = serializer.validated_data.get("status", instance.status)
        if new_status != instance.status:
            if hasattr(instance, 'delivery_order') and instance.delivery_order.status == 'delivered':
                from rest_framework.exceptions import ValidationError
                raise ValidationError({"status": "Không thể thay đổi trạng thái khi Đơn hàng đã được giao thành công."})
            if hasattr(instance, 'production_order') and instance.production_order.status in ['in_progress', 'completed'] and new_status in ['pending', 'rejected', 'cancelled']:
                from rest_framework.exceptions import ValidationError
                raise ValidationError({"status": "Không thể chuyển về chờ duyệt/hủy khi Lệnh sản xuất đang thực hiện hoặc đã hoàn thành."})
        user = self.request.user
        require_approval = user.role and user.role.permissions.filter(code="orders.require_approval").exists()

        # Kiểm tra xem đây có phải là cập nhật thông số kỹ thuật / kích thước an toàn trên đơn "Chờ phát lệnh SX/Kho"
        is_safe_technical_edit = False
        if (
            old_status == Order.STATUS_APPROVED
            and not getattr(instance, "is_fulfillment_released", True)
            and not instance.production_orders.exists()
        ):
            from inventory.models import InventoryTransaction
            has_active_export = InventoryTransaction.objects.filter(
                reference_order=instance,
                type=InventoryTransaction.TYPE_EXPORT,
            ).exclude(status=InventoryTransaction.STATUS_REJECTED).exists()

            if not has_active_export:
                customer_changed = (
                    "customer" in serializer.validated_data
                    and serializer.validated_data["customer"] != instance.customer
                )
                money_changed = False
                for m_field in ("total_amount", "subtotal", "discount_total", "vat_rate", "vat_amount", "shipping_fee", "installation_fee"):
                    if m_field in serializer.validated_data:
                        old_v = float(getattr(instance, m_field) or 0)
                        new_v = float(serializer.validated_data[m_field] or 0)
                        if abs(old_v - new_v) >= 0.01:
                            money_changed = True
                            break

                items_changed = False
                raw_items = self.request.data.get("items")
                if raw_items is not None and isinstance(raw_items, list):
                    def _commercial_sig_db(it):
                        return (
                            it.product_id,
                            str(it.item_type or "product"),
                            str(it.product_name or "").strip(),
                            int(it.quantity or 1),
                            round(float(it.unit_price or 0), 2),
                            round(float(it.discount_percent or 0), 2),
                        )

                    def _commercial_sig_payload(it):
                        p_val = it.get("product")
                        p_id = p_val if isinstance(p_val, int) else None
                        return (
                            p_id,
                            str(it.get("item_type") or "product"),
                            str(it.get("product_name") or "Sản phẩm").strip(),
                            int(it.get("quantity") or 1),
                            round(float(it.get("unit_price") or 0), 2),
                            round(float(it.get("discount_percent") or 0), 2),
                        )

                    old_sigs = [_commercial_sig_db(x) for x in instance.items.all().order_by("id")]
                    new_sigs = [_commercial_sig_payload(x) for x in raw_items]
                    if old_sigs != new_sigs:
                        items_changed = True

                if not customer_changed and not money_changed and not items_changed:
                    is_safe_technical_edit = True

        if old_status in ["pending", "rejected", "approved"]:
            if is_safe_technical_edit:
                serializer.validated_data["status"] = "approved"
            elif require_approval:
                serializer.validated_data["status"] = "pending"
            else:
                serializer.validated_data["status"] = "approved"
            
        kwargs = {}
        if 'customer' in serializer.validated_data:
            new_customer = serializer.validated_data['customer']
            if new_customer:
                kwargs['customer_name_snapshot'] = new_customer.name or ''
                kwargs['customer_company_snapshot'] = getattr(new_customer, 'company_name', '') or ''
                kwargs['customer_tax_code_snapshot'] = getattr(new_customer, 'tax_code', '') or ''
                kwargs['customer_phone_snapshot'] = getattr(new_customer, 'phone', '') or ''
                kwargs['customer_address_snapshot'] = getattr(new_customer, 'address', '') or ''
                kwargs['customer_city_snapshot'] = getattr(new_customer, 'city', '') or ''
            else:
                kwargs['customer_name_snapshot'] = ''
                kwargs['customer_company_snapshot'] = ''
                kwargs['customer_tax_code_snapshot'] = ''
                kwargs['customer_phone_snapshot'] = ''
                kwargs['customer_address_snapshot'] = ''
                kwargs['customer_city_snapshot'] = ''

        order = serializer.save(**kwargs)
        order.generate_payment_milestones()

        # Tính toán biến động (Auto-Diff) và ghi nhận lịch sử chỉnh sửa
        new_total = order.total_amount or 0
        new_qty = sum(item.quantity for item in order.items.all())

        diff_amount = new_total - old_total
        if diff_amount != 0:
            diff_sign = "+" if diff_amount > 0 else ""
            amount_diff_str = f"Tổng tiền: {old_total:,.0f} đ ➜ {new_total:,.0f} đ ({diff_sign}{diff_amount:,.0f} đ)"
        else:
            amount_diff_str = f"Tổng tiền: {new_total:,.0f} đ (Không đổi)"

        diff_qty = new_qty - old_qty
        if diff_qty != 0:
            diff_qty_sign = "+" if diff_qty > 0 else ""
            qty_diff_str = f"SL: {old_qty} ➜ {new_qty} SP ({diff_qty_sign}{diff_qty})"
        else:
            qty_diff_str = f"SL: {new_qty} SP (Không đổi)"

        diff_summary = f"{amount_diff_str} | {qty_diff_str}"

        # Ghi nhận audit trail vào custom_data nếu có lý do hoặc đơn hàng đã từng duyệt/chờ duyệt
        if edit_reason or old_status in ["pending", "rejected", "approved"]:
            from django.utils import timezone
            now_str = timezone.now().strftime("%d/%m/%Y %H:%M")
            user_display = getattr(self.request.user, 'full_name', '') or self.request.user.get_full_name() or self.request.user.username
            edit_entry = {
                "timestamp": now_str,
                "user_id": self.request.user.id,
                "user_name": user_display,
                "reason": edit_reason or "Cập nhật thông tin đơn hàng",
                "old_total": float(old_total),
                "new_total": float(new_total),
                "diff_amount": float(diff_amount),
                "old_qty": int(old_qty),
                "new_qty": int(new_qty),
                "diff_summary": diff_summary,
            }
            custom_d = dict(order.custom_data or {})
            history = list(custom_d.get("edit_history") or [])
            history.append(edit_entry)
            custom_d["edit_history"] = history
            custom_d["last_edit_reason"] = edit_reason or "Cập nhật thông tin đơn hàng"
            custom_d["last_edit_diff"] = diff_summary
            order.custom_data = custom_d
            order.save(update_fields=["custom_data"])

        if is_safe_technical_edit:
            # Cập nhật kỹ thuật không đổi giá trị trên đơn Chờ phát lệnh: không hủy/tạo lại ApprovalRequest, chỉ báo Giám đốc
            try:
                from django.db.models import Q
                from users.models import User
                from notifications.models import Notification
                from notifications.utils import create_notification

                user_display = getattr(self.request.user, 'full_name', '') or self.request.user.username
                recipients = User.objects.filter(
                    company=order.company,
                    is_active=True,
                ).filter(
                    Q(is_superuser=True)
                    | Q(role__permissions__code__in=["orders.approve", "orders.release_fulfillment"])
                ).exclude(id=self.request.user.id).distinct()

                for rec in recipients:
                    create_notification(
                        company=order.company,
                        recipient=rec,
                        notif_type=Notification.TYPE_SYSTEM_UPDATE,
                        title=f"Đơn {order.order_number} đã cập nhật thông số",
                        message=(
                            f"{user_display} vừa cập nhật kích thước/thông số đơn {order.order_number} "
                            f"(giá trị đơn không đổi). Mời kiểm tra để Phát lệnh SX & Xuất kho."
                        ),
                        link="/orders",
                        sender=self.request.user,
                    )
            except Exception as e:
                import logging
                logging.getLogger(__name__).warning(f"Failed notifying release approvers for {order.order_number}: {e}")
        elif old_status in ["pending", "rejected", "approved"]:
            from approvals.models import ApprovalRequest, ApprovalStep
            from django.contrib.contenttypes.models import ContentType
            ct = ContentType.objects.get_for_model(order)
            
            # Hủy tất cả request cũ đang pending dù có require_approval hay không
            ApprovalRequest.objects.filter(
                content_type=ct,
                object_id=order.id,
                status=ApprovalRequest.STATUS_PENDING
            ).update(status=ApprovalRequest.STATUS_CANCELED)

            if require_approval:
                try:
                    desc_lines = [
                        f"Đơn hàng {order.order_number} — Khách hàng: {order.customer.name if order.customer else 'Khách lẻ'}",
                    ]
                    if edit_reason:
                        desc_lines.append(f"Lý do sửa: {edit_reason}")
                    if diff_summary:
                        desc_lines.append(f"Biến động: {diff_summary}")

                    req = ApprovalRequest.objects.create(
                        company=order.company,
                        content_type=ct,
                        object_id=order.id,
                        requester=self.request.user,
                        title=f"Phê duyệt Đơn hàng {order.order_number} (Cập nhật)",
                        description="\n".join(desc_lines),
                        status=ApprovalRequest.STATUS_PENDING,
                    )
                    ApprovalStep.objects.create(
                        request=req,
                        step_order=1,
                        status=ApprovalStep.STATUS_PENDING,
                    )
                except Exception as e:
                    pass

    @action(detail=True, methods=["post"], url_path="approve")
    def approve(self, request, pk=None):
        """
        POST /api/orders/{id}/approve/
        Duyệt đơn hàng — chỉ user có quyền orders.approve.
        - release_fulfillment=True (mặc định): duyệt và mở cổng Xuất kho & Sản xuất luôn.
        - release_fulfillment=False: chỉ duyệt xác nhận đơn & tính doanh số Sale, giữ cổng SX/Kho đóng.
        """
        order = self.get_object()

        # Kiểm tra quyền approve
        if not request.user.is_superuser and not request.user.has_perm_code("orders.approve"):
            return Response(
                {"detail": "Bạn không có quyền duyệt đơn hàng."},
                status=status.HTTP_403_FORBIDDEN,
            )

        from approvals.utils import can_user_act_on_pending_step, get_pending_approval_step

        pending_step = get_pending_approval_step(order)
        can_act, deny_msg = can_user_act_on_pending_step(request.user, pending_step, "order", order.company)
        if not can_act:
            return Response({"detail": deny_msg}, status=status.HTTP_403_FORBIDDEN)

        raw_release = request.data.get("release_fulfillment", True)
        if isinstance(raw_release, str):
            release_fulfillment = raw_release.lower() not in ("false", "0", "no")
        else:
            release_fulfillment = bool(raw_release)

        if release_fulfillment and not request.user.is_superuser and not request.user.has_perm_code("orders.release_fulfillment"):
            return Response(
                {
                    "detail": "Bạn chưa được cấp quyền 'Phát lệnh Sản xuất & Xuất kho đơn hàng'. "
                              "Vui lòng chỉ chọn chế độ 'Duyệt xác nhận & Tính doanh số'."
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            factory_id = request.data.get("factory_id")
            if factory_id:
                order.factory_id = factory_id
                order.save(update_fields=["factory", "updated_at"])
                
                # Vẫn giữ lại cho compatibility nếu cần
                order._factory_id = factory_id
                if isinstance(order.custom_data, dict):
                    order.custom_data["factory_id"] = factory_id
                
            order.approve(approved_by_user=request.user, release_fulfillment=release_fulfillment)
            from approvals.models import ApprovalRequest, ApprovalStep
            from django.contrib.contenttypes.models import ContentType
            ct = ContentType.objects.get_for_model(order)
            reqs = ApprovalRequest.objects.filter(content_type=ct, object_id=order.id)
            for req in reqs:
                req.status = ApprovalRequest.STATUS_APPROVED
                req.save(update_fields=["status"])
                req.steps.filter(status=ApprovalStep.STATUS_PENDING).update(status=ApprovalStep.STATUS_APPROVED, acted_by=request.user)
        except ValueError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            OrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="release_fulfillment")
    def release_fulfillment(self, request, pk=None):
        """
        POST /api/orders/{id}/release_fulfillment/
        Phát lệnh Sản xuất & Xuất kho cho đơn hàng đã duyệt (trước đó đang giữ ở trạng thái Chờ phát lệnh).
        """
        order = self.get_object()

        can_release = (
            request.user.is_superuser
            or request.user.has_perm_code("orders.release_fulfillment")
        )
        if not can_release:
            return Response(
                {"detail": "Bạn không có quyền phát lệnh Sản xuất & Xuất kho."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if order.status not in [Order.STATUS_APPROVED, Order.STATUS_COMPLETED]:
            return Response(
                {"detail": "Đơn hàng phải ở trạng thái Đã duyệt mới có thể phát lệnh Sản xuất & Xuất kho."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from django.utils import timezone
        factory_id = request.data.get("factory_id")
        if factory_id:
            order.factory_id = factory_id
            order._factory_id = factory_id
            if isinstance(order.custom_data, dict):
                order.custom_data["factory_id"] = factory_id

        order.is_fulfillment_released = True
        order.fulfillment_released_at = timezone.now()
        order.fulfillment_released_by = request.user
        update_fields = [
            "is_fulfillment_released", "fulfillment_released_at",
            "fulfillment_released_by", "updated_at", "custom_data",
        ]
        if factory_id:
            update_fields.append("factory")
        order.save(update_fields=update_fields)

        from orders.signals import check_and_trigger_mo_gate
        check_and_trigger_mo_gate(order)

        return Response(
            OrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="trigger_production")
    def trigger_production(self, request, pk=None):
        """POST /api/orders/{id}/trigger_production/ - Tạo lại lệnh sản xuất thủ công"""
        order = self.get_object()

        if not request.user.is_superuser and not request.user.has_perm_code("orders.approve"):
            return Response({"detail": "Bạn không có quyền thực hiện."}, status=status.HTTP_403_FORBIDDEN)

        if order.production_orders.exists():
            return Response({"detail": "Đơn hàng đã có lệnh sản xuất."}, status=status.HTTP_400_BAD_REQUEST)

        if order.status not in [Order.STATUS_APPROVED, Order.STATUS_COMPLETED]:
            return Response({"detail": "Chỉ đơn hàng đã duyệt hoặc hoàn thành mới có thể tạo lệnh sản xuất."}, status=status.HTTP_400_BAD_REQUEST)

        factory_id = request.data.get("factory_id")
        
        try:
            from orders.workflow import OrderWorkflowEngine
            OrderWorkflowEngine._trigger_production(order, factory_id=factory_id)
            return Response({"detail": "Đã tạo lệnh sản xuất thành công."})
        except Exception as e:
            return Response({"detail": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=["post"], url_path="reject")
    def reject(self, request, pk=None):
        """POST /api/orders/{id}/reject/ — Từ chối đơn hàng."""
        order = self.get_object()

        if not request.user.is_superuser and not request.user.has_perm_code("orders.approve"):
            return Response(
                {"detail": "Bạn không có quyền từ chối đơn hàng."},
                status=status.HTTP_403_FORBIDDEN,
            )

        from approvals.utils import can_user_act_on_pending_step, get_pending_approval_step

        pending_step = get_pending_approval_step(order)
        can_act, deny_msg = can_user_act_on_pending_step(request.user, pending_step, "order", order.company)
        if not can_act:
            return Response({"detail": deny_msg}, status=status.HTTP_403_FORBIDDEN)

        if order.status != Order.STATUS_PENDING:
            return Response(
                {"detail": "Chỉ có thể từ chối đơn đang ở trạng thái 'Chờ duyệt'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if hasattr(order, 'production_order') and order.production_order.status != 'cancelled':
            return Response(
                {"detail": "Đơn hàng đang có lệnh sản xuất. Cần hủy lệnh sản xuất trước."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if hasattr(order, 'delivery_order') and order.delivery_order.status == 'delivered':
            return Response(
                {"detail": "Đơn hàng đã giao thành công, không thể từ chối."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        order.status = Order.STATUS_REJECTED
        order.approved_by = request.user
        order.save(update_fields=["status", "approved_by", "updated_at"])
        try:
            from approvals.models import ApprovalRequest, ApprovalStep
            from django.contrib.contenttypes.models import ContentType
            ct = ContentType.objects.get_for_model(order)
            reqs = ApprovalRequest.objects.filter(content_type=ct, object_id=order.id)
            for req in reqs:
                req.status = ApprovalRequest.STATUS_REJECTED
                req.save(update_fields=["status"])
                req.steps.filter(status=ApprovalStep.STATUS_PENDING).update(status=ApprovalStep.STATUS_REJECTED, acted_by=request.user)
        except Exception:
            pass
        return Response(
            OrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="re-request-export")
    def re_request_export(self, request, pk=None):
        """POST /api/orders/{id}/re-request-export/ — Gửi lại lệnh xuất kho sau khi bị từ chối."""
        order = self.get_object()

        if not request.user.is_superuser and not request.user.has_perm_code("orders.edit") and request.user != order.created_by:
            return Response(
                {"detail": "Chỉ người tạo đơn hoặc người có quyền chỉnh sửa đơn hàng mới được yêu cầu xuất kho lại."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if order.status != Order.STATUS_APPROVED:
            return Response(
                {"detail": "Đơn hàng phải ở trạng thái Đã duyệt mới có thể yêu cầu xuất kho."},
                status=status.HTTP_400_BAD_REQUEST,
            )
            
        from orders.signals import _create_pending_inventory_export
        _create_pending_inventory_export(order)
        
        return Response({"detail": "Đã gửi lại yêu cầu xuất kho thành công."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="cancel")
    def cancel(self, request, pk=None):
        """POST /api/orders/{id}/cancel/ — Hủy đơn hàng."""
        order = self.get_object()
        if order.status in [Order.STATUS_COMPLETED, Order.STATUS_CANCELLED]:
            return Response(
                {"detail": "Không thể hủy đơn hàng đã hoàn thành hoặc đã bị hủy."},
                status=status.HTTP_400_BAD_REQUEST,
            )
            
        if hasattr(order, 'delivery_order') and order.delivery_order.status == 'delivered':
            return Response(
                {"detail": "Đơn hàng đã giao thành công, không thể hủy."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if hasattr(order, 'production_order') and order.production_order.status in ['in_progress', 'completed']:
            return Response(
                {"detail": "Đơn hàng đang trong quá trình sản xuất hoặc đã xong. Vui lòng hủy Lệnh sản xuất trước."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        order.status = Order.STATUS_CANCELLED
        order.save(update_fields=["status", "updated_at"])
        
        # Hủy các lệnh xuất kho đang chờ duyệt
        from inventory.models import InventoryTransaction
        order.inventory_transactions.filter(status=InventoryTransaction.STATUS_PENDING).update(status=InventoryTransaction.STATUS_REJECTED)
        
        try:
            from approvals.models import ApprovalRequest, ApprovalStep
            from django.contrib.contenttypes.models import ContentType
            ct = ContentType.objects.get_for_model(order)
            reqs = ApprovalRequest.objects.filter(content_type=ct, object_id=order.id)
            for req in reqs:
                req.status = ApprovalRequest.STATUS_REJECTED
                req.save(update_fields=["status"])
                req.steps.filter(status=ApprovalStep.STATUS_PENDING).update(status=ApprovalStep.STATUS_REJECTED, acted_by=request.user)
        except Exception:
            pass

        return Response(
            OrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="resubmit")
    def resubmit(self, request, pk=None):
        """POST /api/orders/{id}/resubmit/ — Trình duyệt lại đơn hàng đã bị từ chối."""
        order = self.get_object()
        if order.status != Order.STATUS_REJECTED:
            return Response(
                {"detail": "Chỉ có thể trình duyệt lại đơn hàng đã bị từ chối."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        order.status = Order.STATUS_PENDING
        order.approved_by = None
        order.save(update_fields=["status", "approved_by", "updated_at"])

        approver_id = request.data.get("approver_id")
        description = request.data.get("description", f"Phê duyệt lại Đơn hàng {order.order_number}")
        
        approver = None
        if approver_id:
            from users.models import User
            try:
                approver = User.objects.get(id=approver_id, company=order.company)
            except User.DoesNotExist:
                return Response({"detail": "Người duyệt không hợp lệ."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            from approvals.models import ApprovalRequest, ApprovalStep
            from django.contrib.contenttypes.models import ContentType
            ct = ContentType.objects.get_for_model(order)

            desc_lines = [
                f"Đơn hàng {order.order_number} — Khách hàng: {order.customer.name if order.customer else 'Khách lẻ'}",
            ]
            if description:
                desc_lines.append(f"Lý do trình duyệt lại: {description}")

            req = ApprovalRequest.objects.create(
                company=order.company,
                content_type=ct,
                object_id=order.id,
                requester=request.user,
                title=f"Phê duyệt lại Đơn hàng {order.order_number}",
                description="\n".join(desc_lines),
                status=ApprovalRequest.STATUS_PENDING,
            )
            ApprovalStep.objects.create(
                request=req,
                approver_user=approver,
                step_order=1,
                status=ApprovalStep.STATUS_PENDING,
            )

            try:
                from notifications.models import Notification
                from notifications.utils import create_notification
                from users.models import User
                from django.db.models import Q

                customer_name = order.customer.name if order.customer else "Khách lẻ"
                sender_name = getattr(request.user, "full_name", "") or request.user.username
                if approver and approver.id != request.user.id:
                    recipients = [approver]
                else:
                    recipients = User.objects.filter(
                        company=order.company,
                        is_active=True,
                    ).filter(
                        Q(is_superuser=True) | Q(role__permissions__code="orders.approve")
                    ).exclude(id=request.user.id).distinct()

                for recipient in recipients:
                    create_notification(
                        company=order.company,
                        recipient=recipient,
                        notif_type=Notification.TYPE_ORDER_NEW,
                        title=f"Yêu cầu duyệt lại đơn hàng {order.order_number}",
                        message=f"{sender_name} đã trình duyệt lại đơn hàng {order.order_number} (Khách: {customer_name}).",
                        link=f"/orders/{order.id}",
                        sender=request.user,
                    )
            except Exception:
                pass

            # Ghi nhận lịch sử trình duyệt lại vào custom_data
            if description:
                from django.utils import timezone
                now_str = timezone.now().strftime("%d/%m/%Y %H:%M")
                user_display = getattr(request.user, 'full_name', '') or request.user.get_full_name() or request.user.username
                total_val = float(order.total_amount or 0)
                qty_val = sum(it.quantity for it in order.items.all())
                edit_entry = {
                    "timestamp": now_str,
                    "user_id": request.user.id,
                    "user_name": user_display,
                    "reason": f"Trình duyệt lại: {description}",
                    "old_total": total_val,
                    "new_total": total_val,
                    "diff_amount": 0.0,
                    "old_qty": qty_val,
                    "new_qty": qty_val,
                    "diff_summary": "Trình duyệt lại đơn hàng (Không đổi số liệu)",
                }
                custom_d = dict(order.custom_data or {})
                history = list(custom_d.get("edit_history") or [])
                history.append(edit_entry)
                custom_d["edit_history"] = history
                custom_d["last_edit_reason"] = description
                order.custom_data = custom_d
                order.save(update_fields=["custom_data"])
        except Exception:
            pass

        return Response(
            OrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="request_credit_approval")
    def request_credit_approval(self, request, pk=None):
        """POST /api/orders/{id}/request_credit_approval/ — Trình duyệt xuất kho nợ cho đơn hàng."""
        order = self.get_object()
        if order.financial_status in [Order.FIN_STATUS_FULLY_PAID, Order.FIN_STATUS_CREDIT_APPROVED]:
            return Response(
                {"detail": "Đơn hàng này đã đủ điều kiện xuất kho, không cần trình duyệt nợ."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        approver_id = request.data.get("approver_id")
        if not approver_id:
            return Response({"detail": "Vui lòng chọn người duyệt nợ."}, status=status.HTTP_400_BAD_REQUEST)

        from approvals.models import ApprovalRequest, ApprovalStep
        from users.models import User
        from django.db.models import Q

        approver = User.objects.filter(
            id=approver_id,
            company=order.company,
            is_active=True
        ).first()

        if not approver:
            return Response({"detail": "Người duyệt không hợp lệ hoặc đã bị vô hiệu hóa."}, status=status.HTTP_400_BAD_REQUEST)

        # Kiểm tra quyền duyệt nợ
        if not approver.is_superuser:
            if not approver.role or not approver.role.permissions.filter(code="finance.approve_credit").exists():
                return Response(
                    {"detail": "Người duyệt được chọn không có quyền phê duyệt nợ (finance.approve_credit)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        req = ApprovalRequest.objects.create(
            company=order.company,
            title=f"Duyệt xuất kho nợ - {order.order_number}",
            description=f"Khách hàng {order.customer.name} còn nợ {order.remaining_debt:,.0f} đ. Trình duyệt xuất kho trước khi thu đủ tiền.",
            requester=request.user,
            content_object=order,
            status=ApprovalRequest.STATUS_PENDING,
        )

        ApprovalStep.objects.create(
            request=req,
            step_order=1,
            approver_user=approver,
            status=ApprovalStep.STATUS_PENDING,
        )

        if approver.id != request.user.id:
            try:
                from notifications.models import Notification
                from notifications.utils import create_notification

                sender_name = getattr(request.user, "full_name", "") or request.user.username
                create_notification(
                    company=order.company,
                    recipient=approver,
                    notif_type=Notification.TYPE_ORDER_NEW,
                    title=f"Duyệt xuất kho nợ - {order.order_number}",
                    message=f"{sender_name} trình duyệt xuất kho nợ đơn {order.order_number} (Còn nợ: {order.remaining_debt:,.0f} đ).",
                    link=f"/orders/{order.id}",
                    sender=request.user,
                )
            except Exception:
                pass

        return Response(
            {"detail": "Đã gửi yêu cầu trình duyệt xuất kho nợ tới người duyệt!"},
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["get"], url_path="export-excel")
    def export_excel(self, request, pk=None):
        """GET /api/orders/orders/{id}/export-excel/ — Xuất 1 đơn hàng ra Excel đúng mẫu."""
        import re
        from django.http import HttpResponse
        from sales.excel_exporter import build_single_document_workbook

        order = self.get_object()
        xlsx_bytes = build_single_document_workbook(order, doc_type="order")
        safe_code = re.sub(r"[^A-Za-z0-9_.-]+", "_", order.order_number or f"DonHang_{order.id}")
        response = HttpResponse(
            xlsx_bytes,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="{safe_code}.xlsx"'
        return response

    @action(detail=False, methods=["get"], url_path="export-accounting-excel")
    def export_accounting_excel(self, request):
        """
        GET /api/orders/orders/export-accounting-excel/?ids=1,2,3&include_details=1
        Xuất bảng kê tổng hợp nhiều đơn hàng cho kế toán (+ từng sheet đơn chi tiết đúng mẫu).
        """
        from django.http import HttpResponse
        from django.utils import timezone
        from sales.excel_exporter import build_accounting_orders_workbook

        qs = self.filter_queryset(self.get_queryset()).prefetch_related("items__product", "payment_receipts")
        ids_param = (request.query_params.get("ids") or "").strip()
        if ids_param:
            ids_list = [int(x.strip()) for x in ids_param.split(",") if x.strip().isdigit()]
            if ids_list:
                qs = qs.filter(id__in=ids_list)

        include_details = str(request.query_params.get("include_details", "1")).lower() not in ("0", "false", "no")
        xlsx_bytes = build_accounting_orders_workbook(
            qs,
            company=getattr(request.user, "company", None),
            include_detail_sheets=include_details,
        )
        date_tag = timezone.localdate().strftime("%Y%m%d")
        response = HttpResponse(
            xlsx_bytes,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="BangKe_DonHang_{date_tag}.xlsx"'
        return response

    def perform_destroy(self, instance):
        if instance.payment_receipts.exists():
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Không thể xóa đơn hàng đã có phiếu thu tiền. Vui lòng xóa phiếu thu trước.")

        from production.models import ProductionOrder
        ProductionOrder.objects.filter(order=instance).delete()
        from inventory.models import InventoryTransaction
        InventoryTransaction.objects.filter(reference_order=instance).update(reference_order=None)
        try:
            from approvals.models import ApprovalRequest
            from django.contrib.contenttypes.models import ContentType
            ct = ContentType.objects.get_for_model(instance)
            ApprovalRequest.objects.filter(content_type=ct, object_id=instance.id).delete()
        except Exception:
            pass
        instance.delete()


class OrderItemViewSet(viewsets.ModelViewSet):
    """CRUD dòng sản phẩm trong đơn hàng — filter qua order.company."""
    module_code = "orders"

    queryset = OrderItem.objects.select_related(
        "order__company", "product"
    ).order_by("order", "id")
    serializer_class = OrderItemSerializer
    permission_classes = [permissions.IsAuthenticated, ActionBasedPermission]
    
    action_permissions = {
        "list": ["orders.view", "orders.create", "orders.edit"],
        "retrieve": ["orders.view", "orders.create", "orders.edit"],
        "create": ["orders.create", "orders.edit"],
        "update": ["orders.create", "orders.edit"],
        "partial_update": ["orders.create", "orders.edit"],
        "destroy": ["orders.create", "orders.edit"],
    }

    def get_queryset(self):
        user = self.request.user
        if user.is_superuser and user.company_id is None:
            return super().get_queryset()
        return self.queryset.filter(order__company=user.company)
