import React, { useEffect, useRef } from "react";
import { Chip } from "@dynatrace/strato-components/content";
import { SegmentSelector, TimeframeSelector, useSegments } from "@dynatrace/strato-components/filters";
import type { Scope } from "./scope";
import { groupLabel } from "./groups";

/** Timeframe and segments for the Overview and Problems pages. Both are platform controls, so they behave like
    in the platform's own apps. The parent keeps the value in the URL. Must sit inside a SegmentsProvider. */
export function ScopeBar({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) {
  const { segments, setSegments } = useSegments();
  const first = useRef(true);
  // the URL is the source of truth on load and when a link changes it
  useEffect(() => { if (JSON.stringify(segments) !== JSON.stringify(scope.segments)) void setSegments(scope.segments, true); }, [JSON.stringify(scope.segments)]);
  // the selector writes into the segments store; push changes back to the URL
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (JSON.stringify(segments) !== JSON.stringify(scope.segments)) onChange({ ...scope, segments });
  }, [JSON.stringify(segments)]);
  return (
    <div className="pc-scope">
      {scope.group ? <Chip size="condensed" color="primary" className="pc-scope__grp">{groupLabel(scope.group)}<Chip.DeleteButton aria-label="Remove this filter" onClick={() => onChange({ ...scope, group: null })} /></Chip> : null}
      <SegmentSelector />
      <TimeframeSelector value={{ from: scope.from, to: scope.to }}
        onChange={(v) => { if (v) onChange({ ...scope, from: v.from.value, to: v.to.value }); }} />
    </div>
  );
}
