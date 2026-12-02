import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@dynatrace/strato-components/buttons";
import { Accordion, Chip } from "@dynatrace/strato-components/content";
import { Checkbox } from "@dynatrace/strato-components/forms";
import { Link } from "@dynatrace/strato-components/typography";
import { Tooltip } from "@dynatrace/strato-components/overlays";
import { CheckmarkIcon, ChevronRightIcon, CircleIcon, ColumnsIcon, CriticalIcon, FitContentIcon, ListIcon, MaximizeIcon, MinimizeIcon, MinusIcon, PlayIcon, StopIcon, PendingIcon, PlusIcon, SuccessIcon, WarningIcon, XmarkIcon } from "@dynatrace/strato-icons";

/**
 * The canvas writes its tab bodies as HTML. This draws the Strato component for each of its controls
 * (buttons, links, status chips, checkboxes) right before it, hides the original, and forwards clicks to it,
 * so the canvas keeps all its own wiring and the user sees and uses Strato.
 */
type Kind = "button" | "icon" | "link" | "chip" | "check" | "glyph" | "details";
type Entry = { id: number; el: HTMLElement; host: HTMLElement; kind: Kind };

const SEL: [string, Kind][] = [
  ["button.btn", "button"], ["button.icobtn", "icon"], ["a.lnk", "link"], ["button.sp__more", "link"], ["a[data-tab-go]", "link"],
  ["span.st", "chip"], ["span.pill", "chip"], ["span.r-pill", "chip"], [".selbadge", "chip"], ["span.src", "chip"],
  ["input[type=checkbox]", "check"], ["details", "details"],
];
const ICONS: Record<string, React.ReactNode> = { "+": <PlusIcon />, "−": <MinusIcon />, "⤢": <FitContentIcon />, "✕": <XmarkIcon />, "⫼": <ColumnsIcon />, "☰": <ListIcon />, "⇱": <MaximizeIcon />, "⇲": <MinimizeIcon />, "▶": <PlayIcon />, "■": <StopIcon /> };

/** Status marks written as text in the canvas, drawn as the Strato icon for the same meaning. */
const GLYPH: Record<string, React.ReactNode> = { "✓": <CheckmarkIcon />, "●": <SuccessIcon />, "◐": <CheckmarkIcon />, "○": <PendingIcon />, "▲": <WarningIcon />, "◆": <CriticalIcon />, "▸": <ChevronRightIcon />, "✕": <XmarkIcon />, "–": <CircleIcon /> };
/** inside an accordion the canvas content is ours again: convert it like the rest */
const chipColor = (el: HTMLElement): "success" | "warning" | "critical" | "neutral" | "primary" => {
  const c = el.className;
  if (/st--good|pill--healthy/.test(c)) return "success";
  if (/st--warn|pill--warning/.test(c)) return "warning";
  if (/st--bad|pill--critical/.test(c)) return "critical";
  if (/selbadge|src--platform/.test(c)) return "primary";
  return "neutral";
};
let seq = 0;
/** The control's own words, without what Strato drew inside it. */
const ownText = (el: HTMLElement) => { const c = el.cloneNode(true) as HTMLElement; c.querySelectorAll(".hy").forEach((h) => h.remove()); return (c.textContent ?? "").replace(/\s+/g, " ").trim(); };

function Item({ e }: { e: Entry }) {
  const [, redraw] = useState(0);
  const el = e.el, text = ownText(el), tip = el.getAttribute("title") || "";
  const click = (ev?: React.SyntheticEvent) => { ev?.preventDefault(); el.click(); };
  let node: React.ReactNode = null;
  if (e.kind === "button") {
    const c = el.className, dis = (el as HTMLButtonElement).disabled;
    node = <Button size={/btn--sm/.test(c) ? "condensed" : "default"} variant={/btn--primary/.test(c) ? "emphasized" : "default"} color={/btn--primary/.test(c) ? "primary" : "neutral"} disabled={dis} onClick={click}>{text}</Button>;
  } else if (e.kind === "icon") {
    node = <Button size="condensed" aria-label={el.getAttribute("aria-label") ?? text} onClick={click}><Button.Prefix>{ICONS[text] ?? text}</Button.Prefix></Button>;
  } else if (e.kind === "link") {
    node = <Link href="?" onClick={click}>{text.replace(/\s*›$/, "")}</Link>;
  } else if (e.kind === "chip") {
    node = <Chip size="condensed" color={chipColor(el)}>{text}</Chip>;
  } else if (e.kind === "details") {
    // a native disclosure drawn as a Strato Accordion; its content nodes move into it, so the canvas' own wiring keeps working
    const d = el as HTMLDetailsElement, label = (d.querySelector(":scope > summary")?.textContent ?? "Details").trim();
    const adopt = (box: HTMLDivElement | null) => { if (!box || box.childNodes.length) return;
      for (const n of [...d.childNodes]) if (!(n instanceof HTMLElement && n.tagName === "SUMMARY")) box.appendChild(n); };
    node = <Accordion defaultExpanded={d.open ? `d${e.id}` : undefined} showDividers={false} size="condensed"><Accordion.Section id={`d${e.id}`} keepMounted>
      <Accordion.SectionLabel>{label}</Accordion.SectionLabel>
      <Accordion.SectionContent><div className="hy__acc" ref={adopt} /></Accordion.SectionContent></Accordion.Section></Accordion>;
  } else if (e.kind === "glyph") {
    node = <span className="hy__glyph" aria-hidden>{GLYPH[text]}</span>;
  } else {
    const i = el as HTMLInputElement;
    node = <Checkbox name={i.name || `c${e.id}`} value={i.checked} disabled={i.disabled} onChange={() => { i.click(); redraw((n) => n + 1); }}>{""}</Checkbox>;
  }
  return createPortal(tip ? <Tooltip text={tip}><span className="hy__tip">{node}</span></Tooltip> : node, e.host);
}

export function StratoHydrate({ root }: { root: HTMLElement | null }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!root) return;
    let list: Entry[] = [], raf = 0;
    const scan = () => {
      raf = 0;
      const alive = list.filter((x) => x.el.isConnected && x.host.isConnected);
      for (const x of list) if (!alive.includes(x) && x.host.isConnected) x.host.remove();
      const add: Entry[] = [];
      for (const [sel, kind] of SEL) root.querySelectorAll<HTMLElement>(sel).forEach((el) => {
        if (el.dataset.hy || (el.closest(".pc-strato") && !el.closest(".hy__acc")) || el.closest("svg") || el.parentElement?.closest("[data-hy]")) return;
        el.dataset.hy = "1"; const host = document.createElement("span"); host.className = "pc-strato hy";
        el.parentNode?.insertBefore(host, el); el.classList.add("hy__src");
        add.push({ id: ++seq, el, host, kind });
      });
      // text marks: a leaf element whose whole text is one status glyph
      root.querySelectorAll<HTMLElement>("span, i, b, em").forEach((el) => {
        if (el.dataset.hy || el.children.length || (el.closest(".pc-strato") && !el.closest(".hy__acc")) || el.closest("svg") || el.parentElement?.closest("[data-hy]")) return;
        const t = (el.textContent ?? "").trim(); if (!(t in GLYPH)) return;
        el.dataset.hy = "1"; const host = document.createElement("span"); host.className = "pc-strato hy";
        el.parentNode?.insertBefore(host, el); el.classList.add("hy__src"); add.push({ id: ++seq, el, host, kind: "glyph" });
      });
      list = [...alive, ...add];
      setEntries(list); setTick((t) => t + 1);
    };
    const mo = new MutationObserver((ms) => {
      // ignore what Strato itself draws in the hosts
      // a change Strato made in its own host is ignored; canvas content moved into an accordion still counts
      const own = (m: MutationRecord) => { const t = (m.target as HTMLElement).closest ? (m.target as HTMLElement) : m.target.parentElement;
        const h = t?.closest(".hy"), acc = t?.closest(".hy__acc"); return !!h && (!acc || acc.contains(h)); };
      if (ms.every(own)) return;
      if (!raf) raf = requestAnimationFrame(scan);
    });
    mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true, attributeFilter: ["disabled", "class", "title", "checked"] });
    scan();
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [root]);
  return <>{entries.map((e) => <Item key={e.id} e={e} />)}</>;
}
