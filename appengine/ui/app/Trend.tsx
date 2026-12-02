import { hm, md, tzOffsetMin } from "./timefmt.js";
import React from "react";
import { isCritical, type Ranked } from "./problems/rank.js";
import type { Scope } from "./scope";

const UNIT: Record<string, number> = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 };
/** Problems opened and answers per hour or per day across the selected period. Measured counts only; no forecast. */
export function Trend({ groups, answers, scope, critical = (g) => isCritical(g.level) }: { groups: Ranked[]; critical?: (g: Ranked) => boolean; answers: { created_at?: string }[]; scope: Scope }) {
  const now = Date.now();
  const m = scope.to === "now()" ? scope.from.match(/^now\(\)-(\d+)([mhdw])$/) : null;
  const starts = groups.flatMap((g) => g.occurrences.map((o) => Date.parse(o.start))).filter((x) => !isNaN(x));
  const from = m ? now - Number(m[1]) * UNIT[m[2]] : Math.min(now - 86400e3, ...starts);
  const to = m ? now : Math.max(from + 3600e3, ...starts);
  const hourly = to - from <= 2 * 86400e3, step = hourly ? 3600e3 : 86400e3;
  // buckets aligned to whole hours or days in the user's timezone, so each bar is a calendar hour or day
  const off = hourly ? 0 : tzOffsetMin(to) * 6e4, start = Math.floor((from + off) / step) * step - off;
  const n = Math.min(hourly ? 48 : 60, Math.max(1, Math.ceil((to - start) / step)));
  const t0 = Math.floor((to + off) / step) * step - off - (n - 1) * step, idx = (t: number) => Math.floor((t - t0) / step);
  const opened = Array(n).fill(0), high = Array(n).fill(0), ans = Array(n).fill(0);
  // distinct problems (repeats grouped) with an occurrence opened in each bucket, so one problem repeating 100 times counts once
  for (const g of groups) { const seen = new Set<number>(); for (const o of g.occurrences) { const i = idx(Date.parse(o.start)); if (i >= 0 && i < n) seen.add(i); }
    seen.forEach((i) => { opened[i]++; if (critical(g)) high[i]++; }); }
  for (const a of answers) { const i = idx(Date.parse(String(a.created_at))); if (i >= 0 && i < n) ans[i]++; }
  const max = Math.max(1, ...opened), W = 640, H = 96, bw = W / n, LANE = H + 16;
  const lab = (t: number) => hourly ? hm(t) : md(t);
  return (
    <div className="ov__trend">
      <svg viewBox={`0 0 ${W} ${LANE + 22}`} role="img" aria-label={`Problems opened per ${hourly ? "hour" : "day"}`} preserveAspectRatio="none">
        {opened.map((v, i) => { const h = (v / max) * H, hh = (high[i] / max) * H; return <g key={i}>
          <rect x={i * bw + 1} y={H - h} width={Math.max(1, bw - 2)} height={h} className="ov__bar"><title>{`${lab(t0 + i * step)}: ${v} opened, ${high[i]} critical or major, ${ans[i]} answered`}</title></rect>
          <rect x={i * bw + 1} y={H - hh} width={Math.max(1, bw - 2)} height={hh} className="ov__bar--high" />
          {ans[i] ? <><circle cx={i * bw + bw / 2} cy={LANE} r={4} className="ov__dot" /><text x={i * bw + bw / 2 + 7} y={LANE + 3.5} className="ov__tick">{ans[i]}</text></> : null}</g>; })}
        <line x1="0" x2={W} y1={H + 0.5} y2={H + 0.5} className="ov__axis" />
        <text x="0" y={LANE + 18} className="ov__tick">{lab(t0)}</text>
        <text x={W} y={LANE + 18} textAnchor="end" className="ov__tick">{lab(t0 + (n - 1) * step)}</text>
        <text x="0" y="10" className="ov__tick">{max}</text>
      </svg>
      <div className="ov__legend pc-muted"><span><i className="ov__sw" /> problems opened (repeats grouped)</span><span><i className="ov__sw ov__sw--high" /> critical or major</span><span><i className="ov__sw ov__sw--dot" /> SRE Agent answers</span><span>per {hourly ? "hour" : "day"} · UTC</span></div>
    </div>
  );
}
