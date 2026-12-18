import { Button } from "@/components/atoms/button";
import { STATUS_LABELS, STATUSES, type Status } from "@/lib/request-model";

export type StatusActionsProps = {
  id: string;
  status: Status;
  action: (id: string, status: Status) => Promise<void>;
};

// Each button binds the action to its own status through formAction, so the
// form posts and the page updates without JavaScript too.
export function StatusActions({ id, status, action }: StatusActionsProps) {
  return (
    <form aria-label="Change status" className="flex flex-wrap gap-2">
      {STATUSES.filter((other) => other !== status).map((other) => (
        <Button
          key={other}
          type="submit"
          variant="outline"
          formAction={action.bind(null, id, other)}
        >
          {`Mark ${STATUS_LABELS[other].toLowerCase()}`}
        </Button>
      ))}
    </form>
  );
}
