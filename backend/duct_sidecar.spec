# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the Duct desktop sidecar.

Packages the FastAPI backend (`local_server.py`) as a binary the Tauri shell
spawns — see the engine consolidation review (duct-cloud, private) §7.6, §8.2.

Build:
    cd backend && poetry run pyinstaller duct_sidecar.spec --noconfirm

**onedir, never onefile.** A onefile build unpacks itself to a temp directory at
startup, which does not survive macOS code-signing + notarization and is a known
failure mode under the App Store sandbox. onedir signs and notarizes cleanly.

The output is `dist/duct-sidecar/`, whose entry binary goes into Tauri's
`externalBin`. On macOS the whole directory must be signed with the same
Developer ID as the app bundle.
"""

from PyInstaller.utils.hooks import collect_all, collect_submodules

# Packages whose imports PyInstaller cannot see statically. Each is here for a
# reason — remove one only after a clean packaged run proves it is unnecessary.
_HIDDEN_PACKAGES = [
    # Dynamic provider/adapter loading: init_chat_model resolves provider
    # packages by string name at runtime.
    "langchain",
    "langchain_core",
    "langchain_openai",
    "langchain_google_genai",
    "langchain_anthropic",
    # ...and its own client SDK, which langchain_openrouter imports but
    # PyInstaller cannot see through the same string-name resolution.
    "langchain_openrouter",
    "openrouter",
    # The same for Ollama: init_chat_model finds langchain_ollama by name, and
    # it imports the ollama client package.
    "langchain_ollama",
    "ollama",
    "langgraph",
    "deepagents",
    # Google API clients build service objects from discovery documents.
    "google.ads",
    "google.analytics",
    "googleapiclient",
    "google.genai",
    # HTML extraction pulls encodings/parsers lazily.
    "trafilatura",
    "selectolax",
    "extruct",
    # DB drivers are imported by URL scheme, not by import statement.
    "psycopg",
    "sqlmodel",
    "alembic",
    # ASGI server internals.
    "uvicorn",
    # Checks an agent's run against its artifact's schema (agents/artifacts).
    # The draft's metaschemas are JSON files in jsonschema_specifications.
    "jsonschema",
    "jsonschema_specifications",
]

hiddenimports: list[str] = []
datas: list = []
binaries: list = []

for package in _HIDDEN_PACKAGES:
    try:
        pkg_datas, pkg_binaries, pkg_hidden = collect_all(package)
        datas += pkg_datas
        binaries += pkg_binaries
        hiddenimports += pkg_hidden
    except Exception:
        # An optional dependency that is not installed must not break the build;
        # the packaged app fails loudly at runtime instead, which is easier to
        # diagnose than a spec that silently skipped a required package.
        pass

# uvicorn resolves its protocol/loop implementations by string at startup.
hiddenimports += collect_submodules("uvicorn")

# Duct's own packages: routes and connectors self-register on import, so the
# static graph misses modules that are only reached through a registry.
for package in ("agents", "routes", "service", "models", "db", "utils"):
    hiddenimports += collect_submodules(package)

# The ASGI app itself. local_server imports it directly (not via uvicorn's
# "server:app" string, which cannot be resolved inside a frozen archive).
hiddenimports += ["server", "config"]

# Alembic migrations are data, not code — needed if a desktop build ever runs
# them instead of create_all.
datas += [("alembic", "alembic"), ("alembic.ini", ".")]

# The connector notes are read from beside their module
# (agents/knowledge/__init__.py), and collect_submodules above carries modules
# only. Without this the loader finds no file, answers "", and every agent runs
# without the notes its prompt tells it to read first. The destination is the
# package's own path because that is where `__file__` points in the bundle.
# tests/test_sidecar_spec.py fails for any other file added beside the code.
datas += [("agents/knowledge/*.md", "agents/knowledge")]
# The skills Duct ships (agents/skills), read the same way.
datas += [("agents/skills/library", "agents/skills/library")]


a = Analysis(
    ["local_server.py"],
    pathex=["."],
    binaries=binaries,
    datas=datas,
    hiddenimports=sorted(set(hiddenimports)),
    hookspath=[],
    runtime_hooks=[],
    # Desktop never runs the test suite or notebooks; excluding them keeps the
    # bundle smaller and avoids dragging in dev-only dependencies.
    excludes=[
        # Dev/test only.
        "pytest", "IPython", "notebook", "matplotlib", "tkinter",
        # The HubSpot ingest connector (service/hubspot/ingest.py) is the only
        # dlt user, and dlt drags in the scientific stack: pyarrow, pandas,
        # numpy and scipy total ~240 MB. Desktop does not run warehouse
        # ingestion, so the connector is unavailable there and fails loudly on
        # import if a future desktop feature needs it.
        "dlt", "pyarrow", "pandas", "numpy", "scipy",
        # boto3 is NOT excluded (it was until 2026-12-18): the sidecar reads
        # backend/.env.local in dev, so when that names an R2 bucket the
        # sidecar has to reach it too, or the two local servers see different
        # files. botocore costs ~30 MB of a ~470 MB bundle.
    ],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="duct-sidecar",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,  # UPX-compressed binaries fail macOS notarization.
    console=True,  # stdout carries the JSON handshake the Tauri shell reads.
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="duct-sidecar",
)


# ---------------------------------------------------------------------------
# Bundle size — Linux 2026-08-16, macOS arm64 2026-08-20
# ---------------------------------------------------------------------------
# Linux: 757 MB before the excludes above, 441 MB after.
# macOS arm64 (single-arch, Python 3.12.11): 391 MB, entry binary 64 MB.
#
# Top contributors on macOS, which track the Linux ones closely:
#
#   googleapiclient  95 MB  — discovery documents for EVERY Google API; only
#                             analyticsdata / searchconsole / ads are used.
#                             Trimmable with a custom hook if size matters.
#   google           83 MB  — protobuf + google-ads generated stubs.
#   babel            32 MB  — locale data pulled in transitively.
#   grpc             18 MB
#   selectolax       13 MB
#
# These numbers are for a single architecture. A universal2 build roughly
# doubles the native libraries (not the pure-Python parts); budget ~600 MB if
# Intel Macs need to be supported. If the signed bundle needs to be smaller,
# trimming googleapiclient's discovery cache is the single biggest win.
#
# Cold boot to a serving /health: ~9s from source, ~20s frozen, both on an
# arm64 Mac. The shell therefore reads the handshake on a background thread
# rather than blocking window creation — see desktop/src-tauri/src/sidecar.rs.
