import type { Metadata } from "next";
import { RequestForm } from "@/components/organisms/request-form";
import { Track } from "@/lib/analytics";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  TEAM_LABELS,
  TEAMS,
} from "@/lib/request-model";
import { submitRequest } from "@/app/requests/actions";

export const metadata: Metadata = {
  title: "New request",
};

export default function NewRequestPage() {
  const teams = TEAMS.map((team) => ({
    value: team,
    label: TEAM_LABELS[team],
  }));
  const priorities = PRIORITIES.map((priority) => ({
    value: priority,
    label: PRIORITY_LABELS[priority],
  }));

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">New request</h1>
        <p className="text-muted-foreground">
          Tell a team what you need. It shows up on the requests list as soon as
          you file it.
        </p>
      </div>
      <RequestForm
        action={submitRequest}
        teams={teams}
        priorities={priorities}
      />
      <Track event="request_form_viewed" />
    </main>
  );
}
