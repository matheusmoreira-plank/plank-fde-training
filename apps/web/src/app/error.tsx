"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/atoms/button";
import { MessagePage } from "@/components/templates/message-page";

// The error boundary for every page under the root layout, such as a page
// whose database query failed. In production, an error from a Server
// Component arrives with a generic message and a digest that matches the
// server log, so the page shows the digest and never the message.
export default function ErrorPage({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    error instanceof Error &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : undefined;

  return (
    <MessagePage
      label="Error"
      title="Something went wrong"
      actions={
        <>
          <Button onClick={() => retry()}>Try again</Button>
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        </>
      }
    >
      This page couldn&apos;t load. Try again in a moment.
      {digest && (
        <>
          {" "}
          If it keeps failing, give the WorkBot team the code{" "}
          <code className="font-mono text-base">{digest}</code>.
        </>
      )}
    </MessagePage>
  );
}
