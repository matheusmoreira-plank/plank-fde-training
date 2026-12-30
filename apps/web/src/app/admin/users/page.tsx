import type { Metadata } from "next";
import { Suspense } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { ActionButton } from "@/components/molecules/action-button";
import { AddUserForm } from "@/components/organisms/add-user-form";
import { addUser, issueKeyFor, revokeKeyById } from "@/app/admin/users/actions";
import { listUsers } from "@/lib/auth";
import { Guarded } from "@/lib/guard";

export const metadata: Metadata = { title: "Users" };

function UsersPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
        <p className="text-sm text-muted-foreground">
          The people and services who sign in, with their roles: a viewer reads,
          an agent also acts, an admin also administers. A key is shown once,
          and stored as a hash.
        </p>
      </div>
      <AddUserForm action={addUser} />
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the users…</p>}
      >
        <Users />
      </Suspense>
    </>
  );
}

async function Users() {
  const users = await listUsers();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Keys</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((user) => (
          <TableRow key={user.id}>
            <TableCell>
              {user.name}
              {user.kind === "service" ? " (service)" : ""}
            </TableCell>
            <TableCell className="capitalize">{user.role}</TableCell>
            <TableCell>
              <ul className="flex flex-col gap-2">
                {user.keys.map((key) => (
                  <li key={key.id} className="flex items-center gap-3">
                    <span className="font-mono">…{key.last4}</span>
                    <span className="text-xs text-muted-foreground">
                      {key.revoked
                        ? "revoked"
                        : key.usedAt
                          ? `used ${key.usedAt.replace("T", " ").replace("Z", " UTC")}`
                          : "not used yet"}
                    </span>
                    {!key.revoked && (
                      <ActionButton
                        action={revokeKeyById.bind(null, key.id)}
                        label="Revoke"
                        busy="Revoking…"
                      />
                    )}
                  </li>
                ))}
              </ul>
            </TableCell>
            <TableCell>
              <ActionButton
                action={issueKeyFor.bind(null, user.id)}
                label="Issue a key"
                busy="Issuing…"
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// Only for an admin, signed in (src/lib/guard.tsx).
export default function GuardedUsersPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="admin" path="/admin/users">
        <UsersPage />
      </Guarded>
    </Suspense>
  );
}
