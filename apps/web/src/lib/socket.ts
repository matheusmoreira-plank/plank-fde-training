// A WebSocket that reopens itself (Day 34), for the voice line and the
// staff's calls page. In a cloud, a load balancer ends idle connections
// and a deploy restarts every instance, so a page expects its socket to
// close: it reopens it 2 s later, at the same address, so a call keeps its
// room and stays one call on the team's page. What is sent while it is
// closed waits and goes out when it reopens.

export const REOPEN_MS = 2_000;

export type Reopening = {
  send(data: string): void;
  close(): void;
};

export function reopeningSocket(
  url: string,
  handlers: {
    message?(data: string): void;
    // refused: the server turned the socket down for good, as for an
    // expired token, and it isn't reopened.
    state?(state: "open" | "closed" | "refused"): void;
  } = {},
  { reopenMs = REOPEN_MS }: { reopenMs?: number } = {},
): Reopening {
  let socket: WebSocket | undefined;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting: string[] = [];

  const open = () => {
    const next = new WebSocket(url);
    socket = next;
    next.addEventListener("open", () => {
      handlers.state?.("open");
      for (const data of waiting.splice(0)) next.send(data);
    });
    next.addEventListener("message", (event) =>
      handlers.message?.(String(event.data)),
    );
    next.addEventListener("close", (event) => {
      // A 4400 to 4499 close is the server's refusal, which reopening the
      // same address can't change.
      if (event.code >= 4400 && event.code < 4500) {
        closed = true;
        handlers.state?.("refused");
        return;
      }
      handlers.state?.("closed");
      if (!closed) timer = setTimeout(open, reopenMs);
    });
  };
  open();

  return {
    send(data) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(data);
      else waiting.push(data);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
}
