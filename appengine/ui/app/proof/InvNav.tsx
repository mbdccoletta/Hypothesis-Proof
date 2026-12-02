import React, { useEffect, useState } from "react";
import { ConfIcon } from "../icons";
import { Breadcrumbs, Tabs, Tab } from "@dynatrace/strato-components/navigation";
import { Select } from "@dynatrace/strato-components/forms";
import { Text, Heading, Link } from "@dynatrace/strato-components/typography";
import { Chip } from "@dynatrace/strato-components/content";
import { Tooltip } from "@dynatrace/strato-components/overlays";
import { Button } from "@dynatrace/strato-components/buttons";
import { Flex } from "@dynatrace/strato-components/layouts";
import { CheckmarkIcon, FlowIcon, HelpIcon, InformationIcon, RepairIcon } from "@dynatrace/strato-icons";

/** One icon per tab, so each part of the investigation is recognised at a glance. */
const TAB_ICON: Record<string, React.ReactNode> = { question: <HelpIcon />, answer: <CheckmarkIcon />, reasoning: <FlowIcon />, fix: <RepairIcon /> };

export type NavData = { id: string; name: string; runs: { value: string; label: string }[]; selected: string; when: string; back: () => void; pick: (v: string) => void };
type Origin = { kind: string; label?: string; title?: string; from: string; to: string; go: () => void } | null;
export type HeadData = NavData & {
  trust: { level: "good" | "warn" | "bad"; word: string; reason: string };
  title: string; question: string;
  tabs: { key: string; label: string; n?: number }[]; tab: string; goTab: (k: string) => void;
  onCheck?: () => void; onAssist?: () => void; onRerun?: () => void;
  rerunReasons?: () => Promise<string[]>; origin?: () => Promise<Origin>;
};

const CHIP = { good: "success", warn: "warning", bad: "neutral" } as const;
const go = (f: () => void) => (e: React.MouseEvent) => { e.preventDefault(); f(); };

/** Where the investigation sits (Strato Breadcrumbs) and which SRE Agent run is shown. */
export function InvNav({ n }: { n: NavData }) {
  return <div className="ivnav">
    <Breadcrumbs>
      <Breadcrumbs.Item href="?view=investigations" onClick={go(n.back)}>Investigations</Breadcrumbs.Item>
      <Breadcrumbs.Item>{n.id ? `${n.id} · ` : ""}{n.name}</Breadcrumbs.Item>
    </Breadcrumbs>
    {n.runs.length > 1
      ? <Select value={n.selected} onChange={(v) => v && v !== n.selected && n.pick(String(v))} aria-label="SRE Agent run">
          <Select.Content width="max-content">{n.runs.map((r) => <Select.Option key={r.value} value={r.value}>{r.label}</Select.Option>)}</Select.Content></Select>
      : <Text textStyle="small">Investigated {n.when}</Text>}
  </div>;
}

/** The investigation header: place, verdict, cause, actions, question and tabs, all Strato. */
export function InvHeader({ h }: { h: HeadData }) {
  const [why, setWhy] = useState<string[]>([]);
  const [from, setFrom] = useState<Origin>(null);
  useEffect(() => { let on = true; setWhy([]); setFrom(null);
    h.rerunReasons?.().then((r) => on && setWhy(r ?? []), () => {});
    h.origin?.().then((o) => on && setFrom(o), () => {});
    return () => { on = false; }; }, [h]);
  const idx = Math.max(0, h.tabs.findIndex((t) => t.key === h.tab));
  return <div className="ivhs">
    <InvNav n={h} />
    <Flex alignItems="flex-start" justifyContent="space-between" gap={12}>
      <Flex flexDirection="column" gap={4} style={{ minWidth: 0 }}>
        <Tooltip text={h.trust.reason}><span className="ivhs__chip"><Chip size="condensed" color={CHIP[h.trust.level]}><Chip.Prefix><ConfIcon level={h.trust.level} /></Chip.Prefix>{h.trust.word}</Chip></span></Tooltip>
        <Heading level={1} className="ivhs__title">{h.title}</Heading>
      </Flex>
      <Flex gap={8} alignItems="center" flexWrap="wrap" justifyContent="flex-end" style={{ flex: "none" }}>
        {h.onCheck ? <Button onClick={h.onCheck}>Check fix</Button> : null}
        {h.onRerun && why.length ? <Tooltip text={`New since this run: ${why.join("; ")}`}><Button onClick={h.onRerun}>Investigate again</Button></Tooltip> : null}
        {h.onAssist ? <Button onClick={h.onAssist}>Ask Assist</Button> : null}
      </Flex>
    </Flex>
    {from ? <Text textStyle="small" className="ivhs__line"><span className="ivhs__lbl">From</span> <b>{from.kind}</b>{from.label && from.label !== from.kind ? ` · ${from.label}` : ""}{from.title ? ` · ${from.title}` : ""} <span className="ivhs__muted">{from.from} – {from.to}</span> <Link href="?" onClick={go(from.go)}>On the Overview</Link></Text> : null}
    <Text textStyle="small" className="ivhs__line"><span className="ivhs__lbl">Question</span> {h.question} {h.tab !== "question" ? <Link href="?" onClick={go(() => h.goTab("question"))}>Details</Link> : null}</Text>
    <div className="ivhs__tabs"><Tabs selectedIndex={idx} onChange={(i) => h.goTab(h.tabs[i].key)}>
      {h.tabs.map((t) => <Tab key={t.key} title={t.n != null ? `${t.label} (${t.n})` : t.label} prefixIcon={TAB_ICON[t.key]}><></></Tab>)}
    </Tabs></div>
  </div>;
}
