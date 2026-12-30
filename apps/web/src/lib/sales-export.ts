import ExcelJS from "exceljs";

// A seeded sales export for the spreadsheet path (Day 31): the same 50,000
// orders on every run, spread over every day of 2026, written as an export
// is, with its habits: a title merged across the top, a blank row, the
// header, the orders, and a totals row whose sums are formulas with their
// results. The measurement (pnpm formats) and the tests ask questions of
// it, and plain code over the same orders finds each answer.

export type Order = {
  id: string;
  date: string;
  region: string;
  rep: string;
  product: string;
  quantity: number;
  unitPrice: number;
  revenue: number;
};

export const REGIONS = ["North", "South", "East", "West"] as const;
export const REPS = [
  "Ana Ribeiro",
  "Bruno Costa",
  "Carla Mendes",
  "Diego Alves",
  "Elena Sousa",
  "Filipe Rocha",
  "Grace Okafor",
  "Hugo Martins",
  "Inês Carvalho",
  "Jonas Weber",
  "Kim Tanaka",
  "Luís Pereira",
] as const;
export const PRODUCTS = [
  ["Pallet wrap", 18.5],
  ["Shipping labels", 12.25],
  ["Packing tape", 4.75],
  ["Corrugated boxes", 2.4],
  ["Bubble mailers", 0.85],
  ["Stretch hood", 31],
  ["Edge protectors", 1.6],
  ["Strapping kit", 54.9],
] as const;

// mulberry32: a small generator whose sequence a seed fixes.
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cents = (value: number) => Math.round(value * 100) / 100;

export function salesOrders(count = 50_000, seed = 31): Order[] {
  const next = random(seed);
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(next() * list.length)];
  const start = Date.UTC(2026, 0, 1);
  return Array.from({ length: count }, (_, index) => {
    const [product, price] = pick(PRODUCTS);
    const quantity = 1 + Math.floor(next() * 40);
    // A tenth of the orders carry a discount on the list price.
    const unitPrice = next() < 0.1 ? cents(price * 0.9) : price;
    return {
      id: `SO-${100_001 + index}`,
      date: new Date(start + Math.floor(next() * 365) * 86_400_000)
        .toISOString()
        .slice(0, 10),
      region: pick(REGIONS),
      rep: pick(REPS),
      product,
      quantity,
      unitPrice,
      revenue: cents(quantity * unitPrice),
    };
  });
}

export const EXPORT_HEADERS = [
  "Order",
  "Order date",
  "Region",
  "Sales rep",
  "Product",
  "Quantity",
  "Unit price",
  "Revenue",
] as const;

export async function exportWorkbook(
  orders: readonly Order[],
): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Orders");
  sheet.addRow(["Fieldstone Supply: orders, 2026"]);
  sheet.mergeCells(1, 1, 1, EXPORT_HEADERS.length);
  sheet.addRow([]);
  sheet.addRow([...EXPORT_HEADERS]);
  for (const order of orders) {
    sheet.addRow([
      order.id,
      new Date(`${order.date}T00:00:00Z`),
      order.region,
      order.rep,
      order.product,
      order.quantity,
      order.unitPrice,
      order.revenue,
    ]);
  }
  const first = 4;
  const last = first + orders.length - 1;
  const sum = (key: "quantity" | "revenue") =>
    cents(orders.reduce((total, order) => total + order[key], 0));
  sheet.addRow([
    "Total",
    null,
    null,
    null,
    null,
    { formula: `SUM(F${first}:F${last})`, result: sum("quantity") },
    null,
    { formula: `SUM(H${first}:H${last})`, result: sum("revenue") },
  ]);
  sheet.getColumn(2).numFmt = "yyyy-mm-dd";
  return new Uint8Array(await book.xlsx.writeBuffer());
}
