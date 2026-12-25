from decimal import Decimal
from django.db import transaction
from rest_framework import serializers

from .models import Quotation, QuotationItem, QuotationTemplate, SavedTemplateBlock


def get_company_info_dict(serializer_instance, obj):
    request = serializer_instance.context.get("request")
    company = None
    if hasattr(obj, "company") and obj.company:
        company = obj.company
    elif request and hasattr(request, "user") and hasattr(request.user, "company"):
        company = request.user.company

    if not company:
        return None

    logo_url = None
    if company.logo:
        try:
            logo_url = company.logo.url
        except Exception:
            logo_url = None

    stamp_url = None
    if getattr(company, "stamp_image", None):
        try:
            stamp_url = company.stamp_image.url
        except Exception:
            stamp_url = None

    signature_url = None
    if getattr(company, "director_signature", None):
        try:
            signature_url = company.director_signature.url
        except Exception:
            signature_url = None

    custom_quotation_title = ""
    custom_order_title = ""
    if hasattr(company, "settings") and company.settings:
        custom_quotation_title = company.settings.custom_quotation_title or ""
        custom_order_title = company.settings.custom_order_title or ""

    return {
        "name": company.name,
        "tax_code": company.tax_code,
        "phone": company.phone,
        "address": company.address,
        "logo": logo_url,
        "stamp": stamp_url,
        "stamp_image": stamp_url,
        "signature": signature_url,
        "director_signature": signature_url,
        "director_name": getattr(company, "director_name", "") or "",
        "director_title": getattr(company, "director_title", "") or "Giám đốc",
        "custom_quotation_title": custom_quotation_title,
        "custom_order_title": custom_order_title,
    }


class QuotationTemplateSerializer(serializers.ModelSerializer):
    company_info = serializers.SerializerMethodField()
    company_default_terms = serializers.SerializerMethodField()

    class Meta:
        model = QuotationTemplate
        fields = [
            "id",
            "name",
            "code",
            "description",
            "header_content",
            "footer_content",
            "layout_style",
            "layout_config",
            "is_default",
            "is_active",
            "is_system_template",
            "company",
            "created_at",
            "updated_at",
            "company_info",
            "company_default_terms",
        ]
        read_only_fields = ["id", "created_at", "updated_at", "company_info", "company_default_terms"]

    def get_company_info(self, obj):
        return get_company_info_dict(self, obj)

    def get_company_default_terms(self, obj):
        request = self.context.get("request")
        if request and hasattr(request, "user") and hasattr(request.user, "company"):
            company = request.user.company
            if company and hasattr(company, "settings") and company.settings:
                return company.settings.default_quotation_terms
        return ""


class QuotationItemSerializer(serializers.ModelSerializer):
    symbol = serializers.SerializerMethodField()
    unit = serializers.SerializerMethodField()

    class Meta:
        model = QuotationItem
        fields = [
            "id",
            "quotation",
            "product",
            "item_type",
            "product_name",
            "unit_price",
            "width",
            "height",
            "length",
            "thickness",
            "area",
            "spec",
            "warranty",
            "product_image",
            "custom_data",
            "quantity",
            "discount_percent",
            "line_total",
            "note",
            "symbol",
            "unit",
        ]
        read_only_fields = ["id", "line_total"]

    def get_symbol(self, obj):
        if isinstance(obj.custom_data, dict):
            return obj.custom_data.get('symbol', '')
        return ''

    def get_unit(self, obj):
        if isinstance(obj.custom_data, dict):
            return obj.custom_data.get('unit', '')
        return ''

    def validate(self, attrs):
        custom_data = attrs.get('custom_data', {})
        if custom_data and 'actual_product_id' in custom_data:
            pass # Keep product as-is for frontend grouping
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        for field in ['width', 'height', 'length', 'area', 'thickness']:
            if field in data and data[field] is not None:
                try:
                    f_val = float(data[field])
                    if f_val.is_integer():
                        data[field] = str(int(f_val))
                except (ValueError, TypeError):
                    pass
        if isinstance(instance.custom_data, dict):
            data['symbol'] = instance.custom_data.get('symbol', '')
            data['unit'] = instance.custom_data.get('unit', '')
        return data


class QuotationSerializer(serializers.ModelSerializer):
    items = QuotationItemSerializer(many=True, read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    customer_name = serializers.SerializerMethodField()
    customer_phone = serializers.SerializerMethodField()
    customer_address = serializers.SerializerMethodField()
    customer_email = serializers.SerializerMethodField()
    customer_city = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    pending_approver_id = serializers.SerializerMethodField()
    pending_approver_role_id = serializers.SerializerMethodField()
    pending_approver_name = serializers.SerializerMethodField()
    company_info = serializers.SerializerMethodField()
    customer_info = serializers.SerializerMethodField()
    order_status = serializers.SerializerMethodField()
    factory_name = serializers.CharField(source="factory.name", read_only=True, default=None)

    class Meta:
        model = Quotation
        fields = [
            "id",
            "company",
            "quotation_number",
            "template",
            "factory",
            "factory_name",
            "customer",
            "customer_name",
            "customer_phone",
            "customer_address",
            "customer_email",
            "customer_city",
            "created_by",
            "created_by_name",
            "pending_approver_id",
            "pending_approver_role_id",
            "pending_approver_name",
            "status",
            "status_display",
            "delivery_address",
            "delivery_map_link",
            "installation_date",
            "notes",
            "shipping_fee",
            "installation_fee",
            "delivery_time",
            "warranty_months",
            "payment_terms",
            "payment_terms_schedule",
            "validity_days",
            "custom_data",
            "subtotal",
            "vat_rate",
            "vat_amount",
            "discount_total",
            "total_amount",
            "items",
            "created_at",
            "updated_at",
            "company_info",
            "customer_info",
            "public_token",
            "public_link_expires_at",
            "signature_image",
            "signed_at",
            "customer_name_signed",
            "order_status",
        ]
        read_only_fields = [
            "id", "company", "quotation_number", "items", "status_display",
            "customer_name", "customer_phone", "customer_address", "customer_email", "customer_city",
            "created_by_name", "created_at", "updated_at", "company_info", "customer_info",
            "public_token", "public_link_expires_at", "signature_image", "signed_at", "customer_name_signed", "order_status",
            "pending_approver_id", "pending_approver_role_id", "pending_approver_name",
        ]

    def _pending_info(self, obj):
        if obj.status != Quotation.STATUS_PENDING_APPROVAL:
            return None
        try:
            from approvals.utils import get_pending_approval_info

            return get_pending_approval_info(obj)
        except Exception:
            return None

    def get_pending_approver_id(self, obj):
        info = self._pending_info(obj)
        return info["approver_user_id"] if info else None

    def get_pending_approver_role_id(self, obj):
        info = self._pending_info(obj)
        return info["approver_role_id"] if info else None

    def get_pending_approver_name(self, obj):
        info = self._pending_info(obj)
        return info["approver_name"] if info else None

    def get_company_info(self, obj):
        return get_company_info_dict(self, obj)

    def get_customer_info(self, obj):
        if obj.customer:
            if getattr(obj, "customer_name_snapshot", ""):
                return {
                    "name": obj.customer_name_snapshot,
                    "phone": obj.customer_phone_snapshot,
                    "email": obj.customer.email, # we didn't snapshot email, fallback to live
                    "address": obj.customer_address_snapshot,
                    "city": obj.customer_city_snapshot,
                    "company_name": obj.customer_company_snapshot,
                    "tax_code": obj.customer_tax_code_snapshot,
                }
            return {
                "name": obj.customer.name,
                "phone": obj.customer.phone,
                "email": obj.customer.email,
                "address": obj.customer.address,
                "city": obj.customer.city,
                "company_name": getattr(obj.customer, "company_name", "") or "",
                "tax_code": getattr(obj.customer, "tax_code", "") or "",
            }
        return None

    def get_order_status(self, obj):
        from orders.models import Order
        latest_order = Order.objects.filter(quotation=obj).order_by("-id").first()
        if latest_order:
            return latest_order.status
        return None

    def get_customer_name(self, obj):
        if getattr(obj, "customer_name_snapshot", ""): return obj.customer_name_snapshot
        return obj.customer.name if obj.customer else ""
        
    def get_customer_phone(self, obj):
        if getattr(obj, "customer_name_snapshot", ""): return obj.customer_phone_snapshot
        return obj.customer.phone if obj.customer else ""
        
    def get_customer_address(self, obj):
        if getattr(obj, "customer_name_snapshot", ""): return obj.customer_address_snapshot
        return obj.customer.address if obj.customer else ""
        
    def get_customer_email(self, obj):
        return obj.customer.email if obj.customer else ""
        
    def get_customer_city(self, obj):
        if getattr(obj, "customer_name_snapshot", ""): return obj.customer_city_snapshot
        return obj.customer.city if obj.customer else ""

    @transaction.atomic
    def create(self, validated_data):
        items_data = self.initial_data.get('items')
        instance = super().create(validated_data)
        if items_data is not None and isinstance(items_data, list):
            self._save_items(instance, items_data)
        return instance

    @transaction.atomic
    def update(self, instance, validated_data):
        items_data = self.initial_data.get('items')
        instance = super().update(instance, validated_data)
        if items_data is not None and isinstance(items_data, list):
            instance.items.all().delete()
            self._save_items(instance, items_data)
        return instance

    def _save_items(self, quotation, items_data):
        items_to_create = []
        for it in items_data:
            prod_id = it.get('product')
            if not isinstance(prod_id, int):
                prod_id = None
            
            qty = int(it.get('quantity', 1) or 1)
            u_price = Decimal(str(it.get('unit_price', 0) or 0))
            disc = Decimal(str(it.get('discount_percent', 0) or 0))
            area_val = Decimal(str(it.get('area', 0) or 0))
            custom_d = it.get('custom_data', {}) or {}
            if 'symbol' in it and it.get('symbol') is not None:
                custom_d['symbol'] = it.get('symbol')
            if 'unit' in it and it.get('unit') is not None:
                custom_d['unit'] = it.get('unit')
            unit_str = str(custom_d.get('unit', '') or it.get('unit', '')).lower()
            if ('m2' in unit_str or 'm²' in unit_str) and area_val > 0:
                calc_total = area_val * Decimal(qty) * u_price * (Decimal(1) - disc / Decimal(100))
            else:
                calc_total = Decimal(qty) * u_price * (Decimal(1) - disc / Decimal(100))

            items_to_create.append(QuotationItem(
                quotation=quotation,
                product_id=prod_id,
                item_type=it.get('item_type', QuotationItem.ITEM_TYPE_PRODUCT),
                product_name=it.get('product_name', 'Sản phẩm'),
                unit_price=u_price,
                width=Decimal(str(it.get('width', 0) or 0)),
                height=Decimal(str(it.get('height', 0) or 0)),
                length=Decimal(str(it.get('length', 0) or 0)),
                thickness=Decimal(str(it.get('thickness', 0) or 0)),
                area=area_val,
                quantity=qty,
                discount_percent=disc,
                line_total=Decimal(str(it.get('line_total', calc_total) or calc_total)),
                spec=it.get('spec', '') or '',
                warranty=it.get('warranty', '') or '',
                product_image=it.get('product_image', '') or '',
                note=it.get('note', '') or '',
                custom_data=custom_d,
            ))
        if items_to_create:
            QuotationItem.objects.bulk_create(items_to_create)

class SavedTemplateBlockSerializer(serializers.ModelSerializer):
    class Meta:
        model = SavedTemplateBlock
        fields = [
            "id",
            "company",
            "name",
            "block_type",
            "props",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "company", "created_at", "updated_at"]
