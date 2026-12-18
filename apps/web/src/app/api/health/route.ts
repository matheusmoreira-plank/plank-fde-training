import { connection } from "next/server";
import { config } from "@/lib/config";
import { isDatabaseReachable } from "@/lib/db";
import { healthResponse } from "./types";

export async function GET() {
  // Under Cache Components, a GET handler that reads no request data is
  // prerendered at build time, so the health check would never reach the
  // running server. connection() makes it render on each request.
  await connection();
  const reachable = await isDatabaseReachable();
  return Response.json(
    healthResponse.parse({
      status: reachable ? "ok" : "error",
      commit: config.commit,
      database: reachable ? "ok" : "unreachable",
    }),
    { status: reachable ? 200 : 503 },
  );
}
