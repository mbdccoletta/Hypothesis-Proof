import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, XmarkIcon } from "@dynatrace/strato-icons";
import { Tooltip } from "@dynatrace/strato-components/overlays";
import { headingToLimits } from "./davisForecast";
import { Menu } from "@dynatrace/strato-components/navigation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Heading, Paragraph } from "@dynatrace/strato-components/typography";
import { ConfIcon } from "./icons";
import { XYChart, XYChartAnnotations, ChartSeriesAction } from "@dynatrace/strato-components/charts";
import { ProgressCircle, Chip, ProgressBar } from "@dynatrace/strato-components/content";
import { Button } from "@dynatrace/strato-components/buttons";
import { DataTable, type DataTableColumnDef } from "@dynatrace/strato-components/tables";
import { Select } from "@dynatrace/strato-components/forms";
import { APP_TZ } from "./tz";
import type { Ranked } from "./problems/rank.js";
import { cleanQuestion, eventLabel, jointLabel, loadProblemRecord, type Subject } from "./data";
import { openApp, sendIntent } from "@dynatrace-sdk/navigation";
import { askAssistAboutProblem } from "./assist";
import { ContextModal, MAX_PROBLEMS, type Pick } from "./ContextModal";
import type { Scope } from "./scope";
import { CATS, NO_IMPACT_FILTER, areaOf, loadHistory, type AreaMode, type Cat, type History, type Incident } from "./incidents";
import { bucketFor, bucketLabel, floorTo } from "./baseline.js";
import { facets } from "./facets.js";
import { blastRadius, recurring, spreading } from "./lenses.js";
import { ONGOING, plain, situations, type Situation, type Unit, unitsOf } from "./situations.js";
import { TEMPLATES } from "./contextTemplates";
import { saveOrigin } from "./origins";
import { DAVIS_DEFAULT_TOLERANCE, problemSeriesQuery, seasonalBaseline, stateOf, type DResult } from "./davisBaseline";
import { CONF_COLOR } from "./confidence";
import { causeText, chosen, loadSlos, pct, pickSlo, SLO_WORD, type SloView } from "./slo";

/** Impact from Dynatrace data: users affected and entities affected count the same way (either one reaches a level). */
const LEVEL = {
  high: { name: "1,000+ users or 10+ entities", color: "#e0384c" },
  mid: { name: "100+ users or 3+ entities", color: "#e0a23a" },
  low: { name: "Lower impact", color: "#8a93a3" },
} as const;
type Lv = keyof typeof LEVEL;
const tierOf = (users: number, ents: number): Lv => (users >= 1000 || ents >= 10 ? "high" : users >= 100 || ents >= 3 ? "mid" : "low");
const levelOf = (x: Incident): Lv => tierOf(x.users, x.ents);
const TIER: Record<Lv, number> = { high: 3, mid: 2, low: 1 };
const rankLv: Record<Lv, number> = { high: 2, mid: 1, low: 0 };
const TOLERANCES = [{ v: 1, label: "High" }, { v: 2, label: "Medium" }, { v: DAVIS_DEFAULT_TOLERANCE, label: "Davis default" }];
const SEL_COLOR = "#4c9be8";
/** One color per suggested situation, the same on the chart and on its card. Not red or orange: those mean impact. */
/** Situations that span the period (shown in their own lane, not shaded on the plot). */
/** Situations sent as single occurrences of one problem. */
const PER_OCC = new Set(["recurring", "flapping", "daily"]);
/** Categories the situation cards are grouped in, in this order; highest impact first inside each. */
const SIT_GROUPS: { key: string; label: string; hint: string; types: string[] }[] = [
  { key: "impact", label: "Impact now", hint: "users or services hit in the period", types: ["outage", "wide", "slo", "users", "spike", "critical", "hotspot", "shared", "new", "change"] },
  { key: "unresolved", label: "Not resolved", hint: "open, slow or coming back", types: ["open", "slowfix", "returned", "recurring", "flapping", "daily"] },
  { key: "early", label: "Before it becomes a problem", hint: "warnings and trends without a problem yet", types: ["worse", "spreading", "pressure", "radar", "load", "synthetic"] },
  { key: "network", label: "Network", hint: "connection and DNS failures", types: ["network"] },
  { key: "security", label: "Security", hint: "open critical and high vulnerabilities", types: ["security"] },
  { key: "coverage", label: "Monitoring coverage", hint: "where the platform stops seeing", types: ["gap"] },
];
const groupOf = (t: string) => SIT_GROUPS.find((g) => g.types.includes(t))?.key ?? "impact";
const SIT_COLORS = ["#4c9be8", "#b57bff", "#2ab6a6", "#e86fb5", "#c9b636", "#5ec8e5", "#a3a8ff", "#f2a0c8", "#7fd17f", "#e8a25c", "#9fb3c8", "#d68cf0"];
const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
const SELECTABLE = { limit: MAX_PROBLEMS, selectAllBehavior: "page" as const };
/** Times in the user's Dynatrace timezone, the one the chart uses. */
const TZ = APP_TZ;
const when = (t: number) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });
const hourOf = (t: number) => Number(new Date(t).toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ })) % 24;
/** from – to, with the end date when it is another day */
const span = (a: number, b: number) => `${when(a)} – ${new Date(a).toLocaleDateString("en-US", { timeZone: TZ }) === new Date(b).toLocaleDateString("en-US", { timeZone: TZ }) ? hour(b) : when(b)}`;
/** Why an area is listed, in plain words (one per detector). */
const REASON: Record<string, string> = { wide: "several areas at once", spike: "above its Davis baseline", users: "1,000+ users", hotspot: "several problems at once", recurring: "keeps coming back",
  new: "new in the last 24 h", open: "open for more than a day", critical: "critical, not investigated", outage: "outage", slo: "SLO hit", slobudget: "burns SLO budget", spreading: "spreading to other areas",
  shared: "one entity hit by many problems", flapping: "opens and closes repeatedly", daily: "same time every day", worse: "getting worse", pressure: "resource pressure",
  slowfix: "slow to resolve", returned: "came back after an answer", radar: "warnings without a problem", network: "network failures", security: "exposed vulnerabilities",
  load: "unexpected high load", synthetic: "synthetic monitor failing", gap: "monitoring gap", change: "after a deployment", limit: "heading to a limit (Davis forecast)", posture: "misconfiguration (Security Posture)" };
/** a short name for a card: a URL shows its host */
const shortName = (t: string) => { const m = /^https?:\/\/([^/]+)/.exec(t); return m ? m[1] : t; };
const hour = (t: number) => new Date(t).toLocaleString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });

/** Why a problem is worth a look, from Dynatrace data only. Each is also a quick filter of the table. */
const TAGS = [
  { id: "open", label: "Open", desc: "Still open" },
  { id: "new", label: "New behavior", desc: "In a window where Davis saw its category and area leave the seasonal baseline" },
  { id: "recurring", label: "Recurring", desc: "Same problem on the same entity 3 times or more" },
  { id: "impact", label: "Big impact", desc: "Among the problems with the most users, entities and duration" },
  { id: "spreading", label: "Spreading", desc: "Its area touched at least twice as many entities in the second half of the period" },
] as const;
type Tag = (typeof TAGS)[number]["id"];

export type ChartAnswer = { e8: string; ids: string[]; at: number; title: string; word: string; level: "good" | "warn" | "bad" };
const TRUST_COLOR = CONF_COLOR as { good: string; warn: string; bad: string };

/** One row of the table: a problem (same name on the same entity) with its occurrences in view. It is sent as its latest occurrence. */
type Row = { key: string; name: string; entity: string; area: string; xs: Incident[]; latest: Incident; open: boolean; users: number; ents: number; count: number; last: number; tags: Tag[] };

/** Incident behavior against the Davis seasonal baseline, and the problems behind it in one table: pick a window on the chart, tick up to 5 problems, ask the SRE Agent. */
export function Hotspots(props: {
  groups: Ranked[]; scope: Scope; period: string; ready: boolean; slotsFull: boolean; wfVersion?: string | null;
  invStatus: (key: string) => "running" | "queued" | null; onWindow?: (w: { from: number; to: number } | null) => void; onPickProblems?: (ids: string[]) => void; onInvestigate: (s: Subject) => void; onSetupWorkflow: () => void; onGo: (params: string) => void;
  /** SRE Agent answers in scope: the problems each covers, when, and how far the platform confirmed it. */
  answers: ChartAnswer[]; onOpenRun: (e8: string, tab?: string) => void;
}) {
  const [hist, setHist] = useState<History | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const mode: AreaMode = "namespace";
  const [cat, setCat] = useState<Cat | "ALL">("ALL");
  const [area, setArea] = useState<string>("ALL");
  const [tol, setTol] = useState(2);
  const [win, setWin] = useState<{ from: number; to: number } | null>(null);
  const [tag, setTag] = useState<Tag | "all">("all");
  const [sel, setSel] = useState<Map<string, Row>>(new Map());
  const [ctx, setCtx] = useState<{ title: string; xs: Incident[]; picks: Pick[]; tpl?: string } | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [hov, setHov] = useState<string | null>(null);
  const [openSit, setOpenSit] = useState<string | null>(null);
  const [total, setTotal] = useState<DResult | null>(null);
  const [split, setSplit] = useState<DResult | null>(null);
  const [dErr, setDErr] = useState<string | null>(null);
  // SLOs as the platform evaluates them, and what each area costs of the chosen one
  const [slos, setSlos] = useState<SloView[] | null>(null), [sloId, setSloId] = useState<string>(() => new URLSearchParams(window.location.search).get("slo") ?? "");
  const segKey = JSON.stringify(props.scope.segments ?? []);
  useEffect(() => { let on = true; setSlos(null); loadSlos(props.scope.segments ?? []).then((v) => on && setSlos(v), () => on && setSlos([])); return () => { on = false; }; }, [segKey]);
  const slo = slos ? chosen(slos, sloId || undefined) : null;
  const sloCost = useMemo(() => new Map((slo?.areas ?? []).map((a) => [a.area, a])), [slo]);
  const sk = JSON.stringify([props.scope.from, props.scope.to, props.scope.segments]);
  useEffect(() => { let on = true; setHist(null); setErr(null); setWin(null);
    loadHistory(props.scope).then((h) => on && setHist(h), (e) => on && setErr(String(e?.message ?? e)));
    return () => { on = false; }; }, [sk]);

  const from = hist?.from ?? 0, to = hist?.to ?? 0, bucket = bucketFor(to - from);
  const off = useMemo(() => new Set<Cat>(cat === "ALL" ? [] : CATS.map((c) => c.id).filter((c) => c !== cat)), [cat]);
  const only = useMemo(() => new Set<string>(area === "ALL" ? [] : [area]), [area]);
  const cats = CATS.map((c) => c.id).filter((c) => c !== "SLO" && c !== "OTHER" && !off.has(c));
  const catFilter = off.size ? cats : undefined, areaFilter = only.size ? [...only] : undefined;
  // a segment filters the problems by their entities; the Davis series keeps the same entities over the whole learning window
  const segIds = useMemo(() => (props.scope.segments?.length && hist ? [...new Set(hist.incidents.filter((x) => x.problem).flatMap((x) => x.ids))].sort().slice(0, 2000) : undefined), [hist, props.scope.segments]);
  const fk = JSON.stringify([from, to, bucket, catFilter, areaFilter, tol, segIds]);
  useEffect(() => { if (!hist) return; let on = true; setTotal(null); setSplit(null); setDErr(null);
    const base = { bucketHours: bucket / 36e5, mode, cats: catFilter, areas: areaFilter, entityIds: segIds, impact: NO_IMPACT_FILTER };
    seasonalBaseline(problemSeriesQuery({ ...base, split: false }), from, to, tol).then((r) => on && setTotal(r), (e) => on && setDErr(String(e?.message ?? e)));
    seasonalBaseline(problemSeriesQuery({ ...base, split: true }), from, to, tol).then((r) => on && setSplit(r), () => on && setSplit({ series: [], notes: [] }));
    return () => { on = false; }; }, [fk, !!hist]);

  // filters count what they would leave, given the other filter
  const fc = useMemo(() => facets(hist?.incidents ?? [], { off, only, ...NO_IMPACT_FILTER }, (x) => areaOf(x, mode)), [hist, off, only]);
  // Davis forecast: resources heading to their limit (read once every 30 min)
  const [limits, setLimits] = useState<Incident[]>([]);
  useEffect(() => { let on = true; headingToLimits().then((x) => on && setLimits(x), () => {}); return () => { on = false; }; }, []);
  const inPeriod = useMemo(() => [...fc.selected.filter((x) => x.t >= from && x.t < to), ...limits], [fc, from, to, limits]);

  // windows where Davis saw a category in an area go above its seasonal baseline
  const devWins = useMemo(() => (split?.series ?? []).flatMap((s) => s.alerts.filter((a) => {
    let above = false; s.values.forEach((v, i) => { const t = s.start + i * s.step; if (t >= a.from && t < a.to && v != null && stateOf(v, s.lower?.[i], s.upper?.[i]) === "above") above = true; });
    return above; }).map((a) => ({ cat: s.dims.cat, area: s.dims.area, from: a.from, to: a.to }))), [split]);

  // every problem in the period, with the reasons it stands out (over the whole period, so a window does not change them)
  const rows = useMemo(() => {
    const keyOf = (x: Incident) => `${x.name}|${x.entity}`;
    const keys = (gs: { items: Incident[] }[]) => new Set(gs.flatMap((g) => g.items.map(keyOf)));
    const rec = keys(recurring(inPeriod)), big = keys(blastRadius(inPeriod, to)), spr = keys(spreading(inPeriod, from, to, (x) => areaOf(x, mode)));
    const isNew = (x: Incident) => devWins.some((d) => x.t >= d.from && x.t < d.to && x.cat === d.cat && areaOf(x, mode) === d.area);
    const m = new Map<string, Incident[]>();
    for (const x of inPeriod) if (x.problem) { const k = keyOf(x); if (!m.has(k)) m.set(k, []); m.get(k)!.push(x); }
    return [...m].map(([key, ys]): Row => { const s = [...ys].sort((a, b) => b.t - a.t), open = s.some((y) => y.open);
      const tags: Tag[] = []; if (open) tags.push("open"); if (s.some(isNew)) tags.push("new"); if (rec.has(key)) tags.push("recurring");
      if (big.has(key)) tags.push("impact"); if (spr.has(key)) tags.push("spreading");
      return { key, name: s[0].name, entity: s[0].entity, area: areaOf(s[0], mode), xs: s, latest: s[0], open, users: Math.max(0, ...s.map((y) => y.users)), ents: Math.max(0, ...s.map((y) => y.ents)), count: s.length, last: s[0].t, tags }; })
      .sort((a, b) => b.users - a.users || b.ents - a.ents || b.count - a.count || b.last - a.last);
  }, [inPeriod, devWins, from, to]);

  const answered = useMemo(() => new Set(props.answers.flatMap((a) => a.ids)), [props.answers]);
  /** The latest answer that covers a situation's problems, if every problem it would send already has one. */
  const answerOf = (s: Situation) => { const ids = s.units.map((u) => u.latest.id); const as = props.answers.filter((a) => ids.some((id) => a.ids.includes(id)));
    return ids.every((id) => as.some((a) => a.ids.includes(id))) ? as.sort((a, b) => b.at - a.at)[0] ?? null : null; };
  // windows where the whole environment went above its Davis baseline
  const totalAbove = useMemo(() => (total?.series[0]?.alerts ?? []).filter((a) => { const s0 = total!.series[0]; let up = false;
    s0.values.forEach((v, i) => { const t = s0.start + i * s0.step; if (t >= a.from && t < a.to && v != null && stateOf(v, s0.lower?.[i], s0.upper?.[i]) === "above") up = true; }); return up; })
    .map((a) => ({ from: a.from, to: a.to })), [total]);
  // situations worth an investigation, found in the data (bursts in one area, problems that keep coming back)
  const allSits = useMemo(() => situations(inPeriod, { olderOpen: fc.selected.filter((x) => x.problem && x.open && x.t < from), from, to, bucket, areaOf: (x) => areaOf(x, mode), devWins: devWins.map((d) => ({ area: d.area ?? "", from: d.from, to: d.to })), totalDev: totalAbove, answered, answers: props.answers.map((a) => ({ ids: a.ids, at: a.at })), hourOf }), [inPeriod, totalAbove, answered, props.answers, from, to, bucket, devWins]);
  // every situation is listed; each group shows its first 4 cards and can be expanded or collapsed
  // the customer's SLO below target: the areas that burn most of its error budget, each with the SLO in its question
  const questionSupported = (() => { const m = /^(\d+)\.(\d+)/.exec(props.wfVersion ?? ""); return !!m && (Number(m[1]) > 4 || (Number(m[1]) === 4 && Number(m[2]) >= 23)); })();
  const sloSits = useMemo<Situation[]>(() => {
    if (!hist || !slo?.reconciled || slo.value == null || (slo.status !== "FAILURE" && slo.status !== "WARNING")) return [];
    const f = Date.parse(slo.from), t = Date.parse(slo.to);
    return slo.areas.filter((a) => a.cost >= 0.1).slice(0, 3).flatMap((a, i) => {
      const xs = hist.incidents.filter((x) => x.problem && x.t >= f && x.t < t && areaOf(x, mode) === a.area);
      const us = unitsOf(xs).sort((p, q) => (q.users - p.users) || (q.ents - p.ents) || (q.xs.length - p.xs.length));
      if (!us.length) return [];
      const top = us.slice(0, MAX_PROBLEMS), why = a.causes.map((c) => `${c.label.toLowerCase()} ${pct(c.cost)} pt`).join(", ");
      const gap = a.causes[0]?.key === "pods_sli";
      const q = !questionSupported ? undefined : cleanQuestion(`SLO ${slo.name} is at ${pct(slo.value!)} percent vs a ${slo.target} percent target (last ${slo.span}). ${a.area} costs ${pct(a.cost)} pt of it: ${why}. `
        + (gap ? "Most is hours with no running pod while requests were served: check for a monitoring gap first. " : "")
        + "Which problems cause this loss, and what to fix first to recover the error budget?");
      return [{ id: `slo|${slo.id}|${a.area}`, n: i, type: "slobudget", label: "Burns SLO budget", tpl: "situation", area: a.area, title: `${slo.name} · −${pct(a.cost)} pt`,
        from: f, to: t, why: [`${slo.name}: ${pct(slo.value!)}% of ${slo.target}%`, `${a.area} costs ${pct(a.cost)} pt`, why], items: xs, units: top, more: us.length - top.length,
        users: Math.max(0, ...top.map((u) => u.users ?? 0)), ents: Math.max(0, ...top.map((u) => u.ents ?? 0)), open: top.filter((u) => u.open).length, score: 50 + a.cost, q } as Situation];
    }); }, [hist, slo, mode, questionSupported]);
  const sits = useMemo(() => [...allSits, ...sloSits], [allSits, sloSits]);
  // one row per area: the detectors only say why it is listed; problems in it are counted once
  type ARow = { key: string; name: string; sits: Situation[]; own: Situation[]; problems: Map<string, { name: string; open: boolean }>; users: number; ents: Set<string>; entMax: number; signals: number; needs: boolean; score: number };
  const areaRows = useMemo(() => { const m = new Map<string, ARow>();
    for (const s of sits) { const areas = s.area ? [s.area] : [...new Set(s.units.map((u) => areaOf(u.latest, mode)).filter(Boolean))], keys = areas.length ? areas : [s.title];
      for (const a of keys) { if (!m.has(a)) m.set(a, { key: a, name: a, sits: [], own: [], problems: new Map(), users: 0, ents: new Set(), entMax: 0, signals: 0, needs: false, score: 0 }); const r = m.get(a)!;
        r.sits.push(s); if (s.area || !areas.length) r.own.push(s); r.score = Math.max(r.score, s.score);
        for (const u of s.units) { if (!s.area && areas.length && areaOf(u.latest, mode) !== a) continue;
          if (u.latest.problem) { r.problems.set(`${u.name}|${u.entity}`, { name: u.name, open: u.open }); r.users = Math.max(r.users, u.users ?? 0); r.needs = true;
            // affected entities: the distinct entities Davis lists on these problems (count only when a problem carries no list)
            for (const x of u.xs) { for (const e of x.ids ?? []) r.ents.add(e); r.entMax = Math.max(r.entMax, x.ents ?? 0); } } else r.signals += (u as any).n ?? 1; } } }
    return [...m.values()].filter((r) => r.own.length || r.problems.size).sort((a, b) => b.score - a.score); }, [sits]);
  const [showAll, setShowAll] = useState(false), [showReview, setShowReview] = useState(false);
  // order of the area list: the detectors' impact score by default (users, entities, open problems, Davis deviation, type)
  const entsOf = (r: { ents: Set<string>; entMax: number }) => Math.max(r.ents.size, r.entMax);
  type AreaSort = "impact" | "slo" | "spike" | "spreading" | "recurring" | "recent" | "users" | "ents" | "open" | "new" | "name";
  const AREA_SORTS: [AreaSort, string][] = [["impact", "Highest impact first"], ...(slo?.reconciled ? [["slo", "Most SLO budget burned"] as [AreaSort, string]] : []), ["spike", "Above Davis baseline first"], ["spreading", "Spreading first"], ["recurring", "Recurring first"], ["recent", "Most recent first"], ["users", "Most users affected"], ["ents", "Most entities affected"], ["open", "Most open problems"], ["new", "Not investigated first"], ["name", "Name A–Z"]];
  const [areaSort, setAreaSort] = useState<AreaSort>(() => { const q = new URLSearchParams(window.location.search).get("as"); return q === "slo" ? "slo" : (AREA_SORTS.find(([k]) => k === q)?.[0] ?? "impact"); });
  useEffect(() => { const u = new URLSearchParams(window.location.search); if (areaSort !== "impact") u.set("as", areaSort); else u.delete("as");
    const q = u.toString(); if (q !== window.location.search.replace(/^\?/, "")) window.history.replaceState(window.history.state, "", `${window.location.pathname}${q ? `?${q}` : ""}`); }, [areaSort]);
  const TOP = 5;
  const openS = sits.find((x) => x.id === openSit) ?? null, active = hov ?? openSit;
  const openRow = openS ? areaRows.find((r) => r.own.includes(openS)) ?? areaRows.find((r) => r.sits.includes(openS)) ?? null : null;
  const openList = openRow ? [...openRow.sits].sort((a, b) => b.score - a.score) : openS ? [openS] : [];

  // the table: a chart window narrows it to what happened inside the window, then one quick filter
  const inWin = useMemo(() => (win ? rows.map((r) => ({ ...r, xs: r.xs.filter((x) => x.t >= win.from && x.t < win.to) })).filter((r) => r.xs.length).map((r) => ({ ...r, count: r.xs.length, latest: r.xs[0], last: r.xs[0].t })) : rows), [rows, win]);
  const tagCount = (t: Tag) => inWin.filter((r) => r.tags.includes(t)).length;
  const shown = useMemo(() => (tag === "all" ? inWin : inWin.filter((r) => r.tags.includes(tag))), [inWin, tag]);
  const selected = useMemo(() => Object.fromEntries([...sel.keys()].map((k) => [k, true])), [sel]);
  const toggleRows = (rec: Record<string, boolean>) => {
    const c = new Map(sel);
    for (const r of shown) { if (rec[r.key]) { if (!c.has(r.key) && c.size < MAX_PROBLEMS) c.set(r.key, r); } else c.delete(r.key); }
    setSel(c);
  };
  const pickOf = (r: Row): Pick => ({ id: r.latest.id, name: r.name, entity: r.entity, users: r.users, ents: r.ents, open: r.open, occurrences: r.count });
  const focusSupported = (() => { const m = /^(\d+)\.(\d+)/.exec(props.wfVersion ?? ""); return !!m && (Number(m[1]) > 4 || (Number(m[1]) === 4 && Number(m[2]) >= 21)); })();
  const ask = () => { if (!props.ready) return props.onSetupWorkflow(); sitRef.current = null; const rs = [...sel.values()];
    if (rs.length === 1) return props.onInvestigate(rs[0].latest.id);
    setCtx({ title: `Ask the SRE Agent about ${rs.length} problems`, xs: rs.flatMap((r) => r.xs), picks: rs.map(pickOf) }); };

  const unitPick = (u: Unit): Pick => ({ id: u.latest.id, name: u.name, entity: u.entity, users: u.users, ents: u.ents, open: u.latest.open, occurrences: u.xs.length });
  // the question comes from the situation type; a focused one needs workflow 4.21, otherwise the agent gets the general situation question
  const tplFor = (s: Situation) => { const t = TEMPLATES.find((x) => x.id === s.tpl) ?? TEMPLATES[0];
    return t.focus && !focusSupported ? { t: TEMPLATES[0], why: "needs workflow 4.21 for the focused question" } : { t, why: s.label }; };
  // remember which situation an investigation came from, so the Problems page can follow it to the answer
  const sitRef = useRef<Situation | null>(null);
  const keep = (s: Situation | null, key: string, ids: string[]) => { if (s) void saveOrigin({ key, type: s.type, label: s.label, title: s.title, from: s.from, to: s.to, ids, at: Date.now() }); };
  // situations built from signals outside problems: vulnerabilities open in Dynatrace Vulnerabilities, a Davis event goes to the SRE Agent as an event
  /** Situations the SRE Agent is not asked about: they are worked on in their own Dynatrace app. */
  const APP: Partial<Record<string, { app: string; label: string; say: string }>> = {
    security: { app: "dynatrace.security.vulnerabilities", label: "Open in Vulnerabilities", say: "Open critical and high vulnerabilities from Dynatrace Runtime Vulnerability Analytics. They are reviewed in the Vulnerabilities app." },
    synthetic: { app: "dynatrace.synthetic", label: "Open in Synthetic", say: "A synthetic monitor keeps failing and no problem is open for it. Its runs, screenshots and locations are in the Synthetic app." },
    limit: { app: "dynatrace.infraops", label: "Open in Infrastructure & Operations", say: "Davis forecasts this resource reaches its limit within 7 days. Its trend and the forecast are in Infrastructure & Operations, or in Kubernetes for a workload." },
    posture: { app: "dynatrace.security.posturemanagement", label: "Open in Security Posture", say: "Critical and high compliance rules failing in the latest Security Posture Management scans. Each rule, object and fix is in the Security Posture Management app." },
    gap: { app: "dynatrace.fleet.management", label: "Open Fleet Management", say: "ActiveGates offline or on an unsupported version: what they monitor is not seen while they are down. Their status is in Fleet Management." },
  };
  const isSec = (s: Situation) => !!APP[s.type];
  /** The area is a Kubernetes namespace when its problems or signals carry it: then its error logs can be opened in the Logs app. */
  const K8S = (i: Incident) => !["SECURITY", "GAP", "SYNTHETIC", "CHANGE", "POSTURE"].includes(i.cat); // these carry a service or product name, not a Kubernetes namespace
  const nsOf = (sits2: Situation[], area: string) => sits2.some((x) => x.units.some((u) => K8S(u.latest) && u.latest.ns === area) || x.items.some((i) => K8S(i) && i.ns === area)) ? area : null;
  const fromSignals = (s: Situation) => s.units.length > 0 && s.units.every((u) => !u.latest.problem);
  const sitLabel = (s: Situation) => { if (s.q) return jointLabel([...s.units.map((u) => u.latest.id), s.q], "S"); const { t } = tplFor(s); return fromSignals(s) ? eventLabel(s.units[0]?.latest.id ?? "") : jointLabel([...s.units.map((u) => u.latest.id), t.id], t.mode === "situation" ? "S" : "J"); };
  const askSit = (s: Situation) => { if (!props.ready) return props.onSetupWorkflow(); const ids = s.units.map((u) => u.latest.id);
    if (s.type === "limit" && s.units[0]?.latest.ns) return openApp("dynatrace.kubernetes");
    if (isSec(s)) return openApp(APP[s.type]!.app);
    if (fromSignals(s)) { const label = eventLabel(ids[0]); keep(s, label, ids); return props.onInvestigate({ event: ids[0], label }); }
    if (s.q) { const label = jointLabel([...ids, s.q], "S"); keep(s, label, ids); return props.onInvestigate({ problems: ids, label, mode: "situation", question: s.q }); }
    if (ids.length === 1) { keep(s, ids[0], ids); return props.onInvestigate(ids[0]); } const { t } = tplFor(s);
    const label = jointLabel([...ids, t.id], t.mode === "situation" ? "S" : "J"); keep(s, label, ids);
    props.onInvestigate({ problems: ids, label, ...(t.mode === "situation" ? { mode: "situation" as const } : {}), ...(t.focus ? { focus: t.focus } : {}) }); };
  const adjustSit = (s: Situation) => { if (!props.ready) return props.onSetupWorkflow(); sitRef.current = s; setCtx({ title: `${s.label} · ${s.title}`, xs: s.items, picks: s.units.map(unitPick), tpl: tplFor(s).t.id }); };
  const showSitTable = (s: Situation) => { setWin({ from: s.from, to: s.to }); setTag("all"); setShowTable(true); props.onPickProblems?.(s.units.flatMap((u) => u.xs.map((x) => x.id))); document.getElementById("ov-problems")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  // the chart's window narrows the problem list below the chart, on the Overview
  const winFirst = useRef(true); // the first, empty window must not clear a window the page opened with (a link from an investigation)
  useEffect(() => { if (winFirst.current) { winFirst.current = false; if (!win) return; } props.onWindow?.(win); }, [win]); // eslint-disable-line react-hooks/exhaustive-deps

  // chart: Davis band, one dot per window colored by its highest impact, the window shown in the table shaded, selected problems marked
  const ts = total?.series[0];
  const points = ts ? ts.values.map((v, i) => ({ t: ts.start + i * ts.step, v: v ?? 0, lo: ts.lower?.[i] ?? null, hi: ts.upper?.[i] ?? null })) : [];
  const band = ts ? points.filter((p) => p.hi != null).map((p) => ({ x: new Date(p.t), x1: new Date(p.t + ts.step), low: p.lo ?? 0, high: p.hi!, sid: "band", sname: `Davis seasonal baseline · tolerance ${tol}` })) : [];
  const winLevel = useMemo(() => { const m = new Map<number, Lv>(); for (const x of inPeriod) { const k = floorTo(x.t, bucket), l = levelOf(x); if (!m.has(k) || rankLv[l] > rankLv[m.get(k)!]) m.set(k, l); } return m; }, [inPeriod, bucket]);
  const dots = (Object.keys(LEVEL) as Lv[]).map((l) => ({ l, data: points.filter((p) => p.v > 0 && (winLevel.get(floorTo(p.t, bucket)) ?? "low") === l).map((p) => ({ x: new Date(p.t + (ts?.step ?? bucket) / 2), y: p.v })) })).filter((d) => d.data.length);
  const yMax = Math.max(1, ...points.map((p) => Math.max(p.v, p.hi ?? 0)));
  const vAt = (k: number) => points.find((p) => floorTo(p.t, bucket) === k)?.v ?? 0;
  const selDots = [...new Set([...sel.values()].flatMap((r) => r.xs.map((x) => floorTo(x.t, bucket))))].filter((k) => k >= floorTo(from, bucket) && k < to).map((k) => ({ x: new Date(k + bucket / 2), y: vAt(k) }));
  // the chosen situation on the chart: the windows its problems were open in, and a mark where each one started
  const actS = sits.find((x) => x.id === active) ?? null, actC = actS ? SIT_COLORS[(sits.indexOf(actS)) % SIT_COLORS.length] : "";
  const actItems = actS ? actS.items.filter((x) => x.t >= from && x.t < to) : [];
  const actKs = new Set<number>(); for (const x of actItems) { const a = floorTo(x.t, bucket), b = Math.min(to, Math.max(a + bucket, x.end ?? (x.open ? to : x.t))); for (let k = a; k < b; k += bucket) actKs.add(k); }
  const actRuns: { a: number; b: number }[] = []; for (const k of [...actKs].sort((p, q) => p - q)) { const r = actRuns[actRuns.length - 1]; if (r && r.b === k) r.b = k + bucket; else actRuns.push({ a: k, b: k + bucket }); }
  const actBands = actRuns.flatMap((r) => Array.from({ length: Math.round((r.b - r.a) / bucket) }, (_, j) => r.a + j * bucket)).map((k) => ({ x: new Date(k), x1: new Date(k + bucket), low: 0, high: yMax, sid: "act", sname: actS ? `${actS.label} · ${actS.title}` : "" }));
  const actDots = [...new Set(actItems.map((x) => floorTo(x.t, bucket)))].map((k) => ({ x: new Date(k + bucket / 2), y: yMax }));
  const winCol = win ? [{ x: new Date(win.from), x1: new Date(win.to), low: 0, high: yMax, sid: "win", sname: "Window shown in the table" }] : [];
  // the same count the table shows for the window: each Davis problem once
  const countIn = (a: number, b: number) => new Set(inPeriod.filter((x) => x.problem && x.t >= a && x.t < b).map((x) => x.id)).size;
  const showWin = (a: number, b: number) => { setWin({ from: a, to: b }); setTag("all"); setShowTable(true); setTimeout(() => document.getElementById("ov-problems")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  const tOf = (v: unknown) => (v instanceof Date ? v.getTime() : Date.parse(String(v)));
  // the window of the dot clicked: the Davis series bucket whose middle is nearest to the clicked point
  const winAt = (t: number) => { const step = ts?.step ?? bucket; const p = points.reduce((b, q) => (Math.abs(q.t + step / 2 - t) < Math.abs(b.t + step / 2 - t) ? q : b), points[0] ?? { t: floorTo(t, bucket) });
    return { a: p.t, b: p.t + step }; };
  const askWindow = (a: number, b: number) => { if (!props.ready) return props.onSetupWorkflow();
    const xs = inPeriod.filter((x) => x.problem && x.t >= a && x.t < b), us = unitsOf(xs).sort((p, q) => (q.users - p.users) || (q.ents - p.ents) || (q.xs.length - p.xs.length));
    if (!us.length) return;
    if (us.length === 1) { sitRef.current = null; return props.onInvestigate(us[0].latest.id); } // one problem: no choice to make
    sitRef.current = { id: `win|${a}`, n: 0, type: "window" as any, label: "Chart window", tpl: "situation", area: "", title: span(a, b), from: a, to: b, why: [], items: xs, units: us, more: 0, users: 0, ents: 0, open: 0, score: 0 };
    setCtx({ title: `Ask the SRE Agent about ${span(a, b)}`, xs, picks: us.map(unitPick) }); };
  // what "Ask" would send: problems grouped by name and entity, like the picks of the ask window
  const unitsIn = (a: number, b: number) => new Set(inPeriod.filter((x) => x.problem && x.t >= a && x.t < b).map((x) => `${x.name}|${x.entity}`)).size;
  const askLabel = (u: number) => u > MAX_PROBLEMS ? `Ask the SRE Agent about the ${MAX_PROBLEMS} highest-impact of ${u} problems…` : `Ask the SRE Agent about ${u === 1 ? "this problem" : `these ${u} problems`}…`;
  const dotActions = (dp: any) => { const { a, b } = winAt(tOf(dp?.x0)), n = countIn(a, b), u = unitsIn(a, b);
    return <ChartSeriesAction><ChartSeriesAction.Item disabled={!n} onSelect={() => askWindow(a, b)}>{askLabel(u)}</ChartSeriesAction.Item>
      <ChartSeriesAction.Item disabled={!n} onSelect={() => showWin(a, b)}>{`Show the ${n} problem${n === 1 ? "" : "s"} from ${hour(a)}–${hour(b)} in the table`}</ChartSeriesAction.Item></ChartSeriesAction>; };
  const selectionActions = (_s: any, dom: any) => {
    const r = Object.values(dom ?? {}).flatMap((x: any) => (Array.isArray(x) ? [x] : Object.values(x ?? {}))).find((v: any) => Array.isArray(v) && v[0] instanceof Date) as [Date, Date] | undefined;
    const a = r ? winAt(r[0].getTime()).a : 0, b = r ? winAt(r[1].getTime()).b : 0, n = r ? countIn(a, b) : 0, u = r ? unitsIn(a, b) : 0;
    return <ChartSeriesAction><ChartSeriesAction.Item disabled={!n} onSelect={() => askWindow(a, b)}>{askLabel(u)}</ChartSeriesAction.Item>
      <ChartSeriesAction.Item disabled={!n} onSelect={() => showWin(a, b)}>{`Show the ${n} problem${n === 1 ? "" : "s"} in this window in the table`}</ChartSeriesAction.Item></ChartSeriesAction>;
  };
  const catN = (c: Cat) => fc.cat.get(c) ?? 0;

  const columns = useMemo<DataTableColumnDef<Row>[]>(() => [
    { id: "name", header: "Problem", accessor: "name", minWidth: 260,
      cell: ({ rowData }: any) => <div className="hs__pcell"><span className="pc-ell"><b>{rowData.name}</b></span><span className="pc-muted pc-ell">{rowData.entity}{rowData.area !== rowData.entity ? ` · ${rowData.area}` : ""}</span></div> } as any,
    { id: "why", header: "Why it stands out", accessor: (r: Row) => r.tags.join(","), minWidth: 220,
      cell: ({ rowData }: any) => <div className="hs__tags">{(rowData as Row).tags.map((t) => <Chip key={t} size="condensed" color={t === "open" ? "critical" : t === "new" ? "warning" : "neutral"}>{TAGS.find((x) => x.id === t)!.label}</Chip>)}</div> } as any,
    { id: "users", header: "Users", accessor: "users", width: 90, alignment: "right", cell: ({ value }: any) => <span className="pc-num">{value ? Number(value).toLocaleString("en-US") : "—"}</span> } as any,
    { id: "ents", header: "Entities", accessor: "ents", width: 90, alignment: "right", cell: ({ value }: any) => <span className="pc-num">{String(value)}</span> } as any,
    { id: "count", header: "Times", accessor: "count", width: 90, alignment: "right", cell: ({ value }: any) => <span className="pc-num">{String(value)}</span> } as any,
    { id: "last", header: "Latest", accessor: "last", width: 170, cell: ({ value }: any) => <span className="pc-num hs__lastc">{when(Number(value))}</span> } as any,
  ], []);

  return (
    <section className="ov__card ov__wide hs">
      <div className="ov__cardhd"><Heading as="h2" level={6}>Incident behavior</Heading>
        <span className="pc-muted">{props.period} · where something is wrong, and why · pick an area to see the details</span></div>
      {err ? <Paragraph className="pc-muted">Couldn't read problems: {err}</Paragraph> : !hist ? <div className="pc-muted pc-loadp"><ProgressCircle size="small" aria-label="Loading" /> Reading problems…</div> : <>
        <div className="hs__filters" role="group" aria-label="Filters">
          <div className="hs__f"><span className="pc-muted">Category</span>
            <Select value={cat} onChange={(v) => setCat((v ?? "ALL") as Cat | "ALL")}>
              <Select.Content width="max-content">
              <Select.Option value="ALL" textValue="All"><Opt label="All categories" n={CATS.reduce((a, c) => a + catN(c.id), 0)} /></Select.Option>
              {CATS.filter((c) => catN(c.id)).map((c) => <Select.Option key={c.id} value={c.id} textValue={c.label}><Opt label={c.label} n={catN(c.id)} /></Select.Option>)}</Select.Content></Select></div>
          <div className="hs__f hs__f--wide"><Tooltip text="Kubernetes namespace when the problem has one, otherwise the root-cause or first affected entity"><span className="pc-muted pc-tip">Namespace or entity</span></Tooltip>
            <Select value={area} onChange={(v) => setArea(!v ? "ALL" : String(v))}>
              <Select.Filter /><Select.Content width="360px">
              <Select.Option value="ALL" textValue="All"><Opt label="All areas" n={fc.area.reduce((a, x) => a + x.n, 0)} /></Select.Option>
              {fc.area.map((a) => <Select.Option key={a.area} value={a.area} textValue={a.area}><Opt label={a.area} n={a.n} share={a.share} /></Select.Option>)}</Select.Content></Select></div>
          <div className="hs__f"><Tooltip text="Davis tolerance: how far from its seasonal model a value must be to count as a deviation. Lower is more sensitive."><span className="pc-muted pc-tip">Davis sensitivity</span></Tooltip>
            <Select value={tol} onChange={(v) => setTol(Number(v ?? 2))}><Select.Content width="max-content">
              {TOLERANCES.map((t) => <Select.Option key={t.v} value={t.v}>{`${t.label} · tolerance ${t.v}`}</Select.Option>)}</Select.Content></Select></div>
          <div className="hs__f hs__f--sort"><span className="pc-muted">Sort</span><Select value={areaSort} onChange={(v) => v && setAreaSort(v as AreaSort)} aria-label="Sort areas">
                    <Select.Trigger width="240px" /><Select.Content>{AREA_SORTS.map(([k, l]) => <Select.Option key={k} value={k}>{l}</Select.Option>)}</Select.Content></Select></div>
        </div>
        <div className="hs__body">
        <section className="hs__sits" aria-label="Situations to investigate">
          {sits.length === 0 ? <Paragraph className="pc-muted">Nothing stands out {props.period}: no burst of problems with users, several entities or a Davis deviation, and nothing that keeps coming back.</Paragraph> :
            !openS ? (() => {
              const openOf = (r: ARow) => [...r.problems.values()].filter((p) => p.open).length, asked = (r: ARow) => r.sits.some((x) => !!answerOf(x));
              const tagsOf = new Map<string, Set<string>>(), lastOf = new Map<string, number>();
              for (const r of rows) { if (!tagsOf.has(r.area)) tagsOf.set(r.area, new Set()); r.tags.forEach((t) => tagsOf.get(r.area)!.add(t)); lastOf.set(r.area, Math.max(lastOf.get(r.area) ?? 0, r.last)); }
              const has = (a: ARow, t: string) => Number(tagsOf.get(a.key)?.has(t) ?? false);
              const TAG: Partial<Record<AreaSort, string>> = { spike: "new", spreading: "spreading", recurring: "recurring" };
              const order = (a: ARow, b: ARow) => TAG[areaSort] ? has(b, TAG[areaSort]!) - has(a, TAG[areaSort]!) || b.score - a.score
                : areaSort === "recent" ? (lastOf.get(b.key) ?? 0) - (lastOf.get(a.key) ?? 0) || b.score - a.score
                : areaSort === "users" ? b.users - a.users || b.score - a.score
                : areaSort === "ents" ? entsOf(b) - entsOf(a) || b.score - a.score
                : areaSort === "open" ? openOf(b) - openOf(a) || b.score - a.score
                : areaSort === "new" ? Number(asked(a)) - Number(asked(b)) || b.score - a.score
                : areaSort === "name" ? a.name.localeCompare(b.name)
                : areaSort === "slo" ? (sloCost.get(b.key)?.cost ?? 0) - (sloCost.get(a.key)?.cost ?? 0) || b.score - a.score
                : TIER[tierOf(b.users, entsOf(b))] - TIER[tierOf(a.users, entsOf(a))] || entsOf(b) - entsOf(a) || b.users - a.users || openOf(b) - openOf(a) || b.score - a.score;
              const need = areaRows.filter((r) => r.needs).sort(order), review = areaRows.filter((r) => !r.needs).sort(order);
              const row = (r: ARow) => { const prim = [...(r.own.length ? r.own : r.sits)].sort((a, b) => b.score - a.score)[0];
                const ans = r.sits.map(answerOf).filter(Boolean).sort((a, b) => b!.at - a!.at)[0] ?? null, st = props.invStatus(sitLabel(prim)), app = APP[prim.type];
                const names = [...new Set([...r.problems.values()].map((p) => p.name))], open = [...r.problems.values()].filter((p) => p.open).length;
                const reasons = [...new Set(r.sits.map((x) => REASON[x.type] ?? x.label.toLowerCase()))];
                const what = names.length ? `${names.slice(0, 2).join(" · ")}${names.length > 2 ? ` +${names.length - 2} more` : ""}` : prim.why.slice(1, 3).filter(Boolean).join(" · ") || prim.title;
                return <div key={r.key} className={`hs__row ${hov === prim.id ? "hs__row--hov" : ""}`} onMouseEnter={() => setHov(prim.id)} onMouseLeave={() => setHov(null)}>
                  <button className="hs__rowmain" onClick={() => setOpenSit(prim.id)} title={`${r.name} · ${what}`}>
                    <b className="hs__rowname">{shortName(r.name)}</b>
                    <span className="hs__rowwhat">{what}</span>
                    <span className="hs__rowwhy pc-muted">{reasons.join(" · ")}</span>
                  </button>
                  <span className="hs__rowimp pc-num">{r.users ? <span>{r.users.toLocaleString("en-US")} users</span> : null}{entsOf(r) ? <span className="hs__rowents">{entsOf(r).toLocaleString("en-US")} {entsOf(r) === 1 ? "entity" : "entities"}</span> : null}{open ? <span className="hs__rowopen">{open} open</span> : null}
                    {sloCost.get(r.key) ? <Tooltip text={`${slo!.name}: ${sloCost.get(r.key)!.services} service${sloCost.get(r.key)!.services === 1 ? "" : "s"} here; lowest ${sloCost.get(r.key)!.worst.name} at ${pct(sloCost.get(r.key)!.worst.sli)}%.${sloCost.get(r.key)!.causes.length ? ` Why: ${causeText(sloCost.get(r.key)!.causes)}.` : ""} Without this area's loss the SLO would read ${pct(Math.min(100, slo!.value! + sloCost.get(r.key)!.cost))}%.`}><span className="hs__rowslo">SLO −{pct(sloCost.get(r.key)!.cost)} pt</span></Tooltip> : null}
                    {!r.needs ? <span>{String(prim.why[0] ?? "").replace(/ without a problem$/, "")}</span> : null}</span>
                  <span className="hs__rowst">{ans && ans.level !== "bad" ? <Chip size="condensed" color={ans.level === "good" ? "success" : "primary"}><Chip.Prefix><ConfIcon level={ans.level} /></Chip.Prefix>{ans.level === "good" ? "Confirmed" : "Partly"}</Chip> : null}</span>
                  <span className="hs__rowact">{ans ? <Button size="condensed" onClick={() => props.onOpenRun(ans.e8)}>Open investigation</Button>
                    : app ? <Button size="condensed" onClick={() => askSit(prim)}>{app.label}</Button>
                    : <Button size="condensed" variant="emphasized" color="primary" disabled={!!st} onClick={() => askSit(prim)}>{st === "running" ? "Running…" : st === "queued" ? "Queued" : props.slotsFull ? "Add to queue" : "Ask the SRE Agent"}</Button>}</span>
                </div>; };
              return <div className="hs__rows">
                {slo ? <SloLine slos={slos!} slo={slo} pick={(id) => { setSloId(id); pickSlo(id); const u = new URLSearchParams(window.location.search); u.set("slo", id); window.history.replaceState(window.history.state, "", `${window.location.pathname}?${u}`); }} sortBy={() => setAreaSort("slo")} /> : null}
                <div className="hs__rowshd"><b>Needs attention</b><span className="pc-num pc-muted">{need.length}</span><span className="pc-muted">· areas with problems</span></div>
                {need.length ? (showAll ? need : need.slice(0, TOP)).map(row) : <Paragraph className="pc-muted">No area with problems in this period.</Paragraph>}
                {need.length > TOP ? <div className="hs__grpmore"><Button size="condensed" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show the top 5 only" : `Show all ${need.length}`}</Button></div> : null}
                {review.length ? <>
                  <button className="hs__rowshd hs__rowshd--btn" aria-expanded={showReview} onClick={() => setShowReview((v) => !v)}>
                    <span className="hs__grpchev" aria-hidden>{showReview ? <ChevronDownIcon /> : <ChevronRightIcon />}</span><b>To review</b><span className="pc-num pc-muted">{review.length}</span><span className="pc-muted">· signals without a problem: warnings, network, security, monitoring</span></button>
                  {showReview ? review.map(row) : null}</> : null}
              </div>; })() : null}
          {openS ? <>
            <div className="hs__chips" role="group" aria-label="Other situations">
              <Button size="condensed" onClick={() => setOpenSit(null)}><Button.Prefix><ChevronLeftIcon /></Button.Prefix>All areas</Button><b className="hs__chipsarea">{shortName(openRow?.name ?? "")}</b>
              {openList.map((x) => { const j = sits.indexOf(x); return <span key={x.id} onMouseEnter={() => setHov(x.id)} onMouseLeave={() => setHov(null)}><Tooltip text={`${x.label} · ${x.title}`}>
                <Button size="condensed" variant={x.id === openS.id ? "accent" : "default"} color={x.id === openS.id ? "primary" : "neutral"} aria-pressed={x.id === openS.id} onClick={() => setOpenSit(x.id)}>
                {x.id === openS.id ? <Button.Prefix><span className="hs__sitdot" style={{ background: SIT_COLORS[(j) % SIT_COLORS.length] }} /></Button.Prefix> : null}{x.label}</Button></Tooltip></span>; })}
            </div>
            {openS ? (() => { const s = openS, i = sits.indexOf(s), { t, why } = tplFor(s), st = props.invStatus(sitLabel(s)), ans = answerOf(s), isOpen = true;
            return <div className="hs__sitpanel" style={{ borderLeftColor: SIT_COLORS[(i) % SIT_COLORS.length] }}>
              <div className="hs__sitpanelhd"><span className="hs__sitdot" style={{ background: SIT_COLORS[(i) % SIT_COLORS.length] }} /><span className="hs__sittype">{s.label}</span><b>{s.title}</b>
                <span className="pc-muted pc-num">{ONGOING.has(s.type) ? `since ${when(s.from)}` : `${span(s.from, s.to)}`}</span>
                <span className="hs__sitnav">
                  <Button size="condensed" disabled={openList.indexOf(s) <= 0} onClick={() => setOpenSit(openList[openList.indexOf(s) - 1].id)}><Button.Prefix><ChevronLeftIcon /></Button.Prefix>Previous</Button>
                  <Button size="condensed" disabled={openList.indexOf(s) >= openList.length - 1} onClick={() => setOpenSit(openList[openList.indexOf(s) + 1].id)}>Next<Button.Suffix><ChevronRightIcon /></Button.Suffix></Button>
                  <Button size="condensed" aria-label="Close" title="Back to all situations" onClick={() => setOpenSit(null)}><Button.Prefix><XmarkIcon /></Button.Prefix></Button></span></div>
              {isOpen ? <div className="hs__sitdet">
                  <div className="hs__sitwhy">{s.why.map((w) => <span key={w} className="pc-num">{w}</span>)}</div>
                  <div className="pc-muted hs__sitps">{PER_OCC.has(s.type) ? `Sends the latest ${s.units.length} occurrences` : [...s.units.reduce((m, u) => m.set(plain(u.name), (m.get(plain(u.name)) ?? 0) + 1), new Map<string, number>())].map(([nm, c]) => (c > 1 ? `${nm} ×${c}` : nm)).join(" · ")}{s.more ? ` · +${s.more} more` : ""}</div>
                  {isSec(s) ? <div className="hs__sitq pc-muted">{APP[s.type]!.say}</div>
                    : fromSignals(s) ? <div className="hs__sitq"><span className="pc-muted">Question · no problem was opened for these signals</span><br />{`What do these ${s.label.toLowerCase()} signals mean, what is causing them, and could they turn into a problem?`}</div>
                    : <div className="hs__sitq"><span className="pc-muted">Question · {why}</span><br />{s.q ?? t.question(Math.max(1, s.units.length))}</div>}
                  {/* Strato: one main action, one secondary, the rest under "More actions"; verb-first, sentence case */}
                  <div className="hs__sitact">
                    {ans ? <Button size="condensed" variant="emphasized" color="primary" onClick={() => props.onOpenRun(ans.e8)}>Open investigation</Button>
                      : isSec(s) ? <Button size="condensed" variant="emphasized" color="primary" onClick={() => askSit(s)}>{APP[s.type]!.label}</Button>
                      : <Button size="condensed" variant="emphasized" color="primary" disabled={!!st} onClick={() => askSit(s)}>{st === "running" ? "Running…" : st === "queued" ? "Queued" : props.slotsFull ? "Add to queue" : "Ask the SRE Agent"}</Button>}
                    
                    {!isSec(s) && (ans || !fromSignals(s)) ? <Menu>
                      <Menu.Trigger><Button size="condensed" aria-label="More actions">More actions<Button.Suffix><ChevronDownIcon /></Button.Suffix></Button></Menu.Trigger>
                      <Menu.Content>
                        {ans && !fromSignals(s) ? <Menu.Item onSelect={() => adjustSit(s)}>Ask again with changes…</Menu.Item> : null}
                        {!ans && !fromSignals(s) ? <Menu.Item onSelect={() => adjustSit(s)}>Change question or problems…</Menu.Item> : null}
                        {fromSignals(s) ? null : <Menu.Item onSelect={() => showSitTable(s)}>Show problems in table</Menu.Item>}
                        {fromSignals(s) ? null : <Menu.Item onSelect={() => { const u = s.units[0]; if (u) void loadProblemRecord(u.latest.id).then((r) => askAssistAboutProblem(r ?? { display_id: u.latest.id, "event.name": u.name })).catch(() => {}); }}>Ask Assist</Menu.Item>}
                      </Menu.Content>
                    </Menu> : null}
                  </div>
                </div> : null}
            </div>; })() : null}</> : null}
        </section>
        <div className="hs__left">
        {dErr ? <Paragraph className="pc-muted">Davis couldn't analyze these problems: {dErr}</Paragraph> : total === null ? <div className="pc-muted pc-loadp"><ProgressCircle size="small" aria-label="Loading" /> Asking Davis for the seasonal baseline…</div> :
          !points.some((p) => p.v) ? <Paragraph className="pc-muted">No problems {props.period} with these filters.</Paragraph> : <>
          <div className="hs__chart"><XYChart data={[]} height={260}>
            <XYChart.Legend hidden />
            <XYChart.XAxis id="x" type="time" position="bottom" />
            <XYChart.YAxis id="y" type="numerical" position="left" label={`Problems per ${bucketLabel(bucket)}`} />
            {band.length ? <XYChart.AreaSeries data={band} xAxisId="x" yAxisId="y" x0Accessor="x" x1Accessor="x1" y0Accessor="low" y1Accessor="high" seriesIdAccessor="sid" nameAccessor="sname" color="rgba(138,147,163,0.22)" pointsDisplay="never" /> : null}
            {sits.map((s, i) => ONGOING.has(s.type) || active !== s.id ? null : <XYChart.AreaSeries key={s.id} data={Array.from({ length: Math.max(1, Math.round((s.to - s.from) / bucket)) }, (_, j) => s.from + j * bucket).map((t) => ({ x: new Date(t), x1: new Date(t + bucket), low: 0, high: yMax, sid: s.id, sname: `${s.label} · ${s.title}` }))} xAxisId="x" yAxisId="y" x0Accessor="x" x1Accessor="x1" y0Accessor="low" y1Accessor="high" seriesIdAccessor="sid" nameAccessor="sname" color={rgba(SIT_COLORS[(i) % SIT_COLORS.length], active === s.id ? 0.12 : active ? 0.08 : 0.28)} pointsDisplay="never" />)}
            {actBands.length ? <XYChart.AreaSeries key="act" data={actBands} xAxisId="x" yAxisId="y" x0Accessor="x" x1Accessor="x1" y0Accessor="low" y1Accessor="high" seriesIdAccessor="sid" nameAccessor="sname" color={rgba(actC, 0.42)} pointsDisplay="never" /> : null}
            {winCol.length ? <XYChart.AreaSeries data={winCol} xAxisId="x" yAxisId="y" x0Accessor="x" x1Accessor="x1" y0Accessor="low" y1Accessor="high" seriesIdAccessor="sid" nameAccessor="sname" color="rgba(76,155,232,0.45)" pointsDisplay="never" /> : null}
            {dots.map((d) => <XYChart.DotSeries key={d.l} name={LEVEL[d.l].name} color={LEVEL[d.l].color} data={d.data} xAxisId="x" yAxisId="y" x0Accessor="x" y0Accessor="y" actions={dotActions} />)}
            {actDots.length ? <XYChart.DotSeries name={`${actS?.label} · a problem starts`} color={actC} shape="diamond" data={actDots} xAxisId="x" yAxisId="y" x0Accessor="x" y0Accessor="y" actions={dotActions} /> : null}
            {selDots.length ? <XYChart.DotSeries name={`Selected problems · ${sel.size}`} color={SEL_COLOR} shape="square" data={selDots} xAxisId="x" yAxisId="y" x0Accessor="x" y0Accessor="y" actions={dotActions} /> : null}
            <XYChart.Select actions={selectionActions} />
            {props.answers.length ? <XYChart.Annotations xAxisId="x" data={[...props.answers.filter((a) => a.at >= from && a.at < to + 864e5).map((a) => ({ id: `ans|${a.e8}`, start: new Date(a.at), end: new Date(a.at + bucket / 3), track: "Answers", ref: `ans|${a.e8}`, title: "", description: `SRE Agent answer · ${a.word} · ${a.title}`, color: TRUST_COLOR[a.level] }))]}
              annotationsActions={(d) => { const id = String((d as any)?.ref ?? d?.id ?? ""); // the chart drops a marker's id before calling this, so it travels as ref
                if (id.startsWith("ans|")) return <ChartSeriesAction>
                  <ChartSeriesAction.Item onSelect={() => props.onOpenRun(id.slice(4))}>Open the investigation</ChartSeriesAction.Item>
                  <ChartSeriesAction.Item onSelect={() => props.onOpenRun(id.slice(4), "reasoning")}>Open the reasoning</ChartSeriesAction.Item>
                </ChartSeriesAction> as any;
                const s = sits.find((x) => x.id === id); if (!s) return undefined; const ans = answerOf(s);
                if (ans) return <ChartSeriesAction><ChartSeriesAction.Item onSelect={() => props.onOpenRun(ans.e8)}>{`Open the investigation · ${ans.word}`}</ChartSeriesAction.Item>
                  <ChartSeriesAction.Item onSelect={() => adjustSit(s)}>Ask again, adjusted…</ChartSeriesAction.Item></ChartSeriesAction> as any;
                if (isSec(s)) return <ChartSeriesAction><ChartSeriesAction.Item onSelect={() => askSit(s)}>{APP[s.type]!.label}</ChartSeriesAction.Item></ChartSeriesAction> as any;
                if (fromSignals(s)) return <ChartSeriesAction><ChartSeriesAction.Item onSelect={() => askSit(s)}>Ask the SRE Agent</ChartSeriesAction.Item></ChartSeriesAction> as any;
                return <ChartSeriesAction>
                  <ChartSeriesAction.Item onSelect={() => askSit(s)}>{`Ask the SRE Agent · ${tplFor(s).t.label}`}</ChartSeriesAction.Item>
                  <ChartSeriesAction.Item onSelect={() => adjustSit(s)}>Adjust the question or problems…</ChartSeriesAction.Item>
                  <ChartSeriesAction.Item onSelect={() => showSitTable(s)}>Select its problems below</ChartSeriesAction.Item>
                </ChartSeriesAction> as any; }}>
              <XYChartAnnotations.Track trackIdAccessor="track" labelAccessor="track" />
              <XYChartAnnotations.Marker startAccessor="start" endAccessor="end" trackByAccessor="track" titleAccessor="title" descriptionAccessor="description" colorAccessor="color" symbolColorAccessor="color" />
            </XYChart.Annotations> : null}
          </XYChart></div>
          <div className="hs__legend" aria-label="Legend">
            <span><i className="hs__lg hs__lg--band" />Usual range (Davis)</span>
            {(Object.keys(LEVEL) as Lv[]).map((l) => <span key={l}><i className="hs__lg" style={{ background: LEVEL[l].color }} />{LEVEL[l].name}</span>)}
            <span><i className="hs__lg hs__lg--sit" />Chosen situation · ◆ where its problems start</span>
            <span><i className="hs__lg" style={{ background: TRUST_COLOR.good }} />Answer confirmed by data</span>
            <span><i className="hs__lg" style={{ background: TRUST_COLOR.warn }} />Partly confirmed</span>
          </div></>}
        {total && points.some((p) => p.v) && !band.length ? <Paragraph className="pc-muted hs__note">Davis returned no baseline for this selection: too few problems per {bucketLabel(bucket)} to learn a pattern.</Paragraph> : null}
        </div>

        </div>
        <Paragraph className="pc-muted hs__note">Usual range and New behavior by Davis seasonal baseline anomaly detection, the model custom anomaly detectors use. Tolerance {tol}{tol === DAVIS_DEFAULT_TOLERANCE ? " is the Davis default" : `; the Davis default is ${DAVIS_DEFAULT_TOLERANCE}`}.</Paragraph>
      </>}
      {ctx ? <ContextModal show title={ctx.title} incidents={ctx.xs} picks={ctx.picks} focusSupported={focusSupported} initialTemplate={ctx.tpl} onDismiss={() => setCtx(null)}
        onSend={(ids, t) => { setCtx(null); setSel(new Map()); const label = jointLabel([...ids, t.id], t.mode === "situation" ? "S" : "J"); keep(sitRef.current, label, ids); sitRef.current = null; props.onInvestigate({ problems: ids, label, ...(t.mode === "situation" ? { mode: "situation" as const } : {}), ...(t.focus ? { focus: t.focus } : {}) }); }} /> : null}
    </section>
  );
}

/** A filter option: label, how many problems it would leave, and for areas a bar with their share. Zero reads as "none left". */
function Opt({ label, n, share }: { label: string; n: number; share?: number }) {
  return <span className={`hs__opt ${n ? "" : "hs__opt--zero"}`}>
    <span className="hs__optl">{label}</span>
    {share != null ? <span className="hs__optbar"><ProgressBar density="condensed" value={Math.max(2, Math.round(share * 100))} aria-label={`${label} share`} /></span> : null}
    <span className="hs__optn pc-num">{n ? n.toLocaleString("en-US") : "0"}{share != null && n ? ` · ${Math.round(share * 100)}%` : ""}</span>
  </span>;
}

const SLO_HEALTH = { SUCCESS: "success", WARNING: "warning", FAILURE: "critical", ERROR: "neutral" } as const;
/** One line per SLO: the platform's value, target and error budget, and the areas that cost it most. */
function SloLine(p: { slos: SloView[]; slo: SloView; pick: (id: string) => void; sortBy: () => void }) {
  const s = p.slo, top = s.areas.slice(0, 3), pod = s.causes.find((c) => c.key === "pods_sli");
  return <div className="hs__slo">
    <div className="hs__sloln">
      <span className="pc-muted">SLO</span>
      {p.slos.length > 1 ? <Select value={s.id} onChange={(v) => v && p.pick(String(v))} aria-label="SLO"><Select.Trigger width="260px" /><Select.Content width="max-content">
        {p.slos.map((x) => <Select.Option key={x.id} value={x.id}>{x.name}</Select.Option>)}</Select.Content></Select> : <b>{s.name}</b>}
      <Chip size="condensed" color={SLO_HEALTH[s.status]}>{SLO_WORD[s.status]}</Chip>
      {s.value != null ? <span className="pc-num"><b>{pct(s.value)}%</b> of {s.target}% target · error budget {s.budget != null ? `${s.budget < 0 ? "−" : ""}${pct(Math.abs(s.budget))} pt` : "—"} · last {s.span}
        {s.recent ? <> · last 24 h <b>{pct(s.recent.value)}%</b> <span className="pc-muted">{s.recent.value > s.value ? "↑ better than the period" : s.recent.value < s.value ? "↓ worse than the period" : "same as the period"}</span></> : null}</span>
        : <span className="pc-muted">{s.message ?? "The platform could not evaluate it"}</span>}
      {s.reconciled && top.length ? <Button size="condensed" onClick={p.sortBy}>Sort by SLO budget</Button> : null}
    </div>
    {s.reconciled ? <div className="hs__sloln pc-muted">
      {s.causes.length ? <Tooltip text="Each lost point is charged to the first part of the SLO's indicator that missed, in the SLO's own order. The parts add up to the loss."><span className="pc-tip">Why it is lost</span></Tooltip> : null}
      {s.causes.length ? <span className="pc-num">{s.causes.map((c, i) => <React.Fragment key={c.key}>{i ? " · " : ""}{c.label} <b>{pct(c.cost)} pt</b></React.Fragment>)}</span> : null}
      {top.length ? <span>· most of it in {top.map((a, i) => <React.Fragment key={a.area}>{i ? ", " : ""}<b className="pc-num">{a.area.length > 32 ? `${a.area.slice(0, 31)}…` : a.area} {pct(a.cost)} pt</b></React.Fragment>)}</span> : null}
      {s.listed > s.services ? <Tooltip text={`The indicator gives no value for ${s.listed - s.services} of the ${s.listed} services it lists, so they do not count toward this SLO`}><span className="pc-tip">· counts {s.services} of {s.listed} services</span></Tooltip> : null}
    </div> : s.value != null && s.services ? <div className="hs__sloln pc-muted"><Tooltip text="The per-service split did not add up to the platform's value, so no area is charged"><span className="pc-tip">No area split for this SLO</span></Tooltip></div> : null}
    {s.review ? <details className="hs__slorev"><summary className="pc-muted">How this SLO measures</summary><ul>
      <li>Each service counts the same, whatever its traffic: the platform value is the plain mean of {s.services} services.</li>
      {s.review.excluded ? <li>{s.review.excluded} of the {s.review.listed} services the indicator lists get no value, so they do not count.</li> : null}
      {s.review.allOrNothing && s.review.slot ? <li>Each {s.review.slot} scores either 0 or 100: a single miss loses the whole {s.review.slot}.</li> : null}
      {s.review.neverMissed.length ? <li>Never missed in the last {s.span}: {s.review.neverMissed.join(", ")}.</li> : null}
      <li>Read from the customer's own SLO definition and its evaluation; nothing is changed.</li>
    </ul></details> : null}
    {pod && pod.cost >= 0.01 ? <div className="hs__sloln hs__slonote">{pct(pod.cost)} pt are hours where Kubernetes reported no running pod while the service answered requests: check that its cluster is still monitored.</div> : null}
  </div>;
}
