#!/usr/bin/env node
// Locks and bundles the artifacts Duct ships (src/artifacts/<name>/).
//
// An artifact is a folder of real files: a manifest, a layout, a data schema,
// its own blocks as HTML pages, an icon, a sample run and its tests. The app
// cannot import an .html page as text, and a folder nobody hashed can change
// without anyone noticing, so this writes three things from the folders:
//
//   <folder>/artifact.lock.json   a sha256 of every file in it, sorted. What
//                                 "this is exactly what ran" is checked
//                                 against, and what a signature would sign.
//   src/artifacts/index.gen.js    what the app needs at run time: each
//                                 artifact's manifest and data schema, with
//                                 its layout and its own blocks' pages, or
//                                 the one page it is, as one module.
//   backend/agents/artifacts/_bundle.py
//                                 what the agent that fills an artifact needs:
//                                 its manifest, data schema and sample run,
//                                 and the skills it carries. A Python module
//                                 and not a copy of the folder, because the
//                                 backend's image, its deploy trigger and the
//                                 desktop sidecar's freeze all carry Python
//                                 modules and nothing else from a package.
//
// All are checked in. `--check` rebuilds them in memory and fails when the
// files on disk differ, the way `lingui check sync` holds the catalogues:
// edit a file in an artifact, run `npm run artifacts:build`, commit both.
//
// It also holds each folder to the format (lib/artifactFormat.js): the
// manifest is valid, the folder is whole and reaches nothing outside itself,
// and its own tests pass against its fixture runs.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SCHEMA_KEYWORDS, checkBundle, runChecks, skillsOf, validate, validateManifest } from "../src/lib/artifactFormat.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "artifacts");
const LOCK = "artifact.lock.json";
const INDEX = join(ROOT, "index.gen.js");
const BACKEND = join(ROOT, "..", "..", "..", "backend", "agents", "artifacts", "_bundle.py");
const check = process.argv.includes("--check");

function filesIn(dir, base = dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return filesIn(path, base);
      return [[relative(base, path).split("\\").join("/"), readFileSync(path, "utf8")]];
    });
}

/** One folder, read and held to the format. Throws with every problem found. */
export function readArtifact(folder) {
  const dir = join(ROOT, folder);
  const files = Object.fromEntries(filesIn(dir).filter(([path]) => path !== LOCK));
  const manifest = JSON.parse(files["artifact.json"]);
  const problems = [...validateManifest(manifest), ...checkBundle(manifest, files)];
  // A layout is blocks and data; any other app is a page of its own, which
  // the app frames as it is (a stage: components/artifacts/host/StageView).
  const isLayout = manifest.app.kind === "layout";
  const layout = isLayout ? JSON.parse(files[manifest.app.entry]) : null;
  const page = isLayout ? null : files[manifest.app.entry];
  const schema = manifest.app.data ? JSON.parse(files[manifest.app.data]) : null;
  // What a brand's version of this template may set, when it takes any.
  const values = manifest.values ? JSON.parse(files[manifest.values]) : null;
  if (schema) problems.push(...unknownKeywords(schema).map((k) => `${manifest.app.data}: uses "${k}", which the app's validator does not enforce`));
  if (manifest.sample && schema) problems.push(...validate(schema, JSON.parse(files[manifest.sample])).map((e) => `${manifest.sample}${e}`));
  if (files["tests/checks.json"] && schema) {
    const checks = JSON.parse(files["tests/checks.json"]);
    const runs = Object.fromEntries(checks.map((c) => [c.run, files[c.run] ? JSON.parse(files[c.run]) : undefined]));
    problems.push(...runChecks({ layout, schema, checks, runs, manifest }));
  }
  if (problems.length > 0) throw new Error(`${folder}:\n  ${problems.join("\n  ")}`);
  const lock = {
    lockVersion: 1,
    id: manifest.id,
    version: manifest.version,
    files: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, createHash("sha256").update(text).digest("hex")])),
  };
  const blocks = Object.fromEntries((manifest.app.blocks || []).map((path) => [path, files[path]]));
  const sample = manifest.sample ? JSON.parse(files[manifest.sample]) : null;
  return { folder, manifest, layout, schema, blocks, page, values, lock, sample, skills: skillsOf(manifest, files) };
}

/**
 * Keywords a data schema uses that `validate` does not know. The backend
 * holds a run to the same schema with a full validator, so one of these
 * would be a rule the agent is held to and the app is not.
 */
export function unknownKeywords(schema, found = new Set(), inProperties = false) {
  if (Array.isArray(schema)) schema.forEach((s) => unknownKeywords(s, found));
  else if (schema && typeof schema === "object") {
    for (const [key, value] of Object.entries(schema)) {
      // Under `properties` and `$defs` the keys are names, not keywords.
      if (!inProperties && !SCHEMA_KEYWORDS.includes(key)) found.add(key);
      if (key === "enum" || key === "const" || key === "required") continue;
      unknownKeywords(value, found, !inProperties && (key === "properties" || key === "$defs"));
    }
  }
  return [...found];
}

export function folders() {
  return readdirSync(ROOT).filter((name) => existsSync(join(ROOT, name, "artifact.json"))).sort();
}

function indexSource(artifacts) {
  const entries = artifacts.map(({ manifest, layout, schema, blocks, page, values }) => [
    manifest.id,
    layout ? { manifest, layout, schema, blocks } : { manifest, schema, page, ...(values ? { values } : {}) },
  ]);
  return [
    "// GENERATED by scripts/build-artifacts.mjs from src/artifacts/*/. Do not edit:",
    "// change the artifact's own files and run `npm run artifacts:build`.",
    "",
    `export const ARTIFACTS = ${JSON.stringify(Object.fromEntries(entries), null, 2)};`,
    "",
  ].join("\n");
}

// A JSON value as a Python literal: the same text but for the three words
// Python spells differently. JSON's string escapes are Python's.
function py(value, indent = "") {
  const inner = `${indent}    `;
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((v) => `${inner}${py(v, inner)},\n`).join("")}${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";
  return `{\n${entries.map(([k, v]) => `${inner}${py(k)}: ${py(v, inner)},\n`).join("")}${indent}}`;
}

function backendSource(artifacts) {
  const bundle = Object.fromEntries(
    artifacts.map(({ manifest, schema, sample, lock }) => [manifest.id, { manifest, schema, sample, files: lock.files }]),
  );
  const skills = Object.fromEntries(
    artifacts.flatMap(({ manifest, skills: own }) => own.map((skill) => [skill.name, { artifact: manifest.id, description: skill.description, files: skill.files }])),
  );
  return [
    '"""GENERATED by app/scripts/build-artifacts.mjs from app/src/artifacts/*/. Do not edit.',
    "",
    "Change the artifact's own files and run `npm --prefix app run artifacts:build`.",
    "What this is and who reads it: agents/artifacts/__init__.py.",
    '"""',
    "",
    "# ruff: noqa",
    "",
    `ARTIFACTS = ${py(bundle)}`,
    "",
    `SKILLS = ${py(skills)}`,
    "",
  ].join("\n");
}

// Compared as URLs: in a checkout whose path holds a space the two never
// matched as text, and both the build and `--check` did nothing and exited 0.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let artifacts;
  try {
    artifacts = folders().map(readArtifact);
  } catch (error) {
    console.error(`artifacts: not a valid artifact\n${error.message}`);
    process.exit(1);
  }
  const names = artifacts.flatMap((a) => a.skills.map((skill) => skill.name));
  const twice = names.filter((name, i) => names.indexOf(name) !== i);
  if (twice.length > 0) {
    console.error(`artifacts: two skills are named ${twice[0]}; an agent reads a skill by its name`);
    process.exit(1);
  }
  const wanted = [
    [INDEX, indexSource(artifacts)],
    [BACKEND, backendSource(artifacts)],
    ...artifacts.map((a) => [join(ROOT, a.folder, LOCK), `${JSON.stringify(a.lock, null, 2)}\n`]),
  ];
  const stale = wanted.filter(([path, text]) => !existsSync(path) || readFileSync(path, "utf8") !== text);
  if (check) {
    if (stale.length > 0) {
      console.error(`artifacts: out of date (${stale.map(([path]) => relative(join(ROOT, "..", "..", ".."), path)).join(", ")}).\nRun \`npm run artifacts:build\` and commit the result.`);
      process.exit(1);
    }
    console.log(`artifacts OK: ${artifacts.map((a) => `${a.manifest.id}@${a.manifest.version}`).join(", ")}`);
  } else {
    for (const [path, text] of stale) writeFileSync(path, text);
    console.log(`artifacts: ${artifacts.length} built, ${stale.length} file(s) written`);
  }
}
