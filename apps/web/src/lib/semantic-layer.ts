import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataset } from "@/lib/analytics-data";
import { type Result, type Sandbox, withTables } from "@/lib/sandbox";

// The semantic layer (Day 39): each metric defined once, as SQL in
// content/analytics/metrics/, whose first line is its title and the lines
// after it, while they are comments, its definition. Data tests in
// content/analytics/tests/ are queries that must return no rows; a test
// names a metric as {{its-name}}, so the definitions are tested with the
// data. The report, the analyst's instructions and the tests all read
// these files, so a change to a definition changes all 3.

const ROOT = join(process.cwd(), "content/analytics");

export type Definition = {
  name: string;
  title: string;
  // The comment lines after the title: what the metric means.
  meaning: string;
  sql: string;
};

function read(folder: string): Definition[] {
  const directory = join(ROOT, folder);
  return readdirSync(directory)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(directory, file), "utf8").trim();
      const lines = sql.split("\n");
      const comments = lines.filter((line) => line.startsWith("--"));
      return {
        name: file.replace(/\.sql$/, ""),
        title: (lines[0] ?? "").replace(/^--\s*/, ""),
        meaning: comments
          .slice(1)
          .map((line) => line.replace(/^--\s?/, ""))
          .join(" ")
          .trim(),
        sql,
      };
    });
}

export function metrics(): Definition[] {
  return read("metrics");
}

// A test's SQL with each {{metric}} replaced by that metric's query.
export function expand(sql: string, defined = metrics()): string {
  return sql.replace(/\{\{([a-z0-9-]+)\}\}/g, (_, name: string) => {
    const metric = defined.find((each) => each.name === name);
    if (!metric) throw new Error(`No metric is named ${name}.`);
    return `(${metric.sql})`;
  });
}

export function dataTests(): Definition[] {
  const defined = metrics();
  return read("tests").map((test) => ({
    ...test,
    sql: expand(test.sql, defined),
  }));
}

// The dataset loaded into the locked sandbox, as the tables people and
// activity.
export function withDataset<T>(
  fn: (sandbox: Sandbox) => Promise<T>,
  options: { maxRows?: number } = {},
): Promise<T> {
  const { people, activity } = dataset();
  return withTables(
    [
      { name: "people", table: people },
      { name: "activity", table: activity },
    ],
    fn,
    { seconds: 10, ...options },
  );
}

export type TestResult = { name: string; title: string; failing: Result };

// Each data test's failing rows: a test passes when it returns none.
export async function runDataTests(sandbox: Sandbox): Promise<TestResult[]> {
  const results: TestResult[] = [];
  for (const test of dataTests()) {
    results.push({
      name: test.name,
      title: test.title,
      failing: await sandbox.run(test.sql),
    });
  }
  return results;
}

export type MetricResult = { name: string; title: string; result: Result };

// Every metric's table, for the report.
export async function runMetrics(sandbox: Sandbox): Promise<MetricResult[]> {
  const results: MetricResult[] = [];
  for (const metric of metrics()) {
    results.push({
      name: metric.name,
      title: metric.title,
      result: await sandbox.run(metric.sql),
    });
  }
  return results;
}

// A table as Markdown, for the terminal and the report.
export function markdown(result: Result): string {
  const cell = (value: unknown) =>
    value === null ? "" : String(value).replace(/\|/g, "/");
  return [
    `| ${result.columns.join(" | ")} |`,
    `| ${result.columns.map(() => "---").join(" | ")} |`,
    ...result.rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
    ...(result.more ? ["", "(more rows than shown)"] : []),
  ].join("\n");
}
