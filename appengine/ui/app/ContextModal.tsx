import React, { useEffect, useMemo, useState } from "react";
import { Modal } from "@dynatrace/strato-components/overlays";
import { Flex } from "@dynatrace/strato-components/layouts";
import { Button } from "@dynatrace/strato-components/buttons";
import { RadioGroup, Radio, Checkbox } from "@dynatrace/strato-components/forms";
import { Heading, Paragraph, Text, Strong, Code } from "@dynatrace/strato-components/typography";
import { Chip } from "@dynatrace/strato-components/content";
import type { Incident } from "./incidents";
import { TEMPLATES, suggest } from "./contextTemplates";

export const MAX_PROBLEMS = 5;
/** One problem the user can include: the latest occurrence of a group, with its impact. */
export type Pick = { id: string; name: string; entity: string; users: number; ents: number; open: boolean; occurrences: number };

/** Choose what to ask the SRE Agent about a selection of problems: a context template and up to 5 problems, with the question shown before sending. */
export function ContextModal(props: {
  show: boolean; title: string; incidents: Incident[]; picks: Pick[]; focusSupported: boolean; initialTemplate?: string;
  onDismiss: () => void; onSend: (ids: string[], template: { mode: "situation" | "joint"; focus?: string; id: string }) => void;
}) {
  const sug = useMemo(() => suggest(props.incidents), [props.incidents]);
  const [tpl, setTpl] = useState(sug.id);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  useEffect(() => { if (props.show) { const want = props.initialTemplate ?? sug.id; setTpl(props.focusSupported || !TEMPLATES.find((t) => t.id === want)?.focus ? want : "situation");
    setChosen(new Set(props.picks.slice(0, MAX_PROBLEMS).map((p) => p.id))); } }, [props.show]);
  const t = TEMPLATES.find((x) => x.id === tpl) ?? TEMPLATES[0];
  const n = chosen.size;
  const toggle = (id: string, on: boolean) => setChosen((s) => { const c = new Set(s); if (on && c.size < MAX_PROBLEMS) c.add(id); else c.delete(id); return c; });
  return (
    <Modal show={props.show} title={props.title} size="medium" onDismiss={props.onDismiss}
      footer={<Flex justifyContent="space-between" alignItems="center" width="100%">
        <Text textStyle="small">{n < 2 ? "Pick at least 2 problems" : `${n} of at most ${MAX_PROBLEMS} problems`}</Text>
        <Flex gap={8}><Button onClick={props.onDismiss}>Cancel</Button>
          <Button variant="emphasized" color="primary" disabled={n < 2} onClick={() => props.onSend([...chosen], { mode: t.mode, focus: t.focus, id: t.id })}>Send to SRE Agent</Button></Flex></Flex>}>
      <Flex flexDirection="column" gap={20}>
        <Flex flexDirection="column" gap={8}>
          <Heading level={6}>What to ask</Heading>
          <RadioGroup value={tpl} onChange={(v) => setTpl(v)}>
            {TEMPLATES.map((x) => { const off = !!x.focus && !props.focusSupported;
              return <Radio key={x.id} value={x.id} disabled={off}>
                <Flex flexDirection="column" gap={2}>
                  <Flex gap={8} alignItems="center"><Strong>{x.label}</Strong>{x.id === sug.id ? <Chip color="primary" size="condensed">Suggested · {sug.why}</Chip> : null}</Flex>
                  <Text textStyle="small">{off ? "Needs the investigation workflow 4.21 or later. " : ""}{x.desc}</Text>
                </Flex></Radio>; })}
          </RadioGroup>
        </Flex>
        <Flex flexDirection="column" gap={8}>
          <Heading level={6}>Problems to include</Heading>
          <Text textStyle="small">Highest impact first; the SRE Agent analyzes at most {MAX_PROBLEMS} together.</Text>
          {props.picks.map((p) => <Checkbox key={p.id} value={chosen.has(p.id)} disabled={!chosen.has(p.id) && n >= MAX_PROBLEMS} onChange={(v) => toggle(p.id, v)}>
            <Flex gap={8} alignItems="center" flexWrap="wrap">
              <Code>{p.id}</Code><Text>{p.name}</Text><Text textStyle="small">· {p.entity}{p.users ? ` · ${p.users.toLocaleString("en-US")} users` : ""} · {p.ents} entit{p.ents === 1 ? "y" : "ies"}{p.occurrences > 1 ? ` · ${p.occurrences} occurrences` : ""}</Text>
              {p.open ? <Chip color="critical" size="condensed">Open</Chip> : null}
            </Flex></Checkbox>)}
        </Flex>
        <Flex flexDirection="column" gap={4}>
          <Heading level={6}>Question</Heading>
          <Paragraph>{t.question(Math.max(n, 2))}</Paragraph>
        </Flex>
      </Flex>
    </Modal>
  );
}
