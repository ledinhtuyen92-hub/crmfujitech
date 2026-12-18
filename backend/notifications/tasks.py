"""
notifications/tasks.py
Celery tasks for asynchronous Web Push notification delivery.
"""
import logging
from celery import shared_task

logger = logging.getLogger(__name__)


@shared_task(name="notifications.send_web_push_task", ignore_result=True)
def send_web_push_task(user_ids, title, body, url="/", tag=None, extra_data=None):
    from .webpush import send_web_push_sync

    return send_web_push_sync(
        user_ids=user_ids,
        title=title,
        body=body,
        url=url,
        tag=tag,
        extra_data=extra_data,
    )

