"use client";

import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { undoProjectEdit } from "@/lib/activityApi";

/** Undo on an agent's edit to the project, which the consent page promises:
 *  "every edit can be undone in Duct". After the click the row says what came
 *  back and what was left because it changed again since. `undo` is
 *  injectable so `/preview` can show the states without a backend. */
export default function UndoEdit({ row, undo = undoProjectEdit }) {
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const undone = Boolean(row.data?.undone_at) || Boolean(result);

  async function run() {
    setBusy(true);
    setError("");
    try {
      // No reload: the row keeps what came back and what was skipped, which
      // a refetch would lose. The undo's own row is there on the next visit.
      setResult(await undo(row.target_id, row.id));
    } catch (err) {
      setError(err?.message || t`That didn't go through. Try again in a moment.`);
    } finally {
      setBusy(false);
    }
  }

  if (undone) {
    const skipped = (result?.skipped || []).join(", ");
    return (
      <span className="text-xs text-muted-foreground">
        {skipped ? <Trans>Undone, except {skipped}, which changed again since</Trans> : <Trans>Undone</Trans>}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={run} disabled={busy}>
        {busy ? <Trans>Undoing…</Trans> : <Trans>Undo</Trans>}
      </Button>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
