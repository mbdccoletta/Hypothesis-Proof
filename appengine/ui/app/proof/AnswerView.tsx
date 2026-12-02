import React from "react";
import { Accordion, Markdown } from "@dynatrace/strato-components/content";
import { Heading } from "@dynatrace/strato-components/typography";

export type AnswerData = { why: string; narrative: string; fold?: boolean };

/** The SRE Agent's own answer, as it wrote it: why it chose the cause, then its full narrative. */
export function AnswerView({ a }: { a: AnswerData }) {
  return <div className="ansv">
    {a.why ? <section><Heading level={5}>Why this cause</Heading><Markdown>{a.why}</Markdown></section> : null}
    {a.narrative && a.fold
      ? <Accordion><Accordion.Section id="full"><Accordion.SectionLabel>Root cause analysis by the SRE Agent</Accordion.SectionLabel><Accordion.SectionContent><Markdown>{a.narrative}</Markdown></Accordion.SectionContent></Accordion.Section></Accordion>
      : a.narrative ? <section><Heading level={5}>Root cause analysis</Heading><Markdown>{a.narrative}</Markdown></section> : null}
    {!a.why && !a.narrative ? <p>The SRE Agent wrote no root cause analysis in this run.</p> : null}
  </div>;
}
