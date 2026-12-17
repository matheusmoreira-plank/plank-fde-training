import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/atoms/button";
import { MessagePage } from "@/components/templates/message-page";

export const metadata: Metadata = {
  title: "Page not found",
};

export default function NotFound() {
  return (
    <MessagePage
      label="404"
      title="Page not found"
      actions={
        <Button asChild>
          <Link href="/">Back to home</Link>
        </Button>
      }
    >
      There is no page at this address. It may have moved, or the link may be
      wrong.
    </MessagePage>
  );
}
