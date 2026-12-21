"use client";

import { createStateStore, type Spec } from "@json-render/core";
import {
  defineRegistry,
  JSONUIProvider,
  Renderer,
  useBoundProp,
  type SetState,
} from "@json-render/react";
import { cn } from "cn";
import {
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/atoms/alert";
import { Badge } from "@/components/atoms/badge";
import { Button } from "@/components/atoms/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { Checkbox } from "@/components/atoms/checkbox";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/atoms/native-select";
import { Progress } from "@/components/atoms/progress";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/atoms/tabs";
import { Textarea } from "@/components/atoms/textarea";
import { BarChart, type ChartPoint } from "@/components/molecules/bar-chart";
import { FormField } from "@/components/molecules/form-field";
import { LineChart } from "@/components/molecules/line-chart";
import { PieChart } from "@/components/molecules/pie-chart";
import {
  Timeline,
  type TimelineItem,
  type Tone,
} from "@/components/molecules/timeline";
import { catalog } from "@/lib/catalog";
import { fileRequest, type Submission } from "@/lib/file-request";

// Props come straight from the model, and state can arrive after the element
// that reads it, so every value is checked here before it's drawn. A
// component that threw would stay hidden behind json-render's error boundary
// even after its data came, so a missing list is an empty one.

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function number(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

export function chartPoints(value: unknown): ChartPoint[] {
  return list(value).flatMap((item) => {
    const { label, value: amount } = record(item);
    const n = number(amount);
    return n === undefined ? [] : [{ label: text(label), value: n }];
  });
}

const TONES = ["neutral", "info", "success", "warning", "danger"] as const;

function toneOf(value: unknown): Tone {
  return TONES.find((tone) => tone === value) ?? "neutral";
}

const BADGE_VARIANTS = {
  neutral: "outline",
  info: "secondary",
  success: "default",
  warning: "secondary",
  danger: "destructive",
} as const satisfies Record<Tone, ComponentProps<typeof Badge>["variant"]>;

const ALERT_ICONS: Record<Tone, LucideIcon | null> = {
  neutral: null,
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
};

const GAPS = { sm: "gap-2", md: "gap-4", lg: "gap-6" } as const;

const COLUMNS = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 lg:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
} as const;

// A form field's value: from state when the prop is bound with $bindState,
// or held by the field itself when it isn't, so typing works either way.
function useField<T>(
  value: unknown,
  path: string | undefined,
  read: (value: unknown) => T,
): [T, (next: T) => void] {
  const [, setBound] = useBoundProp<T>(read(value), path);
  const [local, setLocal] = useState(() => read(value));
  return path ? [read(value), setBound] : [local, setLocal];
}

// A table column whose values are all numbers is aligned right.
export function numericColumns(
  columns: string[],
  rows: Record<string, unknown>[],
): Set<string> {
  return new Set(
    columns.filter(
      (key) =>
        rows.some((row) => row[key] !== null && row[key] !== undefined) &&
        rows.every(
          (row) =>
            row[key] === null ||
            row[key] === undefined ||
            typeof row[key] === "number",
        ),
    ),
  );
}

// One React component per catalog entry; defineRegistry's types fail the
// build when the two drift apart.
export const { registry, handlers } = defineRegistry(catalog, {
  components: {
    Page: ({ props, children }) => (
      <section className="grid grid-cols-1 gap-6">
        <header className="grid gap-1">
          <h2 className="text-xl font-semibold tracking-tight">
            {text(props.title)}
          </h2>
          {text(props.description) ? (
            <p className="text-sm text-muted-foreground">
              {text(props.description)}
            </p>
          ) : null}
        </header>
        {children}
      </section>
    ),
    Stack: ({ props, children }) => (
      <div
        className={cn(
          "flex min-w-0",
          props.direction === "horizontal"
            ? "flex-row flex-wrap items-center"
            : "flex-col",
          GAPS[props.gap === "sm" || props.gap === "lg" ? props.gap : "md"],
        )}
      >
        {children}
      </div>
    ),
    Grid: ({ props, children }) => {
      const columns = Math.min(4, Math.max(2, number(props.columns) ?? 2));
      return (
        <div
          className={cn(
            "grid grid-cols-1 gap-4",
            COLUMNS[columns as keyof typeof COLUMNS] ?? COLUMNS[2],
          )}
        >
          {children}
        </div>
      );
    },
    Card: ({ props, children }) => (
      <Card className="min-w-0">
        {text(props.title) || text(props.description) ? (
          <CardHeader>
            {text(props.title) ? (
              <CardTitle>{text(props.title)}</CardTitle>
            ) : null}
            {text(props.description) ? (
              <CardDescription>{text(props.description)}</CardDescription>
            ) : null}
          </CardHeader>
        ) : null}
        <CardContent className="grid grid-cols-1 gap-4">{children}</CardContent>
      </Card>
    ),
    Heading: ({ props }) =>
      props.level === "subsection" ? (
        <h4 className="text-base font-medium">{text(props.text)}</h4>
      ) : (
        <h3 className="text-lg font-semibold tracking-tight">
          {text(props.text)}
        </h3>
      ),
    Text: ({ props }) => (
      <p
        className={cn(
          "text-sm",
          props.tone === "muted" && "text-muted-foreground",
        )}
      >
        {text(props.text)}
      </p>
    ),
    Metric: ({ props }) => {
      const value =
        typeof props.value === "number"
          ? props.value.toLocaleString("en-US")
          : text(props.value);
      return (
        <Card className="min-w-0 gap-1 py-4">
          <CardContent className="grid gap-1 px-4">
            <span className="text-sm text-muted-foreground">
              {text(props.label)}
            </span>
            <span className="text-2xl font-semibold tabular-nums">{value}</span>
            {text(props.detail) ? (
              <span className="text-xs text-muted-foreground">
                {text(props.detail)}
              </span>
            ) : null}
          </CardContent>
        </Card>
      );
    },
    Progress: ({ props }) => {
      const value = Math.min(100, Math.max(0, number(props.value) ?? 0));
      return (
        <div className="grid gap-2">
          <div className="flex justify-between gap-3 text-sm">
            <span>{text(props.label)}</span>
            <span className="text-muted-foreground tabular-nums">
              {Math.round(value)}%
            </span>
          </div>
          <Progress value={value} aria-label={text(props.label)} />
          {text(props.detail) ? (
            <span className="text-xs text-muted-foreground">
              {text(props.detail)}
            </span>
          ) : null}
        </div>
      );
    },
    Badge: ({ props }) => (
      <Badge variant={BADGE_VARIANTS[toneOf(props.tone)]}>
        {text(props.label)}
      </Badge>
    ),
    Alert: ({ props }) => {
      const tone = toneOf(props.tone);
      const Icon = ALERT_ICONS[tone];
      return (
        <Alert variant={tone === "danger" ? "destructive" : "default"}>
          {Icon ? <Icon /> : null}
          <AlertTitle>{text(props.title)}</AlertTitle>
          {text(props.message) ? (
            <AlertDescription>{text(props.message)}</AlertDescription>
          ) : null}
        </Alert>
      );
    },
    Table: ({ props }) => {
      const columns = list(props.columns).flatMap((column) => {
        const { key, label } = record(column);
        return text(key) ? [{ key: text(key), label: text(label) }] : [];
      });
      const rows = list(props.rows).map(record);
      const numeric = numericColumns(
        columns.map((column) => column.key),
        rows,
      );
      return (
        <Table>
          {text(props.caption) ? (
            <TableCaption>{text(props.caption)}</TableCaption>
          ) : null}
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead
                  key={column.key}
                  className={cn(numeric.has(column.key) && "text-right")}
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => (
              <TableRow key={index}>
                {columns.map((column) => (
                  <TableCell
                    key={column.key}
                    className={cn(
                      numeric.has(column.key) && "text-right tabular-nums",
                    )}
                  >
                    {text(row[column.key])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    },
    BarChart: ({ props }) => (
      <BarChart
        title={text(props.title)}
        bars={chartPoints(props.bars)}
        unit={text(props.unit)}
      />
    ),
    LineChart: ({ props }) => (
      <LineChart
        title={text(props.title)}
        points={chartPoints(props.points)}
        unit={text(props.unit)}
      />
    ),
    PieChart: ({ props }) => (
      <PieChart title={text(props.title)} slices={chartPoints(props.slices)} />
    ),
    Timeline: ({ props }) => {
      const items: TimelineItem[] = list(props.items).map((item) => {
        const { date, title, detail, tone } = record(item);
        return {
          date: text(date),
          title: text(title),
          detail: text(detail),
          tone: toneOf(tone),
        };
      });
      return <Timeline items={items} />;
    },
    Tabs: ({ props, bindings, children }) => {
      const tabs = list(props.tabs).flatMap((tab) => {
        const { value, label } = record(tab);
        return text(value) ? [{ value: text(value), label: text(label) }] : [];
      });
      const [value, setValue] = useField(props.value, bindings?.value, text);
      return (
        <Tabs
          value={value || tabs[0]?.value || ""}
          onValueChange={setValue}
          className="grid grid-cols-1 gap-4"
        >
          <TabsList className="max-w-full overflow-x-auto">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {children}
        </Tabs>
      );
    },
    Form: ({ props, children }) => (
      <form
        className="grid grid-cols-1 gap-4"
        onSubmit={(event) => event.preventDefault()}
      >
        {text(props.title) ? (
          <h3 className="text-lg font-semibold tracking-tight">
            {text(props.title)}
          </h3>
        ) : null}
        {text(props.description) ? (
          <p className="text-sm text-muted-foreground">
            {text(props.description)}
          </p>
        ) : null}
        {children}
      </form>
    ),
    Input: ({ props, bindings }) => {
      const id = useId();
      const [value, setValue] = useField(props.value, bindings?.value, text);
      return (
        <FormField id={id} label={text(props.label)}>
          <Input
            id={id}
            value={value}
            placeholder={text(props.placeholder)}
            onChange={(event) => setValue(event.target.value)}
          />
        </FormField>
      );
    },
    Textarea: ({ props, bindings }) => {
      const id = useId();
      const [value, setValue] = useField(props.value, bindings?.value, text);
      return (
        <FormField id={id} label={text(props.label)}>
          <Textarea
            id={id}
            value={value}
            placeholder={text(props.placeholder)}
            onChange={(event) => setValue(event.target.value)}
          />
        </FormField>
      );
    },
    Select: ({ props, bindings }) => {
      const id = useId();
      const [value, setValue] = useField(props.value, bindings?.value, text);
      const options = list(props.options).flatMap((option) => {
        const { value: optionValue, label } = record(option);
        return text(optionValue)
          ? [{ value: text(optionValue), label: text(label) }]
          : [];
      });
      return (
        <FormField id={id} label={text(props.label)}>
          <NativeSelect
            id={id}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          >
            {options.some((option) => option.value === value) ? null : (
              <NativeSelectOption value={value}>Choose…</NativeSelectOption>
            )}
            {options.map((option) => (
              <NativeSelectOption key={option.value} value={option.value}>
                {option.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>
      );
    },
    Checkbox: ({ props, bindings }) => {
      const id = useId();
      const [checked, setChecked] = useField(
        props.checked,
        bindings?.checked,
        (value) => value === true,
      );
      return (
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={checked}
            onCheckedChange={(next) => setChecked(next === true)}
          />
          <Label htmlFor={id}>{text(props.label)}</Label>
        </div>
      );
    },
    Button: ({ props, emit, loading }) => (
      <Button
        type="button"
        variant={props.variant === "secondary" ? "outline" : "default"}
        disabled={loading}
        onClick={() => emit("press")}
        className="justify-self-start"
      >
        {text(props.label)}
      </Button>
    ),
  },
  actions: {
    // Files the form's values as a request and writes the outcome to
    // /submission, where the page's Alert reads it. The model passes each
    // field as a $state param; a field it left out is read from /form, where
    // WorkBot's rules put the form.
    submit_request: async (params, setState, state) => {
      if (record(state.submission).status === "filing") return;
      const form = record(state.form);
      const values = {
        title: params?.title ?? form.title,
        details: params?.details ?? form.details,
        team: params?.team ?? form.team,
        priority: params?.priority ?? form.priority,
      };
      const write = (submission: Submission) =>
        setState((before) => ({ ...before, submission }));
      write({ status: "filing", message: "Filing the request…" });
      write(await fileRequest(values));
    },
  },
});

// A JSON Pointer to a key under a path of the state.
function pointer(key: string, under = ""): string {
  return `${under}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// The state paths to copy into the store, each with a copy of its new value:
// those the spec changed since the last copy, unless the person changed them
// in the store since then, so a typed field or a chosen tab is never
// overwritten. Plain objects are compared key by key; an array or a value is
// copied whole.
export function changedState(
  before: unknown,
  after: unknown,
  current: unknown,
  path = "",
): Record<string, unknown> {
  if (
    isPlainObject(after) &&
    (isPlainObject(before) || isPlainObject(current))
  ) {
    const was = isPlainObject(before) ? before : {};
    const now = isPlainObject(current) ? current : {};
    return Object.assign(
      {},
      ...Object.keys(after).map((key) =>
        changedState(was[key], after[key], now[key], pointer(key, path)),
      ),
    );
  }
  if (same(before, after) || !same(current, before)) return {};
  return { [path]: structuredClone(after) };
}

export type GeneratedUIProps = {
  // The page so far, as it streams in, or null before one is asked for.
  spec: Spec | null;
  // Whether the page is still streaming.
  loading?: boolean;
};

// Draws a generated page with the registry. The page owns its state store.
// Whenever the spec changes, the state it changed goes into the store, so
// state that streams in after the element that reads it still shows, and an
// array changed in place still counts as a change. What the person entered,
// such as a field or the open tab, stays.
export function GeneratedUI({ spec, loading }: GeneratedUIProps) {
  const [store] = useState(() => createStateStore({}));
  const copied = useRef<unknown>({});

  useEffect(() => {
    if (!spec?.state) return;
    const changes = changedState(
      copied.current,
      spec.state,
      store.getSnapshot(),
    );
    copied.current = structuredClone(spec.state);
    store.update(changes);
  }, [spec, store]);

  const actions = useMemo(() => {
    const setState: SetState = (updater) => {
      const before = store.getSnapshot();
      const after = updater(before);
      store.update(
        Object.fromEntries(
          Object.keys(after)
            .filter((key) => after[key] !== before[key])
            .map((key) => [pointer(key), after[key]]),
        ),
      );
    };
    return handlers(
      () => setState,
      () => store.getSnapshot(),
    );
  }, [store]);

  return (
    <JSONUIProvider registry={registry} store={store} handlers={actions}>
      <Renderer spec={spec} registry={registry} loading={loading} />
    </JSONUIProvider>
  );
}
