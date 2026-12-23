"""
Django Signals cho Orders app.
Kích hoạt khi Order.status thay đổi sang 'approved':
  1. Tự động xuất kho (InventoryTransaction) cho mỗi OrderItem
  2. Tự động tạo ProductionOrder
  3. Gửi notification cho người tạo đơn
  4. Gửi notification cho Quản lý khi có đơn mới cần duyệt
"""
import logging

from django.db import transaction
from django.db.models.signals import post_save, pre_save, post_delete
from django.dispatch import receiver

logger = logging.getLogger(__name__)


@receiver(pre_save, sender="orders.Order")
def track_order_status_change(sender, instance, **kwargs):
    """
    Trước khi save, lưu lại status cũ vào _original_status
    để so sánh sau khi save.
    """
    if kwargs.get('raw'):
        return
    if instance.pk:
        try:
            original = sender.objects.get(pk=instance.pk)
            instance._original_status = original.status
        except sender.DoesNotExist:
            instance._original_status = None
    else:
        instance._original_status = None


@receiver(post_delete, sender="orders.Order")
def on_order_deleted(sender, instance, **kwargs):
    """
    Khi xóa đơn hàng, cần đồng bộ lại trạng thái Khách hàng
    """
    sync_customer_pipeline_status(instance.customer)


@receiver(post_save, sender="orders.Order")
def on_order_saved(sender, instance, created, **kwargs):
    """
    Sau khi save Order:
    - Nếu MỚI TẠO → thông báo cho Quản lý/Kế toán
    - Nếu STATUS THAY ĐỔI SANG 'approved' → xuất kho + tạo lệnh SX + thông báo
    - Nếu STATUS THAY ĐỔI SANG 'rejected' → thông báo cho người tạo
    """
    if kwargs.get('raw'):
        return
    from orders.models import Order

    if created:
        # Chỉ thông báo "cần duyệt" khi đơn mới tạo ở trạng thái Chờ duyệt
        if instance.status == Order.STATUS_PENDING:
            _notify_managers_new_order(instance)
        return

    original_status = getattr(instance, "_original_status", None)
    if original_status == instance.status:
        # Không có thay đổi status
        return

    if instance.status == Order.STATUS_APPROVED:
        _handle_order_approved(instance)
    elif instance.status == Order.STATUS_REJECTED:
        _handle_order_rejected(instance)
    elif instance.status == Order.STATUS_CANCELLED:
        _handle_order_cancelled(instance)
    elif instance.status == Order.STATUS_PENDING:
        _handle_order_pending(instance)

    # Nếu đơn hàng bị mất trạng thái approved (ví dụ: chuyển sang canceled, draft), đồng bộ lại Khách hàng
    if original_status == Order.STATUS_APPROVED and instance.status != Order.STATUS_APPROVED:
        sync_customer_pipeline_status(instance.customer)


def _notify_managers_new_order(order):
    """Gửi thông báo cho Quản lý và Kế toán khi có đơn hàng mới."""
    try:
        from users.models import User
        from notifications.utils import notify_order_pending
        from django.db.models import Q

        # Lấy users có quyền approve hoặc là company admin
        recipients = User.objects.filter(
            company=order.company,
            is_active=True,
        ).filter(
            Q(is_company_admin=True)
            | Q(role__permissions__code="orders.approve")
        ).exclude(
            id=order.created_by_id  # Không gửi cho chính người tạo
        ).distinct()

        notify_order_pending(order, recipients)
    except Exception as exc:
        logger.error("Failed to notify managers for new order %s: %s", order.order_number, exc)

def sync_customer_pipeline_status(customer):
    """
    Đồng bộ lại trạng thái Khách hàng (Pipeline) dựa trên số lượng đơn hàng đã duyệt.
    """
    if not customer:
        return
    try:
        from orders.models import Order
        from crm.models import Customer
        valid_count = customer.orders.exclude(status__in=[Order.STATUS_CANCELLED, Order.STATUS_REJECTED]).count()
        
        # Nếu có từ 2 đơn trở lên -> Khách hàng quay lại (Mua thêm)
        if valid_count >= 2:
            if customer.status != Customer.STATUS_REPEAT_ORDER:
                customer.status = Customer.STATUS_REPEAT_ORDER
                customer.save(update_fields=['status'])
        # Nếu mới có 1 đơn -> Khách hàng mới chốt (Đã có đơn hàng)
        elif valid_count == 1:
            if customer.status != Customer.STATUS_HAS_ORDER:
                customer.status = Customer.STATUS_HAS_ORDER
                customer.save(update_fields=['status'])
        else:
            # valid_count == 0
            # Chỉ lùi trạng thái về 'Sắp chốt' nếu khách hàng đang bị đánh dấu là đã có đơn hàng
            if customer.status in [Customer.STATUS_HAS_ORDER, Customer.STATUS_REPEAT_ORDER]:
                customer.status = Customer.STATUS_ACTIVE
                customer.save(update_fields=['status'])
    except Exception as exc:
        logger.error("Failed to sync customer pipeline status for customer %s: %s", customer.id, exc)


@transaction.atomic
def _handle_order_approved(order):
    """
    Xử lý khi đơn hàng được duyệt:
    1. Xuất kho cho từng OrderItem
    2. Tạo ProductionOrder
    3. Gửi notification
    """
    # Tự động tạo Lệnh xuất kho chờ duyệt và Lệnh sản xuất nếu đủ điều kiện tài chính
    check_and_trigger_mo_gate(order)

    # 4. Thông báo cho người tạo đơn
    try:
        from notifications.utils import notify_order_approved
        notify_order_approved(order)
    except Exception as exc:
        logger.error("Failed to send approved notification for order %s: %s", order.order_number, exc)

    # 5. Tự động chuyển trạng thái Khách hàng (Pipeline)
    sync_customer_pipeline_status(order.customer)

def check_and_trigger_mo_gate(order):
    """Cổng kiểm soát MO: Chỉ khởi tạo lệnh SX & Xuất kho khi đơn đã duyệt, ĐÃ PHÁT LỆNH SX/KHO và đủ điều kiện tài chính."""
    if order.status != order.STATUS_APPROVED:
        return
    if not getattr(order, "is_fulfillment_released", True):
        logger.info(
            "MO Gate HOLD: Order %s is approved (sales confirmed) with is_fulfillment_released=False; skipping inventory/production trigger.",
            order.order_number,
        )
        return
    allowed_statuses = [
        order.FIN_STATUS_DEPOSIT_PAID,
        order.FIN_STATUS_FULLY_PAID,
        order.FIN_STATUS_CREDIT_APPROVED,
    ]
    logger.info(
        "MO Gate: Order %s | status=%s | financial_status=%s | company_id=%s",
        order.order_number, order.status, order.financial_status, order.company_id
    )
    if order.financial_status in allowed_statuses:
        # Nhạc trưởng Workflow sẽ tự động kiểm tra xem module nào được bật tiếp theo
        from orders.workflow import OrderWorkflowEngine
        factory_id = getattr(order, '_factory_id', None)
        if not factory_id and isinstance(order.custom_data, dict):
            factory_id = order.custom_data.get('factory_id')
        # Fallback: đọc trực tiếp từ FK factory trên Order (đặt khi tạo/sửa đơn)
        if not factory_id:
            factory_id = order.factory_id
        OrderWorkflowEngine.trigger_next_step(order, current_step=None, factory_id=factory_id)
    else:
        logger.info("Order %s approved but waiting for deposit payment to open Workflow Gate.", order.order_number)


def _create_production_order(order, factory_id=None):
    """Tự động tạo ProductionOrder sau khi kho cấp vật tư."""
    try:
        from production.models import ProductionOrder
        from orders.models import Order
        from core.numbering import derive_code_from_order
        from django.db import transaction

        with transaction.atomic():
            # Khóa đơn hàng trong transaction để tránh race condition khi duyệt xuất kho nhiều mục cùng lúc
            Order.objects.select_for_update().get(id=order.id)
            
            # Kiểm tra tránh duplicate
            if not ProductionOrder.objects.filter(order=order).exists():
                # Thừa kế hậu tố từ mã đơn hàng: DH-21072026-001 → LSX-21072026-001
                po_code = derive_code_from_order(order.order_number, order.company, "lsx")
                ProductionOrder.objects.create(
                    company=order.company,
                    order=order,
                    factory_id=factory_id,
                    production_order_code=po_code,
                    status=ProductionOrder.STATUS_PENDING,
                )
                logger.info("Auto-created ProductionOrder for order %s with code %s", order.order_number, po_code)
    except Exception as exc:
        logger.error("Failed to create ProductionOrder for order %s: %s", order.order_number, exc)



def _create_pending_inventory_export(order):
    """
    Tạo lệnh xuất kho cho đơn hàng vừa được duyệt.

    Logic:
    - Nếu người tạo đơn có quyền 'inventory.skip_export_approval':
        + Thử tự động xuất kho ngay (không cần chờ duyệt).
        + Nếu kho đủ hàng → duyệt luôn, trừ tồn, kích hoạt bước tiếp theo.
        + Nếu kho thiếu bất kỳ sản phẩm nào → tạo phiếu pending và thông báo thủ kho.
    - Nếu không có quyền skip: tạo phiếu pending như bình thường.

    Mã phiếu: thừa kế hậu tố từ mã đơn hàng (DH-21072026-001 → EXP-21072026-001).
    """
    try:
        from core.numbering import derive_code_from_order
        from inventory.models import InventoryTransaction, StockLevel

        # Xóa toàn bộ dòng rejected cũ của đơn hàng này để tạo phiếu mới sạch
        InventoryTransaction.objects.filter(
            reference_order=order,
            type=InventoryTransaction.TYPE_EXPORT,
            status=InventoryTransaction.STATUS_REJECTED
        ).delete()

        # Kiểm tra xem đã có dòng pending/completed nào chưa (để tránh tạo trùng)
        pending_or_done = InventoryTransaction.objects.filter(
            reference_order=order,
            type=InventoryTransaction.TYPE_EXPORT,
        ).exclude(status=InventoryTransaction.STATUS_REJECTED)

        if pending_or_done.exists():
            # Đã có phiếu đang chờ duyệt hoặc hoàn thành → không tạo thêm
            return

        # Kiểm tra quyền bỏ qua duyệt xuất kho của người tạo đơn
        creator = order.created_by
        can_skip = (
            creator is not None and
            creator.role is not None and
            creator.role.permissions.filter(code="inventory.skip_export_approval").exists()
        )

        # Sinh mã phiếu: thừa kế hậu tố từ mã đơn hàng
        # VD: FUJI-DH-21072026-001 → FUJI-EXP-21072026-001
        txn_code = derive_code_from_order(order.order_number, order.company, "export")

        # Thu thập danh sách sản phẩm cần xuất
        export_items = []
        for item in order.items.select_related("product", "product__category").all():
            # Skip services as they don't require physical stock outward
            if item.item_type == 'service' or (item.product and item.product.product_type == 'service'):
                continue

            actual_product_id = item.custom_data.get('actual_product_id') if isinstance(item.custom_data, dict) else None

            if actual_product_id:
                from inventory.models import Product
                real_product = Product.objects.select_related('category').filter(id=actual_product_id).first()
                txn_product = real_product if real_product else item.product
                custom_name = real_product.name if real_product else (item.product.name if item.product else item.product_name)
            else:
                txn_product = item.product
                custom_name = item.product.name if item.product else item.product_name

            # Bỏ qua nếu sản phẩm thực tế thuộc danh mục không quản lý kho vận
            if txn_product and txn_product.category and not txn_product.category.is_inventory_tracked:
                continue

            dims = []

            def format_dim(val):
                f_val = float(val)
                return f"{int(f_val)}" if f_val.is_integer() else f"{f_val}"

            if not actual_product_id:
                if hasattr(item, 'length') and item.length and float(item.length) > 0: dims.append(format_dim(item.length))
                if hasattr(item, 'height') and item.height and float(item.height) > 0: dims.append(format_dim(item.height))
                if hasattr(item, 'width') and item.width and float(item.width) > 0: dims.append(format_dim(item.width))
                if hasattr(item, 'thickness') and item.thickness and float(item.thickness) > 0: dims.append(format_dim(item.thickness))

                if dims:
                    custom_name += f" ({' x '.join(dims)})"

            export_items.append({
                "product": txn_product,
                "custom_name": custom_name,
                "quantity": item.quantity,
            })

        if not export_items:
            # Không có sản phẩm nào cần xuất kho (toàn dịch vụ)
            logger.info("No inventory-tracked items for order %s, skipping export creation.", order.order_number)
            return

        # ─── Xác định nhà máy & kho liên kết bắt buộc từ đơn hàng ───
        order_factory = getattr(order, 'factory', None)
        target_warehouse = None
        if order_factory and order_factory.linked_warehouse:
            target_warehouse = order_factory.linked_warehouse

        # ─── Nếu người tạo có quyền bỏ qua duyệt: thử auto-approve ───
        if can_skip:
            logger.info(
                "Order %s: creator %s has skip_export_approval perm. Attempting auto-approve.",
                order.order_number, creator.username if creator else "N/A"
            )

            # NGUYÊN TẮC BẮT BUỘC:
            # 1. Nếu đơn hàng có kho liên kết từ nhà máy: TUYỆT ĐỐI chỉ kiểm tra tồn kho tại kho liên kết đó.
            #    Nếu thiếu bất kỳ sản phẩm nào -> chuyển về lệnh duyệt tay, KHÔNG ĐƯỢC lấy từ kho khác!
            # 2. Nếu đơn hàng không có kho liên kết: không tự ý duyệt mà chuyển về duyệt tay để thủ kho chọn kho.
            auto_approve_allowed = False
            insufficient_products = []

            if target_warehouse is not None:
                all_sufficient = True
                for ei in export_items:
                    stock = StockLevel.objects.filter(
                        product=ei["product"], warehouse=target_warehouse
                    ).first()
                    qty = stock.quantity if stock else 0
                    if qty < ei["quantity"]:
                        all_sufficient = False
                        insufficient_products.append(ei["product"].name if ei["product"] else ei["custom_name"])

                if all_sufficient:
                    auto_approve_allowed = True
                else:
                    logger.info(
                        "Order %s: target linked warehouse '%s' (factory: %s) lacks stock for: %s. Falling back to manual approval.",
                        order.order_number, target_warehouse.name, order_factory.name if order_factory else "N/A", insufficient_products
                    )
            else:
                logger.info(
                    "Order %s: no linked warehouse found for factory %s. Falling back to manual approval.",
                    order.order_number, order_factory.name if order_factory else "None"
                )

            if auto_approve_allowed and target_warehouse is not None:
                # Kho liên kết đủ hàng → tạo phiếu completed và trừ tồn kho luôn
                from django.db import transaction as db_transaction
                with db_transaction.atomic():
                    for ei in export_items:
                        stock, _ = StockLevel.objects.select_for_update().get_or_create(
                            product=ei["product"],
                            warehouse=target_warehouse,
                            defaults={"quantity": 0}
                        )
                        stock.quantity -= ei["quantity"]
                        stock.save(update_fields=["quantity"])

                        txn = InventoryTransaction.objects.create(
                            company=order.company,
                            transaction_code=txn_code,
                            type=InventoryTransaction.TYPE_EXPORT,
                            status=InventoryTransaction.STATUS_COMPLETED,
                            product=ei["product"],
                            custom_product_name=ei["custom_name"],
                            warehouse=target_warehouse,
                            factory=order_factory,
                            quantity=ei["quantity"],
                            unit_cost=0,
                            reference_order=order,
                            note=f"Tự động xuất kho (bỏ qua duyệt) cho đơn hàng {order.order_number}",
                            created_by=creator,
                        )

                        # Cảnh báo tồn kho thấp nếu cần
                        if stock.is_low_stock and stock.min_quantity > 0:
                            try:
                                from notifications.utils import notify_inventory_low
                                notify_inventory_low(stock)
                            except Exception:
                                pass

                logger.info(
                    "Auto-approved inventory export for order %s (warehouse: %s, factory: %s).",
                    order.order_number, target_warehouse.name, order_factory.name if order_factory else "N/A"
                )

                # Kích hoạt bước tiếp theo ngay
                try:
                    from orders.workflow import OrderWorkflowEngine
                    OrderWorkflowEngine.trigger_next_step(
                        order, current_step="inventory", factory_id=order_factory.id if order_factory else None
                    )
                except Exception as e:
                    logger.error("Error triggering next step after auto-approve for order %s: %s", order.order_number, e)
                return

            else:
                # Kho liên kết thiếu hàng hoặc không có kho liên kết → thông báo cho người có quyền duyệt
                _notify_export_pending_insufficient_stock(
                    order, export_items, warehouse=target_warehouse, missing_items=insufficient_products
                )
                # Tiếp tục tạo phiếu pending bên dưới với warehouse=target_warehouse và factory=order_factory

        # ─── Tạo phiếu xuất kho ở trạng thái PENDING (chuyển về duyệt tay) ───
        pending_note = (
            f"Lệnh xuất kho chờ duyệt cho đơn hàng {order.order_number}"
            if target_warehouse else
            f"Lệnh xuất kho chờ duyệt cho đơn hàng {order.order_number} (Chưa chỉ định nhà máy/kho liên kết)"
        )
        for ei in export_items:
            InventoryTransaction.objects.create(
                company=order.company,
                transaction_code=txn_code,
                type=InventoryTransaction.TYPE_EXPORT,
                status=InventoryTransaction.STATUS_PENDING,
                product=ei["product"],
                custom_product_name=ei["custom_name"],
                warehouse=target_warehouse,
                factory=order_factory,
                quantity=ei["quantity"],
                unit_cost=0,
                reference_order=order,
                note=pending_note,
                created_by=order.approved_by or creator,
            )
        logger.info(
            "Created pending InventoryTransaction(s) for order %s with code %s (warehouse: %s, factory: %s)",
            order.order_number, txn_code, target_warehouse.name if target_warehouse else "None", order_factory.name if order_factory else "None"
        )
    except Exception as exc:
        logger.error("Failed to create/update pending InventoryTransaction for order %s: %s", order.order_number, exc)


def _notify_export_pending_insufficient_stock(order, export_items, warehouse=None, missing_items=None):
    """
    Thông báo cho những người có quyền duyệt xuất kho khi kho thiếu hàng
    hoặc khi đơn hàng chưa xác định được nhà máy/kho liên kết,
    ngay cả khi người tạo đơn có quyền bỏ qua duyệt.
    """
    try:
        from users.models import User
        from notifications.utils import create_notification
        from notifications.models import Notification

        if missing_items:
            short_items_str = ", ".join(missing_items)
        else:
            short_items_str = ", ".join(
                ei["product"].name if ei["product"] else ei["custom_name"]
                for ei in export_items
            )

        factory_info = f" (Nhà máy {order.factory.name})" if getattr(order, 'factory', None) else ""

        if warehouse is None:
            notif_title = "Xuất kho cần duyệt - Chưa chọn nhà máy/kho"
            notif_message = (
                f"Đơn hàng {order.order_number} chưa có kho liên kết (chưa chọn nhà máy hoặc nhà máy chưa gắn kho) "
                f"nên không thể tự động xuất kho. Vui lòng chọn kho và duyệt lệnh xuất kho thủ công."
            )
        else:
            notif_title = "Xuất kho cần duyệt - Thiếu hàng"
            notif_message = (
                f"Đơn hàng {order.order_number}{factory_info} không thể tự động xuất do kho '{warehouse.name}' "
                f"không đủ hàng cho: {short_items_str}. "
                f"Vui lòng bổ sung hàng vào kho và duyệt lệnh xuất kho."
            )

        recipients = User.objects.filter(
            company=order.company,
            is_active=True,
            role__permissions__code="inventory.approve_export",
        ).distinct()

        for recipient in recipients:
            create_notification(
                company=order.company,
                recipient=recipient,
                notif_type=Notification.TYPE_INVENTORY_LOW,
                title=notif_title,
                message=notif_message,
                link=f"/inventory?tab=export&order={order.id}",
                sender=None,
            )
        logger.info(
            "Notified %d approvers about pending export for order %s.",
            recipients.count(), order.order_number
        )
    except Exception as exc:
        logger.error("Failed to notify approvers about pending export for order %s: %s", order.order_number, exc)




def _handle_order_rejected(order):
    """Gửi thông báo khi đơn bị từ chối."""
    try:
        from notifications.utils import notify_order_rejected
        notify_order_rejected(order)
    except Exception as exc:
        logger.error("Failed to send rejected notification for order %s: %s", order.order_number, exc)


def _handle_order_cancelled(order):
    """
    Xử lý khi đơn hàng bị HỦY (Cancelled):
    1. Hủy Lệnh sản xuất (nếu chưa hoàn thành)
    2. Hủy Lệnh xuất kho (nếu chưa hoàn thành)
    """
    try:
        from production.models import ProductionOrder
        from inventory.models import InventoryTransaction

        # 1. Hủy lệnh sản xuất chưa hoàn thành
        ProductionOrder.objects.filter(
            order=order
        ).exclude(
            status=ProductionOrder.STATUS_COMPLETED
        ).update(status=ProductionOrder.STATUS_CANCELLED)
        
        # 2. Hủy các lệnh xuất kho chờ duyệt
        InventoryTransaction.objects.filter(
            reference_order=order,
            status=InventoryTransaction.STATUS_PENDING,
            type=InventoryTransaction.TYPE_EXPORT
        ).update(status=InventoryTransaction.STATUS_REJECTED)
        
        logger.info("Successfully cancelled related MO and Export transactions for cancelled order %s", order.order_number)
    except Exception as exc:
        logger.error("Failed to cancel related transactions for order %s: %s", order.order_number, exc)


def _handle_order_pending(order):
    """
    Xu ly khi don hang chuyen ve lai trang thai Cho duyet (VD: do nguoi dung chinh sua don hang):
    1. Huy Lenh san xuat (neu chua hoan thanh)
    2. Huy Lenh xuat kho (neu chua hoan thanh)
    """
    try:
        from production.models import ProductionOrder
        from inventory.models import InventoryTransaction

        # 1. Huy lenh san xuat chua hoan thanh
        ProductionOrder.objects.filter(
            order=order
        ).exclude(
            status=ProductionOrder.STATUS_COMPLETED
        ).update(status=ProductionOrder.STATUS_CANCELLED)
        
        # 2. Huy cac lenh xuat kho cho duyet
        InventoryTransaction.objects.filter(
            reference_order=order,
            status=InventoryTransaction.STATUS_PENDING,
            type=InventoryTransaction.TYPE_EXPORT
        ).update(status=InventoryTransaction.STATUS_REJECTED)
        
        import logging
        logger = logging.getLogger(__name__)
        logger.info("Successfully cancelled related MO and Export transactions for pending order %s", order.order_number)
    except Exception as exc:
        import logging
        logger = logging.getLogger(__name__)
        logger.error("Failed to cancel related transactions for order %s: %s", order.order_number, exc)
