"""Dịch vụ gửi Email (SMTP) cho mã xác thực OTP đặt lại mật khẩu.

- Đọc toàn bộ thông số từ biến môi trường (.env) qua `settings`.
- Khi chưa cấu hình `SMTP_HOST` (chế độ Dev/Test), tự động in mã OTP ra log/console
  của backend để kiểm thử toàn bộ luồng mà không cần SMTP thật.
"""

from email.message import EmailMessage
from email.utils import formataddr
import html
import logging
import smtplib
import ssl
from typing import Literal

from app.config import settings

logger = logging.getLogger("vico_qms.email")


def _build_otp_email_message(
    *,
    to_email: str,
    full_name: str,
    otp_code: str,
    expire_minutes: int,
) -> EmailMessage:
    from_email = (settings.smtp_from_email or settings.smtp_username or "no-reply@vico.vn").strip()
    from_name = (settings.smtp_from_name or "VICO QMS").strip()

    msg = EmailMessage()
    msg["Subject"] = f"[VICO QMS] Mã xác thực đặt lại mật khẩu: {otp_code}"
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = to_email

    plain_body = (
        f"Xin chào {full_name},\n\n"
        f"Hệ thống VICO QMS nhận được yêu cầu đặt lại mật khẩu cho tài khoản {to_email}.\n\n"
        f"Mã xác thực OTP của bạn là: {otp_code}\n"
        f"Mã có hiệu lực trong {expire_minutes} phút và chỉ sử dụng được 1 lần.\n\n"
        f"Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này và báo cho Quản trị hệ thống.\n\n"
        f"Trân trọng,\n"
        f"{from_name}"
    )
    msg.set_content(plain_body, subtype="plain", charset="utf-8")

    safe_name = html.escape(full_name)
    safe_email = html.escape(to_email)
    safe_from = html.escape(from_name)
    safe_otp = html.escape(otp_code)

    html_body = f"""<!DOCTYPE html>
<html lang="vi">
<body style="margin:0;padding:24px;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:28px;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#4F46E5;text-transform:uppercase;">
      {safe_from}
    </div>
    <h1 style="font-size:18px;margin:8px 0 14px 0;color:#0F172A;">
      Yêu cầu đặt lại mật khẩu
    </h1>
    <p style="font-size:14px;line-height:1.6;margin:0 0 14px 0;">
      Xin chào <strong>{safe_name}</strong>,<br/>
      Hệ thống nhận được yêu cầu đặt lại mật khẩu cho tài khoản <strong>{safe_email}</strong>.
    </p>
    <div style="margin:20px 0;padding:18px;background:#EEF2FF;border:1px dashed #6366F1;border-radius:10px;text-align:center;">
      <div style="font-size:12px;color:#475569;margin-bottom:6px;">Mã xác thực OTP của bạn</div>
      <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#312E81;font-family:'Courier New',monospace;">
        {safe_otp}
      </div>
      <div style="font-size:12px;color:#64748B;margin-top:8px;">
        Hiệu lực trong <strong>{expire_minutes} phút</strong> · Chỉ dùng được 1 lần
      </div>
    </div>
    <p style="font-size:13px;line-height:1.5;color:#475569;margin:0;">
      Tuyệt đối không chia sẻ mã này cho người khác. Nếu bạn không yêu cầu đặt lại mật khẩu,
      vui lòng bỏ qua email này.
    </p>
  </div>
</body>
</html>"""
    msg.add_alternative(html_body, subtype="html", charset="utf-8")
    return msg


def send_password_reset_otp_email(
    *,
    to_email: str,
    full_name: str,
    otp_code: str,
    expire_minutes: int,
) -> Literal["smtp", "console"]:
    """Gửi mã OTP qua SMTP thật hoặc in ra console/log khi chưa cấu hình SMTP_HOST."""
    host = settings.smtp_host.strip()
    if not host and settings.is_production:
        # Production tuyệt đối không in mã OTP ra log (ai đọc được log sẽ đặt lại được mật khẩu người khác)
        logger.error("Không gửi được OTP đặt lại mật khẩu: APP_ENV=production nhưng chưa cấu hình SMTP_HOST.")
        raise RuntimeError("SMTP chưa được cấu hình trên môi trường production.")
    if not host:
        banner = (
            "\n"
            "============================================================\n"
            "[VICO QMS - DEV/TEST EMAIL OTP] Chưa cấu hình SMTP_HOST\n"
            f"  Người nhận : {full_name} <{to_email}>\n"
            f"  Mã OTP     : {otp_code}\n"
            f"  Hiệu lực   : {expire_minutes} phút (dùng 1 lần)\n"
            "============================================================\n"
        )
        logger.warning(banner)
        print(banner, flush=True)
        return "console"

    msg = _build_otp_email_message(
        to_email=to_email,
        full_name=full_name,
        otp_code=otp_code,
        expire_minutes=expire_minutes,
    )
    timeout = max(5, int(settings.smtp_timeout_seconds or 15))
    port = int(settings.smtp_port or (465 if settings.smtp_use_ssl else 587))
    username = settings.smtp_username.strip()
    password = settings.smtp_password

    try:
        context = ssl.create_default_context()
        if settings.smtp_use_ssl:
            with smtplib.SMTP_SSL(host, port, timeout=timeout, context=context) as server:
                if username:
                    server.login(username, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=timeout) as server:
                server.ehlo()
                if settings.smtp_use_tls:
                    server.starttls(context=context)
                    server.ehlo()
                if username:
                    server.login(username, password)
                server.send_message(msg)
        return "smtp"
    except Exception as exc:
        logger.exception("Không thể gửi email OTP qua SMTP (%s:%s)", host, port)
        raise RuntimeError(f"Gửi email SMTP thất bại: {exc}") from exc


def send_agent_review_digest_email(
    *,
    to_emails: list[str],
    proposals: list[object],
) -> bool:
    """Gửi email tóm tắt đề xuất cải tiến Agent hàng ngày (chỉ khi đã cấu hình SMTP_HOST)."""
    host = settings.smtp_host.strip()
    recipients = [e.strip() for e in to_emails if e and "@" in e]
    if not host or not recipients or not proposals:
        return False

    from_email = (
        settings.smtp_from_email or settings.smtp_username or "no-reply@vico.vn"
    ).strip()
    from_name = (settings.smtp_from_name or "VICO QMS").strip()

    plain_lines = [
        f"Xin chào Quản trị viên / Phòng NCCN,",
        "",
        f"Agent duyệt bài học hàng ngày vừa tạo {len(proposals)} đề xuất cải tiến mới trên VICO QMS:",
        "",
    ]
    html_items: list[str] = []
    for idx, p in enumerate(proposals, start=1):
        agent_name = str(getattr(p, "agent_name", ""))
        priority = str(getattr(p, "priority", "MEDIUM"))
        p_type = str(getattr(p, "proposal_type", ""))
        title = str(getattr(p, "title", ""))
        summary = str(getattr(p, "summary", ""))
        plain_lines.append(f"{idx}. [{priority}] ({agent_name} · {p_type}) {title}")
        if summary:
            plain_lines.append(f"   {summary[:240]}")
        html_items.append(
            f"<li style='margin-bottom:10px;'><strong>[{html.escape(priority)}] "
            f"{html.escape(agent_name)} · {html.escape(p_type)}</strong> — "
            f"{html.escape(title)}<br/>"
            f"<span style='color:#475569;font-size:13px;'>{html.escape(summary[:240])}</span></li>"
        )
    plain_lines.extend(
        [
            "",
            "Vui lòng đăng nhập VICO QMS → Kho Tri Thức & AI → Học tập & Cải tiến Agent để xem diff và duyệt.",
        ]
    )

    msg = EmailMessage()
    msg["Subject"] = f"[VICO QMS] {len(proposals)} đề xuất cải tiến AI Agent chờ duyệt"
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = ", ".join(recipients)
    msg.set_content("\n".join(plain_lines), subtype="plain", charset="utf-8")
    html_body = f"""<!DOCTYPE html>
<html lang="vi">
<body style="margin:0;padding:24px;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:24px;">
    <div style="font-size:12px;font-weight:700;color:#4F46E5;text-transform:uppercase;">{html.escape(from_name)}</div>
    <h1 style="font-size:18px;margin:8px 0 12px 0;">{len(proposals)} đề xuất cải tiến AI Agent chờ duyệt</h1>
    <ul style="padding-left:18px;margin:12px 0;">{"".join(html_items)}</ul>
    <p style="font-size:13px;color:#475569;margin-top:16px;">
      Mở <strong>Kho Tri Thức &amp; AI → Học tập &amp; Cải tiến Agent</strong> trên VICO QMS để xem chi tiết diff và phê duyệt.
    </p>
  </div>
</body>
</html>"""
    msg.add_alternative(html_body, subtype="html", charset="utf-8")

    timeout = max(5, int(settings.smtp_timeout_seconds or 15))
    port = int(settings.smtp_port or (465 if settings.smtp_use_ssl else 587))
    username = settings.smtp_username.strip()
    password = settings.smtp_password

    try:
        context = ssl.create_default_context()
        if settings.smtp_use_ssl:
            with smtplib.SMTP_SSL(host, port, timeout=timeout, context=context) as server:
                if username:
                    server.login(username, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=timeout) as server:
                server.ehlo()
                if settings.smtp_use_tls:
                    server.starttls(context=context)
                    server.ehlo()
                if username:
                    server.login(username, password)
                server.send_message(msg)
        return True
    except Exception:
        logger.exception("Không thể gửi email tổng hợp cải tiến Agent qua SMTP (%s:%s)", host, port)
        return False
