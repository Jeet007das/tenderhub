"""Email: Jinja2 templates (HTML + text), Gmail SMTP with STARTTLS or console mode, and a mail log.

Logs never contain addresses, bodies or tokens: only the template, the status and the recipient's domain.
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Awaitable, Callable
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from typing import Any

import aiosmtplib
from jinja2 import Environment, FileSystemLoader, StrictUndefined, select_autoescape
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from .config import Settings
from .models import MailLog

log = logging.getLogger("tenderhub.mailer")
TEMPLATES = Path(__file__).parent / "templates"
RESERVED_TLDS = ("example", "test", "invalid", "local", "localhost")
RESERVED_DOMAINS = ("example.com", "example.net", "example.org")
Sender = Callable[..., Awaitable[Any]]


def is_reserved(address: str) -> bool:
    """RFC 2606/6761 names that must never receive real mail (demo accounts use demo.example)."""
    domain = address.rsplit("@", 1)[-1].strip().lower().rstrip(".")
    if domain in RESERVED_DOMAINS or any(domain.endswith("." + d) for d in RESERVED_DOMAINS):
        return True
    return domain.rsplit(".", 1)[-1] in RESERVED_TLDS


def recipient_tag(address: str) -> str:
    """Safe for logs: a short hash plus the domain."""
    digest = hashlib.sha256(address.strip().lower().encode()).hexdigest()[:10]
    return f"{digest}@{address.rsplit('@', 1)[-1].lower()}"


class Mailer:
    def __init__(
        self, settings: Settings, sessionmaker: async_sessionmaker[AsyncSession], *, sender: Sender | None = None
    ) -> None:
        self.settings = settings
        self.sessionmaker = sessionmaker
        self._send = sender or aiosmtplib.send
        self.env = Environment(
            loader=FileSystemLoader(TEMPLATES),
            autoescape=select_autoescape(["html"]),
            undefined=StrictUndefined,
            trim_blocks=True,
            lstrip_blocks=True,
        )

    def render(self, template: str, subject: str, context: dict[str, Any]) -> tuple[str, str]:
        ctx = {
            "app_name": self.settings.app_name,
            "app_base_url": self.settings.app_base_url.rstrip("/"),
            "subject": subject,
            "heading": subject,
            **context,
        }
        html = self.env.get_template(f"{template}.html").render(**ctx)
        text = self.env.get_template(f"{template}.txt").render(**ctx)
        return html, text

    def _message(self, to: str, subject: str, html: str, text: str) -> EmailMessage:
        message = EmailMessage()
        message["Subject"] = subject
        message["From"] = formataddr((self.settings.email_from_name, self.settings.email_from))
        message["To"] = to
        message.set_content(text)
        message.add_alternative(html, subtype="html")
        return message

    async def send(self, *, to: str, template: str, subject: str, context: dict[str, Any]) -> str:
        """Render and deliver one email; returns sent | skipped | failed | console."""
        subject = " ".join(subject.split())[:250]  # no header injection through newlines
        html, text = self.render(template, subject, context)
        status, error, body = "sent", None, None
        if is_reserved(to):
            status, error = "skipped", "reserved domain"
        elif self.settings.email_mode == "console":
            status, body = "console", html
        elif not (self.settings.smtp_username and self.settings.email_from):
            status, error = "failed", "SMTP is not configured"
        else:
            try:
                await self._send(
                    self._message(to, subject, html, text),
                    hostname=self.settings.smtp_host,
                    port=self.settings.smtp_port,
                    start_tls=True,
                    username=self.settings.smtp_username,
                    password=self.settings.smtp_password.get_secret_value(),
                    timeout=self.settings.smtp_timeout_seconds,
                )
            except Exception as exc:
                status, error = "failed", type(exc).__name__
        async with self.sessionmaker() as session:
            session.add(MailLog(to=to, subject=subject, template=template, status=status, error=error, body_html=body))
            await session.commit()
        log.info("email %s %s for %s", template, status, recipient_tag(to))
        return status
