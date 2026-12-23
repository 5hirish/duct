"use client";

// Apps (#915): the small tools listed in the active project, as cards, with
// the ones this person pinned to their sidebar. The page itself is
// components/apps/AppsView.jsx, which /preview draws from fixtures; this
// route only gives it the project's own list.

import AppsView from "@/components/apps/AppsView";
import { useApps } from "@/hooks/useApps";

export default function AppsPage() {
  const { apps, pins, maxPins, members, loading, error, refusal, togglePin, retry } = useApps();
  return (
    <AppsView
      apps={apps}
      pins={pins}
      maxPins={maxPins}
      members={members}
      loading={loading}
      error={error}
      refusal={refusal}
      onTogglePin={togglePin}
      onRetry={retry}
    />
  );
}
