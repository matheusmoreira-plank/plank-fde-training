import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";
import { PRIORITIES, TEAMS } from "@/lib/request-model";

// The components a generated page may use, and the one action it may run.
// The model reads each description to choose a component and each schema to
// fill its props, and the page renders nothing else: no HTML, no scripts.
// Props are nullable rather than optional, so the model sends every prop,
// with null where there is nothing to say.

const tone = z.enum(["neutral", "info", "success", "warning", "danger"]);
const point = z.object({ label: z.string(), value: z.number() });
const option = z.object({ value: z.string(), label: z.string() });

export const catalog = defineCatalog(schema, {
  components: {
    Page: {
      props: z.object({
        title: z.string(),
        description: z.string().nullable(),
      }),
      slots: ["default"],
      description:
        "The whole page, with its title. Use it once, as the root, and put every other element inside it.",
    },
    Stack: {
      props: z.object({
        direction: z.enum(["vertical", "horizontal"]).nullable(),
        gap: z.enum(["sm", "md", "lg"]).nullable(),
      }),
      slots: ["default"],
      description:
        "Lays its children out in a column (the default) or a row. Use it to group sections or to put a few small elements side by side.",
    },
    Grid: {
      props: z.object({
        columns: z.number().int().min(2).max(4),
      }),
      slots: ["default"],
      description:
        "Lays its children out in 2 to 4 equal columns, stacked on a phone. Use it for a row of metrics or for cards of the same kind.",
    },
    Card: {
      props: z.object({
        title: z.string().nullable(),
        description: z.string().nullable(),
      }),
      slots: ["default"],
      description:
        "A bordered panel with an optional title. Use it to frame one chart, table, timeline or form.",
    },
    Heading: {
      props: z.object({
        text: z.string(),
        level: z.enum(["section", "subsection"]).nullable(),
      }),
      description:
        "A heading that names a section of the page. The page's own title belongs on Page, not here.",
    },
    Text: {
      props: z.object({
        text: z.string(),
        tone: z.enum(["default", "muted"]).nullable(),
      }),
      description:
        "A paragraph of plain text. Use muted for a note or an explanation under a chart.",
    },
    Metric: {
      props: z.object({
        label: z.string(),
        value: z.union([z.string(), z.number()]),
        detail: z.string().nullable(),
      }),
      description:
        'One key number with its label, such as "Open requests" and 17, or "Budget" and "$1,240". Use detail for context such as "of 42 in total". Put several in a Grid.',
    },
    Progress: {
      props: z.object({
        label: z.string(),
        value: z.number().min(0).max(100),
        detail: z.string().nullable(),
      }),
      description:
        "A bar filled to a percentage, from 0 to 100, with its label. Use it for a share of a whole, such as the requests that are done.",
    },
    Badge: {
      props: z.object({
        label: z.string(),
        tone,
      }),
      description:
        "A short label in a colored pill, such as a status or a priority. Use danger for urgent or failed, warning for at risk, success for done.",
    },
    Alert: {
      props: z.object({
        title: z.string(),
        message: z.string().nullable(),
        tone,
      }),
      description:
        "A highlighted notice. Use it for something that needs attention, such as urgent requests waiting, or for the outcome of a submitted form.",
    },
    Table: {
      props: z.object({
        caption: z.string().nullable(),
        columns: z.array(z.object({ key: z.string(), label: z.string() })),
        rows: z.array(
          z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
        ),
      }),
      description:
        "Rows of records under named columns. Each row maps a column's key to its value. Use it for lists of requests or any data read row by row. A column of numbers is aligned right.",
    },
    BarChart: {
      props: z.object({
        title: z.string().nullable(),
        bars: z.array(point),
        unit: z.string().nullable(),
      }),
      description:
        "Compares amounts across categories, such as requests by team. Use it when there are 2 to 12 categories.",
    },
    LineChart: {
      props: z.object({
        title: z.string().nullable(),
        points: z.array(point),
        unit: z.string().nullable(),
      }),
      description:
        "Shows how an amount changes over ordered steps, such as requests filed per day. Give the points in order, oldest first.",
    },
    PieChart: {
      props: z.object({
        title: z.string().nullable(),
        slices: z.array(point),
      }),
      description:
        "Shows how a whole splits into parts, such as requests by status. Use it for 2 to 6 parts; use a BarChart for more.",
    },
    Timeline: {
      props: z.object({
        items: z.array(
          z.object({
            date: z.string(),
            title: z.string(),
            // Fields inside a list may be left out as well as null: the
            // model drops them even when told not to.
            detail: z.string().nullish(),
            tone: tone.nullish(),
          }),
        ),
      }),
      description:
        "Events in time order, newest first, each with a date, a title and an optional detail. Use it for the latest requests or a history.",
    },
    Tabs: {
      props: z.object({
        tabs: z.array(option),
        value: z.string().nullable(),
      }),
      slots: ["default"],
      description:
        'Switches between sections of the page. Bind value to a state path with $bindState and set that path\'s first tab in state; give each child section a visible condition such as { "$state": "/tab", "eq": "teams" }.',
    },
    Form: {
      props: z.object({
        title: z.string().nullable(),
        description: z.string().nullable(),
      }),
      slots: ["default"],
      description:
        "Groups the fields of a form and its Button. Bind each field's value to a path under one state object, such as /form/title, and set those paths in state.",
    },
    Input: {
      props: z.object({
        label: z.string(),
        value: z.string().nullable(),
        placeholder: z.string().nullable(),
      }),
      description:
        "A one-line text field, such as a request's title. Bind value with $bindState.",
    },
    Textarea: {
      props: z.object({
        label: z.string(),
        value: z.string().nullable(),
        placeholder: z.string().nullable(),
      }),
      description:
        "A text field of several lines, such as a request's details. Bind value with $bindState.",
    },
    Select: {
      props: z.object({
        label: z.string(),
        value: z.string().nullable(),
        options: z.array(option),
      }),
      description:
        "A choice of one option from a list, such as a team or a priority. Bind value with $bindState.",
    },
    Checkbox: {
      props: z.object({
        label: z.string(),
        checked: z.boolean().nullable(),
      }),
      description:
        "A yes-or-no choice. Bind checked with $bindState, and use it with a visible condition to show fields that only apply when it's checked.",
    },
    Button: {
      props: z.object({
        label: z.string(),
        variant: z.enum(["primary", "secondary"]).nullable(),
      }),
      events: ["press"],
      description:
        "A button that runs an action when pressed, through its on.press binding, such as submit_request at the end of a form.",
    },
  },
  actions: {
    submit_request: {
      params: z.object({
        title: z.string().nullable(),
        details: z.string().nullable(),
        team: z.enum(TEAMS).nullable(),
        priority: z.enum(PRIORITIES).nullable(),
      }),
      description: `Files a WorkBot request from a form, so it appears on /requests. Pass each param as { "$state": "/form/<field>" } from the form's fields. team is one of ${TEAMS.join(", ")}, and priority is one of ${PRIORITIES.join(", ")}. The outcome is written to /submission as { status, message }, where status is "filing" while it's sent, then "filed", "invalid" or "failed", so an Alert with a visible condition on /submission/status can show /submission/message.`,
    },
  },
});

export type Catalog = typeof catalog;
