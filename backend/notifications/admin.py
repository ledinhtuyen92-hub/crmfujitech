from django.contrib import admin

from .models import Notification, PushSubscription, WebPushConfig


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    list_display = ["title", "type", "recipient", "company", "is_read", "created_at"]
    list_filter = ["type", "is_read", "company"]
    search_fields = ["title", "message", "recipient__full_name"]
    readonly_fields = ["created_at"]
    list_per_page = 50


@admin.register(PushSubscription)
class PushSubscriptionAdmin(admin.ModelAdmin):
    list_display = ["user", "device_label", "is_active", "last_used_at", "updated_at"]
    list_filter = ["is_active", "company"]
    search_fields = ["user__username", "user__full_name", "device_label", "endpoint"]
    readonly_fields = ["created_at", "updated_at", "last_used_at"]


@admin.register(WebPushConfig)
class WebPushConfigAdmin(admin.ModelAdmin):
    list_display = ["id", "claims_email", "updated_at"]
