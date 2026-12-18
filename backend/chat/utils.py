"""
chat/utils.py
Helper functions for Internal Chat (Web Push delivery for new messages).
"""
import logging

logger = logging.getLogger(__name__)


def send_chat_message_web_push(conv, sender, msg_data: dict) -> None:
    """
    Gửi Web Push tới các thành viên trong cuộc trò chuyện (trừ người gửi).
    """
    try:
        from notifications.webpush import send_web_push_to_users

        recipient_ids = list(
            conv.participants.exclude(user_id=sender.id).values_list("user_id", flat=True)
        )
        if not recipient_ids:
            return

        sender_name = getattr(sender, "full_name", None) or getattr(sender, "username", "Đồng nghiệp")
        if conv.type == conv.TYPE_DIRECT:
            title = sender_name
        else:
            conv_title = conv.title or "Nhóm chat"
            title = f"{sender_name} · {conv_title}"

        msg_type = msg_data.get("message_type", "text")
        body = (msg_data.get("content") or "").strip()
        if not body:
            if msg_type == "image":
                body = "Đã gửi một hình ảnh"
            elif msg_type == "file":
                body = f"Đã gửi tệp: {msg_data.get('file_name') or 'Tệp đính kèm'}"
            elif msg_type == "context_doc":
                doc_code = (msg_data.get("context_data") or {}).get("doc_code", "Chứng từ")
                body = f"Đã đính kèm chứng từ: {doc_code}"
            else:
                body = "Bạn có tin nhắn mới"

        msg_id = msg_data.get("id")
        send_web_push_to_users(
            recipient_ids,
            title=title,
            body=body,
            url=f"/internal-chat?conv={conv.id}",
            tag=f"chat-msg-{msg_id}" if msg_id else f"chat-conv-{conv.id}",
            category="chat",
        )
    except Exception as exc:
        logger.warning("Chat Web Push failed for conv %s: %s", getattr(conv, "id", None), exc)

