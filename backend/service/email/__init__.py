"""Transactional email.

One narrow seam — ``send_email`` — over swappable providers in
``service.email.providers``; see ``sender.py`` for how one is chosen. Callers
never branch on which is active, and no module outside ``providers/`` names a
vendor.

Templates live in ``service.email.templates`` and return a ready-to-send
``EmailMessage``; they never touch the database, config, or the network.

Unset ``EMAIL_PROVIDER`` takes the first provider with credentials (Cloudflare,
then SMTP) and falls back to ``console``, which logs, so dev, CI and self-host
need no vendor account. SMTP is the open-standard provider (any mail server or
relay) and the way to read local mail as it would arrive: the editor's
"Mailpit" task catches it on ``:1025`` with an inbox at ``http://localhost:8025``.
Resend's own provider was removed in favour of it (#460); Resend takes SMTP too.
"""

from __future__ import annotations

from service.email.message import Attachment, EmailMessage, EmailResult
from service.email.sender import PROVIDERS, active_backend, send_email

__all__ = [
    "PROVIDERS",
    "Attachment",
    "EmailMessage",
    "EmailResult",
    "active_backend",
    "send_email",
]
