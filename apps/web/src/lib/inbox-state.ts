import type { InboxItem } from "@/lib/inbox-model";

// A document's state for the documents API: where its run is, its kind
// once read, its request once filed, why it failed, and the address that
// reports it.
export function documentState(item: InboxItem) {
  return {
    id: item.id,
    name: item.name,
    status: item.status,
    type: item.type,
    requestId: item.requestId,
    error: item.error,
    href: `/api/documents/${item.id}`,
  };
}
