"""The startup warning about ephemeral storage reaches the deploy log.

The first version (#864) logged it on ``logging.getLogger("server")``, which
has no handler: server.py wires only agents, routes, service and duct.access,
and production printed nothing while losing every file.
"""

from __future__ import annotations

import logging

from service import storage


def _reaches_a_handler(logger: logging.Logger) -> bool:
    node: logging.Logger | None = logger
    while node:
        if node.handlers:
            return True
        if not node.propagate:
            return False
        node = node.parent
    return False


def test_the_storage_logger_is_one_the_server_prints():
    import server  # noqa: F401  wires the namespaces at import

    assert storage.logger.name == "service.storage"
    assert _reaches_a_handler(storage.logger)
