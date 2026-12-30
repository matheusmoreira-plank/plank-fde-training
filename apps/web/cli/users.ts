// pnpm users <command>: the people and services who sign in, from the
// terminal, which already holds the database, so the first admin is made
// here. add <name> --role viewer|agent|admin [--service] prints the first
// key once; key <user-id> issues another; revoke <key-id> revokes one; and
// list prints each user with their keys' last 4 characters. connect
// <user-id> github seals a person's own GitHub token, read from stdin so it
// stays out of the shell's history; disconnect <user-id> github revokes it;
// and reseal moves every token to the current SECRETS_KEY.
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { closeDatabase } = await import("../src/lib/db");
  const { createUser, issueKey, listUsers, revokeKey } =
    await import("../src/lib/auth");
  const tokens = await import("../src/lib/credentials");
  try {
    if (command === "connect" && rest[0] && rest[1] === "github") {
      const token = await readStdin();
      if (!token) throw new Error("Send the token on stdin.");
      await tokens.saveToken(rest[0], "github", token);
      console.log("Sealed and kept. GitHub calls in their name use it.");
    } else if (command === "disconnect" && rest[0] && rest[1] === "github") {
      console.log(
        (await tokens.revokeToken(rest[0], "github"))
          ? "Revoked."
          : "No live token to revoke.",
      );
    } else if (command === "reseal") {
      console.log(`Moved ${await tokens.reseal()} tokens to the current key.`);
    } else if (command === "add") {
      const roleAt = rest.indexOf("--role");
      const role = rest[roleAt + 1];
      const name = rest
        .filter((arg, index) => !arg.startsWith("--") && index !== roleAt + 1)
        .join(" ");
      if (!name || !["viewer", "agent", "admin"].includes(role ?? "")) {
        throw new Error(
          "Usage: pnpm users add <name> --role viewer|agent|admin [--service]",
        );
      }
      const user = await createUser({
        name,
        role: role as "viewer" | "agent" | "admin",
        kind: rest.includes("--service") ? "service" : "person",
      });
      const { key } = await issueKey(user.id);
      console.log(
        `Added ${name} (${role}, ${user.id}).\nTheir key, shown this once: ${key}`,
      );
    } else if (command === "key" && rest[0]) {
      const { key } = await issueKey(rest[0]);
      console.log(`A new key, shown this once: ${key}`);
    } else if (command === "revoke" && rest[0]) {
      console.log(
        (await revokeKey(rest[0])) ? "Revoked." : "No live key has that id.",
      );
    } else if (command === "list") {
      for (const user of await listUsers()) {
        const keys = user.keys
          .map((key) => `…${key.last4}${key.revoked ? " (revoked)" : ""}`)
          .join(", ");
        console.log(`${user.id}  ${user.name}  ${user.role}  ${keys}`);
      }
    } else {
      throw new Error("Usage: pnpm users add|key|revoke|list");
    }
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
