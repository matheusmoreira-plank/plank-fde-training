import { userOf } from "@/lib/auth";
import { sessionResponse } from "./types";

// Who is signed in, for the header: a name and a role, or null. It reads
// the request's own credentials and says nothing more about them.
export async function GET(request: Request) {
  const user = await userOf(request.headers);
  return Response.json(
    sessionResponse.parse({
      user: user && { name: user.name, role: user.role },
    }),
    { headers: { "Cache-Control": "no-store" } },
  );
}
