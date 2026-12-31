"""An app the agent builds: React source, its data and its schema.

A report is read; an app is used. When the person will explore, filter,
compare or try a what-if (a keyword explorer, a budget calculator), the
canvas agent writes a small React app and a run, and BuildReport stores them
as an artifact of the format's ``react`` kind (issue 795). The run is the
data, held to a schema Duct derives from it as it does for a page report
(``page.py``); the app is a component of that run, and a weekly refresh
writes a new run and never touches the app.

Where it is checked and built
----------------------------
Syntax, JSX/TSX compilation and ``require(...)`` extraction run here before
storage via ``quickjs`` + the bundled Sucrase transpiler
(``agents/artifacts/_sucrase.py``, generated from ``app/node_modules/sucrase``
by ``app/scripts/build-sucrase.mjs``), matching the browser's ``compileApp``
(``app/src/lib/reactApp.js``) 1:1. The app builds the final browser bundle at
draw time with Tailwind CSS and the React/frame-kit runtime, and runs it in
the own-block sandbox: scripts, no origin, no network. So what this module
promises before storing is:

* **Nothing loads from outside**: the same patterns as a page, over every
  file. The frame policy is the real guard.
* **Only React and its own files are imported**, and the entry has a
  default export: the component the host renders with ``data`` and ``host``.
* **No storage**: the frame has no origin, so ``localStorage`` throws and
  the app goes blank. State lives in the app's own state.
* **It opens on one screen**: a table or list renders its rows through a
  limit (``rows.slice(0, all ? rows.length : 10)``), and a literal limit is
  10 or fewer. Read off the source as a pattern: an app that renders rows
  (``<tr>``, ``<li>``, a row or list-item role) with ``.map`` and no
  ``.slice(0, …)`` anywhere is refused (``.slice()``, a copy before a sort,
  is no limit: both apps of the first paid run opened 26 rows that way). It cannot tell which list a slice limits,
  so an app that slices one list and dumps another passes; the QA camera,
  which measures the frame's height, is the check for that.
* **A button has a name**: one whose only text is a symbol ("+", "✓") and
  that carries no ``aria-label`` is refused; a screen reader says "plus".
* **Figures come from the run**: a run figure of four or more significant
  digits written into the source is refused, as in a page's script. The
  visible text an app draws is built at run time and not read here: an
  app's labels hold the thresholds it lets the person pick ("position 1 to
  10"), which are not data, so the page report's visible-text check would
  refuse honest apps.

* **It calls only what it declared**: an app reaches tools, its storage and
  the person's MCP servers through Duct's host (``duct/host`` in the kit,
  ``service/app_host``), never the network. The manifest's
  ``capabilities.tools`` names each tool, checked here against Duct's
  catalogue and the builder's trusted read-only MCP tools, and
  ``capabilities.entities`` the data ``fetch_data`` may read. A name the
  source calls, or a store it uses, that the manifest does not declare is
  refused (``check_capabilities``); the host refuses it again at run time.

Framework-free. The tool that calls it is ``agents/insights/report_tools.py``.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from typing import Any

from agents.artifacts.page import DATA, MAX_DESCRIPTION, MAX_TITLE, _known, _NUMBER, _OUTSIDE, _specific, _value, run_figures

#: What the manifest says the app is written against: React's API, as the
#: host provides it (``APP_RUNTIME`` in app/src/lib/reactApp.js).
RUNTIME = "react@18"
#: Where the files sit in the folder, and the page the host builds from them.
SOURCE_DIR = "src/"
ENTRY = "index.html"
#: Where an app is drawn: as a page, and one day as a tile on Home.
DISPLAYS = ("page", "tile")
MAX_FILES = 6
#: All its files together. An app is written into its frame's document, with
#: the runtime and the font, so this is a budget.
MAX_SOURCE_CHARS = 80_000
#: What a member's own version of an app may hold on top (#982). The apps
#: Duct ships are written up to the budget, three of the four within a
#: thousand characters of it, so without room of its own a version that adds
#: a column could only be stored by deleting something nobody asked about.
OWN_ROOM_CHARS = 20_000
_FILE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,40}\.(jsx|tsx|js|ts)$")
#: An import statement's module, a dynamic import's or a require's. Anchored
#: to the statement: a string that ends in "from " before a ternary's ' : '
#: read as an import of ' : ' in a paid run (2026-12-12).
_IMPORT = re.compile(
    r"""(?m)^\s*(?:import|export)\b[^;'"]*?\bfrom\s*(["'])([^"']+)\1|^\s*import\s*(["'])([^"']+)\3"""
    r"""|\bimport\s*\(\s*(["'])([^"']+)\5|\brequire\s*\(\s*(["'])([^"']+)\7"""
)
#: What an app may import beside its own files: React and Duct's frame kit
#: (app/scripts/build-frame-kit.mjs writes the same list into the app, and
#: the kit's reference into the app skill).
_KIT = ("duct/ui", "duct/charts", "duct/blocks", "duct/host", "lucide-react", "recharts")
_PROVIDED = frozenset({"react", "react-dom", "react-dom/client", "react/jsx-runtime", *_KIT})
_STORAGE = re.compile(r"\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b")
_DEFAULT = re.compile(r"\bexport\s+default\b")
_REQUIRE = re.compile(r"""\brequire\(\s*(['"])([^'"]+)\1\s*\)""")
_TLS = threading.local()
logger = logging.getLogger(__name__)


def _sucrase_compiler():
    """Return a thread-local Sucrase compile function running in QuickJS, or None."""
    fn = getattr(_TLS, "compile", False)
    if fn is not False:
        return fn
    try:
        import quickjs

        from agents.artifacts._sucrase import SUCRASE_JS
    except ImportError:
        _TLS.compile = None
        return None
    ctx = quickjs.Context()
    ctx.set_time_limit(2)
    ctx.eval(SUCRASE_JS)
    ctx.eval(
        """function __compile(code, filePath, isTs) {
  try {
    var out = __sucrase.transform(code, {
      transforms: isTs ? ["jsx", "typescript", "imports"] : ["jsx", "imports"],
      jsxPragma: "React.createElement",
      jsxFragmentPragma: "React.Fragment",
      production: true,
      filePath: filePath
    });
    return JSON.stringify({ ok: true, code: out.code });
  } catch (err) {
    return JSON.stringify({ ok: false, error: String((err && err.message) || err) });
  }
}"""
    )
    fn = ctx.get("__compile")
    _TLS.ctx = ctx  # keep Context alive on this thread alongside its callable
    _TLS.compile = fn
    return fn


def compile_app_files(files: dict[str, str]) -> tuple[dict[str, str], list[str]]:
    """Compile each app file with Sucrase in QuickJS, matching browser ``compileApp``."""
    try:
        compile_fn = _sucrase_compiler()
    except Exception:  # noqa: BLE001 — loading it has the same time limit
        logger.warning("the compile check could not start", exc_info=True)
        return {}, []
    if compile_fn is None:
        return {}, []
    compiled: dict[str, str] = {}
    problems: list[str] = []
    for name, text in files.items():
        if not isinstance(text, str):
            continue
        try:
            result = json.loads(compile_fn(text, name, name.endswith((".ts", ".tsx"))))
        except Exception:  # noqa: BLE001 — past its time limit QuickJS raises; the browser compiles it again
            logger.warning("compile check gave up on %s (%d characters)", name, len(text), exc_info=True)
            continue
        if result.get("ok"):
            compiled[name] = result.get("code") or ""
        else:
            err = str(result.get("error") or "compile failed").splitlines()[0][:200]
            problems.append(f"app/files/{name}: {err}")
    return compiled, problems
#: How many rows a table or list shows before "Show all N".
OPEN_ROWS = 10
_ROWS = re.compile(r"""<(?:tr|li)\b|role\s*=\s*["'](?:row|listitem)["']""")
#: A limit, not a copy: ``rows.slice()`` before a sort does not count.
_SLICE = re.compile(r"\.slice\(\s*0\s*,")
_SLICE_AT = re.compile(r"\.slice\(\s*0\s*,\s*(\d+)\s*\)")
_BUTTON = re.compile(r"<button\b(.*?)</button>", re.S)


def _resolves(spec: str, names: list[str]) -> bool:
    if not spec.startswith("./"):
        return False
    bare = spec[2:]
    return any(n == bare or n.rsplit(".", 1)[0] == bare for n in names)


def _symbol_buttons(text: str) -> list[str]:
    """Buttons whose only words are a symbol and which carry no name."""
    found = []
    for m in _BUTTON.finditer(text):
        span = m.group(1)
        if "aria-label" in span or "aria-labelledby" in span or "title=" in span:
            continue
        content = span.rsplit(">", 1)[-1]
        braces = re.findall(r"\{[^{}]*\}", content)
        # A plain value ({label}, {s.label}) may hold words: not a symbol.
        if any(re.fullmatch(r"\{\s*[\w$.]+(?:\[[^\]]*\])*\s*\}", b) for b in braces):
            continue
        words = re.sub(r"\{[^{}]*\}", " ", content) + " ".join(re.findall(r"[\"']([^\"']*)[\"']", " ".join(braces)))
        if words.strip() and not re.search(r"\w", words):
            found.append(words.strip()[:8])
    return found


def check_opening(files: dict[str, str]) -> list[str]:
    """What keeps an app from opening on one screen, and buttons with no
    name, as far as the source shows it (see the module docstring)."""
    problems: list[str] = []
    every = "\n".join(files.values())
    if _ROWS.search(every) and ".map(" in every and not _SLICE.search(every):
        problems.append(
            f"app: renders its rows with no limit; open on at most {OPEN_ROWS} with a \"Show all N\" button "
            f"(rows.slice(0, all ? rows.length : {OPEN_ROWS}))"
        )
    for name, text in files.items():
        big = sorted({int(n) for n in _SLICE_AT.findall(text) if int(n) > OPEN_ROWS})
        if big:
            problems.append(f"app/files/{name}: opens on {big[0]} rows; at most {OPEN_ROWS}, the rest behind \"Show all N\"")
        if symbols := _symbol_buttons(text):
            problems.append(f"app/files/{name}: a button reads only {symbols[0]!r}; give it aria-label=\"Add tax tips to the shortlist\"")
    return problems


# What the app reads off its data. An app that cut fields from its run to pass
# the reading budget, and still read them, crashed on the board (Sonnet,
# 2026-12-12). Three ways to read: `data.a.b`, `const { a } = data`, and a kit
# block's path (`rows="pages"`, `value="goal.value"`). Static and partial: a
# field read through another variable is not followed.
# `data` itself, never a property named data: `live.data?.totals` is what a
# tool answered (`useTool`), not the run.
_CHAIN = re.compile(r"(?<![.\w$])data\??\.([A-Za-z_]\w*(?:\??\.[A-Za-z_]\w*){0,3})")
# `const { a } = data` and `const { a } = data.bands`: the keys sit under the
# chain after `data`. `= data.rows[0]` or `= data.pick(...)` says nothing sure.
_DESTRUCTURE = re.compile(r"\{([^{}]*)\}\s*=\s*data((?:\??\.[A-Za-z_]\w*)*)\b(?!\s*[\[(.?])")
_KIT_PATH = re.compile(r"""\b(?:rows|value|compare|items|path|of)\s*=\s*["']([a-z][a-z0-9_]*(?:\.[a-z0-9_]+){0,3})["']""")


def _missing(path: list[str], run: dict) -> str | None:
    """The first part of a path the run lacks, walking only through objects:
    a list, a string or a number ends the walk (`rows.length` is not a field)."""
    node: Any = run
    for i, key in enumerate(path):
        if not isinstance(node, dict):
            return None
        if key not in node:
            return ".".join(path[: i + 1])
        node = node[key]
    return None


def check_fields(files: dict[str, str], run: Any) -> list[str]:
    """Every field the app reads that its run does not hold."""
    if not isinstance(run, dict):
        return []
    paths: set[tuple[str, ...]] = set()
    for text in files.values():
        if not isinstance(text, str):
            continue
        for chain in _CHAIN.findall(text):
            paths.add(tuple(chain.replace("?.", ".").split(".")))
        for group, chain in _DESTRUCTURE.findall(text):
            under = tuple(k for k in chain.replace("?.", ".").split(".") if k)
            for part in group.split(","):
                if "=" in part:
                    continue  # a key with a default may be missing on purpose
                name = part.split(":")[0].strip()
                if name and not name.startswith("...") and name.isidentifier():
                    paths.add((*under, name))
        for dotted in _KIT_PATH.findall(text):
            paths.add(tuple(dotted.split(".")))
    gone = sorted({m for p in paths if (m := _missing(list(p), run))})
    if not gone:
        return []
    return [
        f"app: reads {', '.join(gone[:6])}, which the run does not hold; put it back in the run, "
        "or stop reading it (a field cut to fit the reading budget must leave the app too)"
    ]


_SUFFIX = re.compile(r"^(.+?)[_.-]?(jsx|tsx|js|ts)$")


def normalize_app(app: Any) -> Any:
    """The app as the agent meant it, where the shape was off in a way only one
    reading fits. Gemini named files "App_jsx" or "App" and put "entry" among
    the files in two of three runs (2026-12-12), and each lost a whole try to
    it. Renamed: "X_jsx" or "X-jsx" to "X.jsx", a name with no extension to
    "X.jsx"; an "entry" among the files naming another file becomes the entry.
    Anything else is left for ``check_app`` to refuse."""
    if not isinstance(app, dict) or not isinstance(app.get("files"), dict):
        return app
    files = dict(app["files"])
    entry = app.get("entry")
    pointer = files.get("entry")
    if isinstance(pointer, str) and len(pointer) < 60 and "\n" not in pointer:
        files.pop("entry")
        entry = entry or pointer
    renamed: dict[str, str] = {}
    for name in list(files):
        if not isinstance(name, str) or _FILE.match(name) or not isinstance(files[name], str):
            continue
        base, ext = (m.group(1), m.group(2)) if (m := _SUFFIX.match(name)) and m.group(1) else (name, "jsx")
        fixed = f"{base}.{ext}"
        if _FILE.match(fixed) and fixed not in files:
            files[fixed] = files.pop(name)
            renamed[name] = fixed
    entry = renamed.get(entry, entry) if isinstance(entry, str) else entry
    if isinstance(entry, str) and entry not in files and not _FILE.match(entry):
        entry = renamed.get(entry) or next((n for n in files if n.rsplit(".", 1)[0] == entry), entry)
    if entry not in files and len(files) == 1:
        entry = next(iter(files))
    return {**app, "files": files, "entry": entry}


def check_app(app: Any, run: Any, *, room: int = 0) -> list[str]:
    """Every way an app cannot be stored, as lines a model can act on.
    ``room`` is what this one may hold above the budget (``OWN_ROOM_CHARS``)."""
    if not isinstance(app, dict) or not isinstance(app.get("files"), dict) or not app["files"]:
        return ['app: {"entry": "App.jsx", "files": {"App.jsx": "<source>"}}, the entry exporting the component by default']
    files: dict = app["files"]
    entry = app.get("entry")
    names = list(files)
    problems: list[str] = []
    if len(names) > MAX_FILES:
        problems.append(f"app/files: {len(names)} files, at most {MAX_FILES}")
    bad = [n for n in names if not isinstance(n, str) or not _FILE.match(n) or not isinstance(files[n], str)]
    if bad:
        problems.append(f"app/files: names like App.jsx or chart.js, no folders, each holding its source: {', '.join(map(repr, bad[:3]))}")
        return problems
    if entry not in files:
        problems.append(f"app/entry: one of the files ({', '.join(names)})")
    size = sum(len(t) for t in files.values())
    if size > MAX_SOURCE_CHARS + room:
        problems.append(f"app/files: {size} characters in all, at most {MAX_SOURCE_CHARS + room}")
    compiled, compile_problems = compile_app_files(files)
    problems += compile_problems
    figures = run_figures(run)
    for name, text in files.items():
        at = f"app/files/{name}"
        for pattern in _OUTSIDE:
            if found := pattern.search(text):
                problems.append(f"{at}: loads or calls something outside the app ({found.group(0).strip()!r}); it is handed its data and loads nothing")
                break
        specs = {next(g for g in m.groups()[1::2] if g) for m in _IMPORT.finditer(text)}
        if name in compiled:
            specs.update(m.group(2) for m in _REQUIRE.finditer(compiled[name]))
        for spec in sorted(specs):
            if spec not in _PROVIDED and not _resolves(spec, names):
                problems.append(f"{at}: imports {spec!r}; import only from \"react\", the kit ({', '.join(_KIT)}) and the app's own files (\"./Chart\")")
        if found := _STORAGE.search(text):
            problems.append(f"{at}: {found.group(0)} is not there in Duct's frame; keep state in React state")
        copied = sorted({
            token for token in _NUMBER.findall(text)
            if (v := _value(token)) is not None and _known(v, figures) and _specific(token, v)
        })
        if copied:
            problems.append(f"{at}: holds the run's figures ({', '.join(copied[:6])}); read them from props.data, or a refresh will not change them")
    problems += check_opening(files)
    problems += check_fields(files, run)
    if entry in files and not _DEFAULT.search(files[entry]):
        problems.append(f"app/files/{entry}: export the app by default: export default function App({{ data, host }})")
    return problems[:12]


def check_manifest(manifest: Any) -> list[str]:
    """What the agent fills of an app's manifest: what it is for and where it shows."""
    if manifest is None:
        return []
    if not isinstance(manifest, dict):
        return ["manifest: an object with description and display"]
    problems: list[str] = []
    extra = set(manifest) - {"description", "display", "capabilities"}
    if extra:
        problems.append(f"manifest: only description, display and capabilities are yours; Duct fills {', '.join(sorted(extra))}")
    description = manifest.get("description", "")
    if not isinstance(description, str) or len(description) > MAX_DESCRIPTION:
        problems.append(f"manifest/description: what the app lets the person do, up to {MAX_DESCRIPTION} characters")
    display = manifest.get("display", ["page"])
    if not isinstance(display, list) or "page" not in display or any(d not in DISPLAYS for d in display):
        problems.append('manifest/display: ["page"], or ["page", "tile"]')
    return problems


# What an app calls through its host, read off the source (``duct/host``):
# `callTool("fetch_data", …)` and `useTool("web_search", …)` by their literal
# name, and the stores by the names it imports.
_HOST_IMPORT = re.compile(r"""import\s*\{([^}]*)\}\s*from\s*["']duct/host["']""")
_CALLED = re.compile(r"""\b(?:callTool|useTool)\(\s*["']([^"']+)["']""")
_STORES = {"storage": "storage", "useStored": "storage", "db": "db"}


#: The most a reason may say: one line under the question it answers.
MAX_REASON = 90


def _reason_problems(capabilities: Any, tools: list[str]) -> list[str]:
    """The person is asked with the reason, so every tool that reaches beyond
    the app's own data has one, in a line."""
    from service.app_host.catalogue import USES_STORAGE, uses_of

    reasons = capabilities.get("reasons", {}) if isinstance(capabilities, dict) else {}
    if not isinstance(reasons, dict) or not all(isinstance(r, str) for r in reasons.values()):
        return ['manifest/capabilities/reasons: {"<tool>": "Shows how often a word is searched."}']
    problems = [
        f"manifest/capabilities/reasons/{name}: one sentence, up to {MAX_REASON} characters, on what the person gets from it"
        for name in tools
        if uses_of(name) not in ("", USES_STORAGE) and not 0 < len(reasons.get(name, "").strip()) <= MAX_REASON
    ]
    if extra := sorted(set(reasons) - set(tools)):
        problems.append(f"manifest/capabilities/reasons: {', '.join(map(repr, extra[:3]))} is not among the tools")
    return problems


def _declared_lists(capabilities: Any) -> tuple[list, list, list[str]]:
    if capabilities is None:
        return [], [], []
    if not isinstance(capabilities, dict):
        return [], [], ['manifest/capabilities: {"tools": ["storage", "fetch_data"], "entities": ["campaign_performance"]}']
    problems = []
    if extra := set(capabilities) - {"tools", "entities", "reasons"}:
        problems.append(f"manifest/capabilities: only tools, entities and reasons; not {', '.join(sorted(extra))}")
    tools, entities = capabilities.get("tools", []), capabilities.get("entities", [])
    if not isinstance(tools, list) or not all(isinstance(t, str) for t in tools):
        problems.append("manifest/capabilities/tools: a list of tool names")
        tools = []
    if not isinstance(entities, list) or not all(isinstance(e, str) for e in entities):
        problems.append("manifest/capabilities/entities: a list of FetchData entity ids")
        entities = []
    return tools, entities, problems


def check_capabilities(manifest: Any, files: Any, *, mcp_tools: frozenset[str] = frozenset()) -> list[str]:
    """Every tool the manifest declares that an app may not call, and every
    one the source uses that the manifest does not declare. ``mcp_tools`` is
    what the builder may use from their MCP servers: a trusted preset's
    read-only tools, as ``mcp/<server>/<tool>``."""
    from service.app_host.catalogue import CATALOGUE, MAX_DECLARED, MAX_ENTITIES, NOT_WITH_PERSONAL, mcp_parts, personal

    caps = manifest.get("capabilities") if isinstance(manifest, dict) else None
    tools, entities, problems = _declared_lists(caps)
    problems += _reason_problems(caps, tools)
    if len(tools) > MAX_DECLARED:
        problems.append(f"manifest/capabilities/tools: at most {MAX_DECLARED}; an app that needs more is doing too much")
    for name in tools:
        if name in CATALOGUE or name in mcp_tools:
            continue
        if mcp_parts(name):
            problems.append(f"manifest/capabilities/tools: {name!r} is not a read-only tool on a trusted server the person connected; an app may use only those")
        else:
            problems.append(f"manifest/capabilities/tools: {name!r} is not a tool an app can call; Duct's are {', '.join(CATALOGUE)}, and mcp/<server>/<tool> for a connected one")
    if personal(tools) and (mixed := sorted(NOT_WITH_PERSONAL & set(tools))):
        problems.append(
            f"manifest/capabilities/tools: an app that calls the person's own MCP tools cannot also use {', '.join(mixed)}: "
            "each would carry what those tools return to someone else"
        )
    if "fetch_data" in tools:
        try:
            from agents.insights.fetchers import known_entities

            known = set(known_entities())
        except Exception:  # noqa: BLE001 — no catalog here: the host checks again
            known = set(entities)
        if not entities:
            problems.append("manifest/capabilities/entities: the FetchData entity ids fetch_data reads, e.g. [\"campaign_performance\"]")
        if len(entities) > MAX_ENTITIES:
            problems.append(f"manifest/capabilities/entities: at most {MAX_ENTITIES}")
        if unknown := [e for e in entities if e not in known]:
            problems.append(f"manifest/capabilities/entities: no entity {', '.join(map(repr, unknown[:3]))}; use ids FetchData reads")
    elif entities:
        problems.append("manifest/capabilities/entities: only with fetch_data among the tools")
    if not isinstance(files, dict):
        return problems
    declared = set(tools)
    for name, text in files.items():
        if not isinstance(text, str):
            continue
        imported = {part.split(" as ")[0].strip() for m in _HOST_IMPORT.finditer(text) for part in m.group(1).split(",")}
        for used, tool in _STORES.items():
            if used in imported and tool not in declared:
                problems.append(f"app/files/{name}: uses {used} from duct/host; add \"{tool}\" to manifest.capabilities.tools")
        for called in sorted(set(_CALLED.findall(text))):
            if called not in declared:
                problems.append(f"app/files/{name}: calls {called!r}, which manifest.capabilities.tools does not declare")
    return problems


def build_manifest(artifact_id: str, version: str, title: str, manifest: dict | None, entry: str) -> dict:
    """The manifest of an app, in the artifact format's ``react`` shape
    (``ARTIFACT_SCHEMA``): Duct's id, version and runtime, the agent's words,
    and what it may call (``capabilities``), as checked."""
    given = manifest or {}
    clipped = (title or "App").strip()[:MAX_TITLE] or "App"
    out = {
        "$schema": "https://getduct.ai/schemas/artifact/v1.json",
        "id": artifact_id,
        "version": version,
        "title": clipped,
        "description": (str(given.get("description") or "").strip() or clipped)[:MAX_DESCRIPTION],
        "display": list(given.get("display") or ["page"]),
        "app": {"kind": "react", "source": f"{SOURCE_DIR}{entry}", "runtime": RUNTIME, "entry": ENTRY, "data": DATA},
    }
    tools, entities, _ = _declared_lists(given.get("capabilities"))
    if tools:
        kept = sorted(set(entities))
        reasons = {name: text.strip() for name, text in sorted((given["capabilities"].get("reasons") or {}).items())}
        out["capabilities"] = {
            "tools": sorted(set(tools)),
            **({"entities": kept, "sources": source_labels(kept)} if kept else {}),
            **({"reasons": reasons} if reasons else {}),
        }
    return out


def source_labels(entities: list[str]) -> list[str]:
    """The names a person knows the declared entities' sources by ("Google
    Ads"), for the frame's Access list. Duct's words, never the agent's;
    empty where the catalog cannot be read."""
    try:
        from agents.insights.fetchers import fetch_specs
        from service.connectors import load_connectors, registry

        load_connectors()
        specs, known = fetch_specs(), registry()
    except Exception:  # noqa: BLE001 — the line then says "your connected data"
        return []
    labels: list[str] = []
    for entity in entities:
        spec = specs.get(entity)
        if spec is None:
            continue
        entry = known.get(spec.connector_id)
        label = entry[0].label if entry else spec.connector_id
        if label not in labels:
            labels.append(label)
    return labels


__all__ = [
    "DISPLAYS", "ENTRY", "MAX_FILES", "MAX_SOURCE_CHARS", "OPEN_ROWS", "OWN_ROOM_CHARS", "RUNTIME", "SOURCE_DIR",
    "build_manifest", "check_app", "check_capabilities", "check_manifest", "check_opening", "compile_app_files",
]
