"""Object storage for generated / user images — pluggable backend.

Two backends, chosen by config (``storage_backend``, or auto when R2 creds exist):

  - ``r2``    → Cloudflare R2 over the S3 API (boto3). Deployed default: images
                are served straight from R2's CDN (zero egress), so they never
                route through this app. Returns an ABSOLUTE public URL.
  - ``local`` → local disk under ``uploads_dir``, served by FastAPI StaticFiles
                at ``/uploads/...``. The dev default and what legacy URLs use.
                Returns a RELATIVE ``/uploads/...`` URL.

The stored ``key`` keeps the existing layout
(``projects/{project_id}/generated/{uuid}.{ext}``) so the rest of the app is
unchanged. ``get_bytes`` resolves any stored URL back to bytes (local disk,
absolute CDN URL, or a repo-bundled ``/static/references/...`` asset) — used when
a prior image is fed back to Gemini as a character/style reference.
"""

from __future__ import annotations

import importlib.util
import logging
import os
from functools import lru_cache
from pathlib import Path

from config import get_configs

logger = logging.getLogger(__name__)

# Immutable: every key is unique (uuid/content), so images can cache forever.
_CACHE_CONTROL = "public, max-age=31536000, immutable"


# Every caller today builds its own key from a project id, a uuid and an
# allowlisted extension, so none of them can traverse. That is a property of the
# callers, not of this module, and it is one refactor away from not being true:
# the sink is what has to hold the line.
def _local_path(key: str) -> Path:
    """Resolve *key* under ``uploads_dir``, refusing anything that escapes it.

    Two checks doing the same job from different ends. The first reads the key
    as text and refuses the shapes that have no business in one; the second
    resolves it and insists the answer is still inside the base, which is what
    actually holds when a symlink is involved and the text looked innocent.
    """
    if os.path.isabs(key) or ".." in Path(key).parts:
        raise ValueError(f"storage key escapes the uploads directory: {key!r}")

    base = os.path.realpath(get_configs().uploads_dir or "/app/uploads")
    candidate = os.path.realpath(os.path.join(base, key))
    # `+ os.sep` matters: a bare startswith also accepts /app/uploads-evil.
    if candidate != base and not candidate.startswith(base + os.sep):
        raise ValueError(f"storage key escapes the uploads directory: {key!r}")
    return Path(candidate)


def storage_backend() -> str:
    """'r2' when explicitly selected or fully configured, else 'local'.

    R2 also needs boto3 in this build. A desktop sidecar frozen without it
    reads the same ``backend/.env.local`` as the dev API, so R2 settings there
    turned every artifact read into a 404 and every write into an error
    (2026-12-18). Without boto3 it keeps files on local disk and says so once.
    """
    cfg = get_configs()
    wanted = (cfg.storage_backend or "").lower() == "r2" or (
        cfg.storage_backend in ("", "auto") and _r2_configured(cfg)
    )
    if not wanted:
        return "local"
    if not _r2_client_available():
        _warn_r2_unavailable()
        return "local"
    return "r2"


@lru_cache(maxsize=1)
def _r2_client_available() -> bool:
    return importlib.util.find_spec("boto3") is not None


@lru_cache(maxsize=1)
def _warn_r2_unavailable() -> None:
    logger.warning("storage: R2 is configured but this build has no boto3; using local disk")


# What a server keeping files on its own disk loses, said once so the startup
# log and the health check say the same thing.
EPHEMERAL_STORAGE = "ephemeral_storage"
EPHEMERAL_STORAGE_MESSAGE = (
    "Files are kept on this server's own disk and are lost on every deploy. "
    "Set the R2_* variables (backend/service/storage.py)."
)


def storage_problem() -> str | None:
    """``EPHEMERAL_STORAGE`` when files would vanish on the next deploy, else None.

    Local disk is durable on a developer's machine (``app_env`` local) and in
    the desktop sidecar (the user's own disk). Anywhere else it is a container's
    scratch disk: production and staging ran that way until 2026-12-18, without
    R2 settings or a volume, and every redeploy wiped every brief and image while
    the health check said "ok".
    """
    cfg = get_configs()
    if storage_backend() == "local" and not cfg.duct_local and cfg.app_env != "local":
        return EPHEMERAL_STORAGE
    return None


def _r2_configured(cfg) -> bool:
    return bool(
        cfg.r2_account_id and cfg.r2_access_key_id
        and cfg.r2_secret_access_key and cfg.r2_bucket and cfg.r2_public_base_url
    )


# ---------------------------------------------------------------------------
# Write
# ---------------------------------------------------------------------------

def put_image(key: str, data: bytes, content_type: str) -> str:
    """Persist image bytes under ``key``; return the public URL to store on the
    asset row. Raises on failure (callers surface a friendly error)."""
    if storage_backend() == "r2":
        return _r2_put(key, data, content_type)
    return _local_put(key, data)


def _local_put(key: str, data: bytes) -> str:
    path = _local_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    logger.info("storage(local): wrote %d bytes to %s", len(data), path)
    return f"/uploads/{key}"


def _r2_put(key: str, data: bytes, content_type: str) -> str:
    cfg = get_configs()
    _r2_client().put_object(
        Bucket=cfg.r2_bucket,
        Key=key,
        Body=data,
        ContentType=content_type or "application/octet-stream",
        CacheControl=_CACHE_CONTROL,
    )
    public_url = f"{cfg.r2_public_base_url.rstrip('/')}/{key}"
    logger.info("storage(r2): put %d bytes → %s", len(data), public_url)
    return public_url


# ---------------------------------------------------------------------------
# Private objects (artifacts: report HTML, documents, exports)
#
# Unlike put_image these NEVER return a public URL — they return the KEY, and
# bytes come back only through get_private_bytes, which authed endpoints call
# after a membership check. R2 writes go to r2_artifacts_bucket when set
# (recommended in prod: a bucket with no public custom domain), else the main
# bucket; local writes live under uploads_dir but are NOT reachable via the
# /uploads static mount URL scheme because callers only ever store the key.
# ---------------------------------------------------------------------------

def put_private(key: str, data: bytes, content_type: str) -> str:
    """Persist private bytes under ``key``; returns the key. Raises on failure."""
    if storage_backend() == "r2":
        cfg = get_configs()
        _r2_client().put_object(
            Bucket=cfg.r2_artifacts_bucket or cfg.r2_bucket,
            Key=key,
            Body=data,
            ContentType=content_type or "application/octet-stream",
            CacheControl="private, no-store",
        )
        logger.info("storage(r2): put %d private bytes at key %s", len(data), key)
        return key
    path = _local_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    logger.info("storage(local): wrote %d private bytes to %s", len(data), path)
    return key


def get_private_bytes(key: str) -> bytes | None:
    """Read private bytes stored by put_private, or None if unavailable."""
    if not key:
        return None
    if storage_backend() == "r2":
        cfg = get_configs()
        try:
            obj = _r2_client().get_object(Bucket=cfg.r2_artifacts_bucket or cfg.r2_bucket, Key=key)
            return obj["Body"].read()
        except Exception:
            logger.warning("storage(r2): failed to read private key %s", key, exc_info=True)
            return None
    path = _local_path(key)
    return path.read_bytes() if path.exists() else None


def delete_private(key: str) -> None:
    """Best-effort delete of a private object; never raises."""
    if not key:
        return
    try:
        if storage_backend() == "r2":
            cfg = get_configs()
            _r2_client().delete_object(Bucket=cfg.r2_artifacts_bucket or cfg.r2_bucket, Key=key)
        else:
            path = _local_path(key)
            path.unlink(missing_ok=True)
    except Exception:
        logger.warning("storage: failed to delete private key %s", key, exc_info=True)


# ---------------------------------------------------------------------------
# Read (resolve a stored URL back to bytes — for reference images)
# ---------------------------------------------------------------------------

def get_bytes(url: str) -> bytes | None:
    """Resolve a stored asset URL to its raw bytes, or None if unavailable.

    Handles every URL family we emit: absolute CDN/R2 URLs (HTTP GET), local
    ``/uploads/...`` (disk), and repo-bundled ``/static/references/...``.
    """
    if not url:
        return None
    if url.startswith(("http://", "https://")):
        return _http_get(url)
    if url.startswith("/uploads/"):
        path = _local_path(url[len("/uploads/"):])
        return path.read_bytes() if path.exists() else None
    # Repo-bundled global reference library — no bucket round-trip.
    from service.content_references import disk_path_for_public_url
    resolved = disk_path_for_public_url(url)
    if resolved is not None and resolved.exists():
        return resolved.read_bytes()
    return None


def _http_get(url: str) -> bytes | None:
    import httpx
    try:
        resp = httpx.get(url, timeout=20.0, follow_redirects=True)
        resp.raise_for_status()
        return resp.content
    except Exception:
        logger.warning("storage: failed to fetch reference bytes from URL", exc_info=True)
        return None


# ---------------------------------------------------------------------------
# R2 client (lazy — boto3 only imported/required when the R2 backend is used)
# ---------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _r2_client():
    import boto3
    from botocore.config import Config

    cfg = get_configs()
    return boto3.client(
        "s3",
        endpoint_url=f"https://{cfg.r2_account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=cfg.r2_access_key_id,
        aws_secret_access_key=cfg.r2_secret_access_key,
        region_name="auto",
        config=Config(signature_version="s3v4", retries={"max_attempts": 3, "mode": "standard"}),
    )
