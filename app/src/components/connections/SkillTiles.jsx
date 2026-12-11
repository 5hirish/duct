"use client";

// The skills Duct ships (lib/skills.js), on the Toolbox beside the sources:
// a source is what Duct can read, a skill is a job it knows how to do with
// them. A skill is never connected or turned on, so its tile is the quiet one
// and opens a panel that says what to ask for and what waits for the person.

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, Images, ListChecks, PenLine } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { SKILLS } from "@/lib/skills";
import ConnectorDialog from "./ConnectorDialog";
import ConnectorTile from "./ConnectorTile";

const ICONS = { "content-planner": CalendarDays, "post-writer": PenLine, visuals: Images };

/** One tile per skill, for `ConnectorBrowser`'s `skills`. */
export function skillTiles(skills = SKILLS) {
  return skills.map((skill) => ({ id: `skill:${skill.name}`, node: <SkillTile key={skill.name} skill={skill} /> }));
}

export function SkillTile({ skill }) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const Icon = ICONS[skill.name] || ListChecks;
  const title = i18n._(skill.title);
  const description = i18n._(skill.description);
  const ask = i18n._(skill.ask);
  const publisher = skill.publisher;
  const logo = <Icon aria-hidden="true" />;

  return (
    <>
      <ConnectorTile
        logo={logo}
        title={title}
        description={description}
        kind={t`Skill · by ${publisher}`}
        onClick={() => setOpen(true)}
      />
      <ConnectorDialog
        open={open}
        onOpenChange={setOpen}
        logo={logo}
        title={title}
        description={description}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="ghost"><Trans>Close</Trans></Button>
            </DialogClose>
            <Button asChild>
              <Link href="/canvas"><Trans>Open the canvas</Trans></Link>
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm">
          <p>
            <Trans>Ask for it on the canvas, in your own words:</Trans>
          </p>
          <p className="rounded-lg bg-muted px-3 py-2">{ask}</p>
          <p className="text-muted-foreground">{i18n._(skill.waits)}</p>
        </div>
      </ConnectorDialog>
    </>
  );
}
