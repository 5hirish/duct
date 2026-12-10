// The API the window talks to during a run. Two of them, one at a time, both
// on :8002 because that address is built into the web app:
//
//   fixtureApi()  recorded runs, no model, no database: free and the same
//                 every time
//   liveApi()     this checkout's backend with the provider keys in
//                 backend/.env.local, on a database made for the run

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PORT = 8002;
const URL_ = `http://localhost:${PORT}`;

async function start(command, args, options, ready) {
  const taken = await fetch(URL_).then(() => true, () => false);
  assert(!taken, `Something is running on :${PORT}. Stop it first: this run brings its own API.`);
  const child = spawn(command, args, options);
  const stop = () => child.exitCode === null && child.kill("SIGTERM");
  process.once("exit", stop);
  const deadline = Date.now() + 90_000;
  while (!(await fetch(`${URL_}${ready}`).then((res) => res.ok, () => false))) {
    assert(child.exitCode === null && Date.now() < deadline, "the API did not start");
    await new Promise((done) => setTimeout(done, 200));
  }
  return stop;
}

export async function fixtureApi() {
  const stop = await start(process.execPath, [join(root, "app/scripts/mock-agent-backend.mjs"), String(PORT)], {
    env: { ...process.env, FRAME_MS: "25" },
    stdio: "ignore",
  }, "/__mock/messages");
  return { stop, messages: () => fetch(`${URL_}/__mock/messages`).then((res) => res.json()) };
}

/** `world` is a made-up business from backend/tests/eval/qa/worlds.py; without
 *  one the project has nothing connected. */
export async function liveApi({ world = "" } = {}) {
  const cwd = join(root, "backend");
  const python = join(cwd, ".venv/bin/python");
  const dir = mkdtempSync(join(tmpdir(), "duct-e2e-"));
  const file = join(dir, "duct.db");
  // backend/.env.local holds the developer's own scheduler keys too, and a test must never post with them.
  const sealed = JSON.parse(readFileSync(join(cwd, "tests/eval/sealed_env.json"), "utf8"));
  const env = { ...process.env, ...sealed, DUCT_DATA_DIR: dir, DATABASE_URL: `sqlite:///${file}`, UPLOADS_DIR: join(dir, "uploads") };
  // Only a local install builds its own tables, and the server should run as
  // `make serve-backend` runs it, so the tables come first and on their own.
  execFileSync(python, ["-c", "from db.migrate import ensure_schema; ensure_schema()"], {
    cwd, env: { ...env, DUCT_LOCAL: "1" }, stdio: "ignore",
  });
  const log = openSync(join(dir, "api.log"), "a");
  const server = world
    ? ["scripts/qa_agent.py", "serve", "--world", world, "--port", String(PORT)]
    : ["-m", "uvicorn", "server:app", "--host", "127.0.0.1", "--port", String(PORT)];
  const stop = await start(python, server, {
    cwd, env, stdio: ["ignore", log, log],
  }, "/health");
  const db = new DatabaseSync(file, { readOnly: true });
  const all = (sql, ...args) => db.prepare(sql).all(...args);

  const run = (script, ...args) => execFileSync(python, [join(root, "desktop/e2e", script), ...args], {
    cwd, env: { ...env, PYTHONPATH: cwd }, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8",
  }).trim();

  return {
    dir,
    /** The model companies there is a key for. */
    companies: () => run("companies.py").split("\n"),
    qa: (...args) => qaAgent(args, env),
    url: URL_,
    /** What a chat is parked on: the cards the agent is waiting behind. */
    paused: (chat) => fetch(`${URL_}/qa/pauses/${chat}`).then((res) => res.json()),
    /** A saved draft for a Content chat to open on. Returns its id. */
    post: (project, ...words) => run("seed_post.py", project, ...words),
    // A dev build mounts a page twice, so a chat is opened twice and the first
    // is cancelled at once.
    chat: (agent) => all("select id from agent_conversations where agent_type = ? and run_status <> 'cancelled' order by created_at desc limit 1", agent)[0]?.id,
    /** Is the agent itself still at work, whatever the window shows? */
    working: (chat) => all("select run_status s from agent_conversations where id = ?", chat)[0].s === "running",
    /** Where a chat is now, to ask later what happened after it. */
    mark: (chat) => ({
      seq: all("select coalesce(max(seq), 0) n from agent_events where conversation_id = ?", chat)[0].n,
      use: all("select coalesce(max(rowid), 0) n from model_usage")[0].n,
    }),
    since: (chat, { seq, use }) => ({
      events: all("select kind, data from agent_events where conversation_id = ? and seq > ? order by seq", chat, seq)
        .map(({ kind, data }) => ({ kind, ...JSON.parse(data) })),
      // What the provider says answered. Helpers have their own scope.
      billed: all(
        `select provider, model, on_plan, cost_micros from model_usage
          where replace(conversation_id, '-', '') = ? and rowid > ? and scope = 'thread' order by rowid`, chat, use),
    }),
    spent: () => all("select coalesce(sum(cost_micros), 0) n from model_usage where on_plan = 0")[0].n / 1e6,
    stop(keep) {
      db.close();
      stop();
      if (!keep) rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** One command of the QA agent (backend/scripts/qa_agent.py), as JSON. */
export function qaAgent(args, env = process.env) {
  const cwd = join(root, "backend");
  const { status, stdout, stderr } = spawnSync(join(cwd, ".venv/bin/python"), ["-W", "ignore", "scripts/qa_agent.py", ...args], {
    cwd, env, encoding: "utf8", maxBuffer: 32 << 20,
  });
  const said = stdout.trim().split("\n").at(-1);
  assert(said?.startsWith("{"), `the QA agent stopped (${status}): ${stderr.slice(-800)}`);
  return JSON.parse(said);
}
