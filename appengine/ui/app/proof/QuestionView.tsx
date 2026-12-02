import { APP_TZ } from "../tz";
import React, { useMemo } from "react";
import { Flex, Divider } from "@dynatrace/strato-components/layouts";
import { Heading, Paragraph, Text, Strong, List, Code } from "@dynatrace/strato-components/typography";
import { Chip } from "@dynatrace/strato-components/content";
import { DataTable, type DataTableColumnDef } from "@dynatrace/strato-components/tables";

/** What the canvas knows about the request: built from the run's subject, in the wording the workflow sends to the SRE Agent. */
export type QuestionData = {
  kind: string; question: string; ask: string[]; category: string | null;
  problems: { id: string; name: string; started: string | null; open: boolean | null }[];
  answeredAt: string | null; runId: string; checked: number; total: number;
};
type Row = QuestionData["problems"][number];
const TZ = APP_TZ;
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ }) : "—");

/** The Question tab: what was asked, about which problems, what the SRE Agent was told to do, and when it answered. Strato only. */
export function QuestionView({ q }: { q: QuestionData }) {
  const columns = useMemo<DataTableColumnDef<Row>[]>(() => [
    { id: "id", header: "Problem", accessor: "id", width: 140, cell: ({ value }) => <Code>{String(value)}</Code> },
    { id: "name", header: "Name", accessor: "name", minWidth: 280 } as any,
    { id: "started", header: "Started", accessor: "started", width: 160, cell: ({ value }) => <Text>{fmt(value as string | null)}</Text> },
    { id: "status", header: "Status", accessor: "open", width: 110,
      cell: ({ value }) => (value === true ? <Chip color="critical" size="condensed">Open</Chip> : value === false ? <Chip color="neutral" size="condensed">Closed</Chip> : <Text>—</Text>) },
  ], []);
  return (
    <Flex flexDirection="column" gap={24} padding={24} style={{ maxWidth: 960, margin: "0 auto" }}>
      <Flex flexDirection="column" gap={8}>
        <Text textStyle="small-emphasized">{q.kind}</Text>
        <Heading level={3}>{q.question}</Heading>
      </Flex>
      <Divider />
      <Flex flexDirection="column" gap={8}>
        <Heading level={6}>About</Heading>
        <DataTable data={q.problems} columns={columns} fullWidth variant={{ rowDensity: "condensed" }} />
        {q.category ? <Paragraph><Text textStyle="small">Davis category: {q.category}</Text></Paragraph> : null}
      </Flex>
      <Flex flexDirection="column" gap={8}>
        <Heading level={6}>What the SRE Agent was asked to do</Heading>
        <List>{q.ask.map((a) => <Text key={a}>{a}</Text>)}</List>
      </Flex>
      <Divider />
      <Flex flexDirection="column" gap={4}>
        <Heading level={6}>Asked of</Heading>
        <Paragraph>
          <Strong>Dynatrace SRE Agent</Strong> · answered {fmt(q.answeredAt)} · run <Code>{q.runId}</Code>
        </Paragraph>
        <Paragraph><Text textStyle="small">Afterwards the platform re-ran {q.checked} of the agent's {q.total} queries against the data, without AI.</Text></Paragraph>
      </Flex>
    </Flex>
  );
}
