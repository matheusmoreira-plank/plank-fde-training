import { connection } from "next/server";
import { config } from "@/lib/config";

export async function GET() {
  // Under Cache Components, a GET handler that reads no request data is
  // prerendered at build time, so the health check would never reach the
  // running server. connection() makes it render on each request.
  await connection();
  return Response.json({ status: "ok", commit: config.commit });
}
