"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Card } from "@/components/ui/card";
import { FAILURE, resolve, shown, validate } from "@/lib/artifactFormat";
import { blockPointer } from "@/lib/pins";
import ActionCards from "../blocks/ActionCards";
import ActionList from "../blocks/ActionList";
import BarList from "../blocks/BarList";
import CategoryBar from "../blocks/CategoryBar";
import Chart from "../blocks/Chart";
import Comparison from "../blocks/Comparison";
import DataTable from "../blocks/DataTable";
import Details from "../blocks/Details";
import Diagram from "../blocks/Diagram";
import Funnel from "../blocks/Funnel";
import KpiStrip from "../blocks/KpiStrip";
import Media from "../blocks/Media";
import Overview from "../blocks/Overview";
import SignalList from "../blocks/SignalList";
import Sources from "../blocks/Sources";
import Summary from "../blocks/Summary";
import Tabs from "../blocks/Tabs";
import Tracker from "../blocks/Tracker";
import OwnBlock from "./OwnBlock";
import AppView from "./AppView";
import PageView from "./PageView";

// The catalogue: the blocks the app draws for a layout. A layout names them;
// it cannot bring one. What an artifact brings of its own is a page, drawn
// by OwnBlock inside whichever of these holds it.
// The first three are the audit's (#630); the rest are what a growth report
// is made of (#645). A layout says "Table"; the file is DataTable because
// ui/table already owns the name.
const BLOCKS = {
  Overview, ActionCards, Details, Summary, KpiStrip, Chart, BarList, Funnel, Comparison, CategoryBar, Tracker, Diagram,
  Table: DataTable, SignalList, ActionList, Media, Sources, Tabs,
};

// Why an artifact could not be shown, in the person's words. The codes are
// lib/artifactFormat.js FAILURE.
const FAILURE_COPY = {
  [FAILURE.contract]: msg`This report's data is not in the shape the report expects, so it is not shown. Run it again to replace it.`,
  [FAILURE.bundle]: msg`This report could not be loaded.`,
};

function Column({ block, ctx }) {
  return <div className="flex min-w-0 flex-col gap-8">{block.children.map(ctx.draw)}</div>;
}

/**
 * An artifact, drawn from its layout and one run of its data.
 *
 * The run is held to the artifact's own data schema first. A run that breaks
 * it is not drawn at all: a block handed the wrong shape draws something
 * plausible and wrong, and a person cannot tell. The failure is reported as
 * a code (`onFailure`) with the first thing that was wrong.
 *
 * @param artifact  One entry of `ARTIFACTS` (src/artifacts/index.gen.js):
 *                  `{ manifest, layout, schema, blocks }`.
 * @param run       The data to draw.
 * @param copy      English layout string to its `msg`, for an artifact Duct
 *                  ships. A string with no entry is drawn as written.
 * @param names     Block-specific tables of translated names, by id.
 * @param onAction  `(name, item)` when a block's button is pressed.
 * @param busy      Whoever acts on a button is busy: buttons wait.
 * @param onFailure `(code, detail)` when the artifact or one of its own
 *                  blocks could not be shown.
 * @param pinnable  Wrap each block in an element that names it
 *                  (`data-pin-block`, `data-pin-pointer`, `data-pin-label`), so
 *                  a comment pin can say which part it is on (PinLayer).
 * @param fill      The holder has a height to give: an app takes all of it
 *                  and scrolls inside its frame (`AppView`). Nothing else does.
 */
export default function ArtifactView({ artifact, run, copy = {}, names = {}, onAction, busy = false, onFailure, pinnable = false, fill = false }) {
  const { i18n } = useLingui();
  const { manifest, layout, schema, blocks: pages } = artifact;
  const problems = useMemo(() => (schema ? validate(schema, run) : []), [schema, run]);
  const failed = useRef(onFailure);
  failed.current = onFailure;
  useEffect(() => {
    if (problems.length > 0) failed.current?.(FAILURE.contract, problems[0]);
  }, [problems]);
  // What the pointer is on in one block, for any other block to answer.
  const [picked, setPicked] = useState(null);
  const blockFailed = useCallback((code, detail) => failed.current?.(code, detail), []);

  if (problems.length > 0) {
    return (
      <Card variant="quiet" role="alert">
        <p className="text-sm">{i18n._(FAILURE_COPY[FAILURE.contract])}</p>
      </Card>
    );
  }

  // An app the agent built (`app.kind: "react"`): its source is built into a
  // page here, then drawn as a page of its own is.
  if (manifest.app?.kind === "react" && !manifest.stage) {
    if (artifact.broken || !artifact.app) {
      return (
        <Card variant="quiet" role="alert">
          <p className="text-sm">{i18n._(FAILURE_COPY[FAILURE.bundle])}</p>
        </Card>
      );
    }
    const view = (
      <AppView
        artifact={artifact}
        run={run}
        label={manifest.title}
        theme={manifest.theme && { primary: manifest.theme.primary?.light, secondary: manifest.theme.secondary?.light }}
        onFailure={blockFailed}
        fill={fill}
      />
    );
    return pinnable ? <div data-pin-block="page" data-pin-pointer="" data-pin-label={manifest.title}>{view}</div> : view;
  }

  // A page of its own (`app.kind: "static"`, no stage): a report the agent
  // wrote as a page. One that breaks the format's rules is not drawn.
  if (manifest.app?.kind === "static" && !manifest.stage) {
    if (artifact.broken || !pages[manifest.app.entry]) {
      return (
        <Card variant="quiet" role="alert">
          <p className="text-sm">{i18n._(FAILURE_COPY[FAILURE.bundle])}</p>
        </Card>
      );
    }
    const page = (
      <PageView
        page={pages[manifest.app.entry]}
        run={run}
        label={manifest.title}
        theme={manifest.theme && { primary: manifest.theme.primary?.light, secondary: manifest.theme.secondary?.light }}
        onFailure={blockFailed}
      />
    );
    return pinnable ? <div data-pin-block="page" data-pin-pointer="" data-pin-label={manifest.title}>{page}</div> : page;
  }

  const byId = Object.fromEntries(layout.components.map((c) => [c.id, c]));
  const text = (value) => (copy[value] ? i18n._(copy[value]) : value);
  const ctx = {
    run,
    names,
    text,
    picked,
    onPick: setPicked,
    onAction,
    busy,
    shown: (id) => Boolean(byId[id] && shown(byId[id], run)),
    // An own block, by the id its holder names: the page, its slice of the
    // run, and the label a screen reader is given.
    own: (id, { input, ...props }) => {
      const block = byId[id];
      if (!block || !pages[block.src]) return null;
      return (
        <OwnBlock
          page={pages[block.src]}
          input={input ?? resolve(block.data, run)}
          label={text(block.label)}
          theme={manifest.theme && { primary: manifest.theme.primary?.light, secondary: manifest.theme.secondary?.light }}
          onPick={setPicked}
          onFailure={blockFailed}
          {...props}
        />
      );
    },
    draw: (id) => {
      const block = byId[id];
      if (!block || !shown(block, run)) return null;
      if (block.component === "Column") return <Column key={id} block={block} ctx={ctx} />;
      const Part = BLOCKS[block.component];
      // A block this app does not know is left out, as a growth report leaves
      // out a block type it cannot draw: the rest of the report still reads.
      if (!Part) return null;
      const title = block.title && text(block.title);
      const part = <Part key={id} block={{ ...resolve(block, run), title }} ctx={ctx} />;
      if (!pinnable) return part;
      // The address a comment pin carries: the block, the data it draws from
      // (read from the binding before resolve() throws the path away), and
      // what the person sees it called.
      return (
        <div key={id} data-pin-block={id} data-pin-pointer={blockPointer(block)} data-pin-label={title || id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_]/g, " ")}>
          {part}
        </div>
      );
    },
  };
  return ctx.draw("root") || (
    <Card variant="quiet">
      <p className="text-sm text-muted-foreground"><Trans>There is nothing in this report to show.</Trans></p>
    </Card>
  );
}
