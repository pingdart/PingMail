import { EventEmitter } from "node:events";

export interface RealtimeEvent {
  type: "new_mail" | "profile_updated" | "notification";
  app_key: string;
  data?: Record<string, unknown>;
}

const globalForBus = globalThis as unknown as {
  __pingmailRealtimeBus?: EventEmitter;
};

function getBus(): EventEmitter {
  if (!globalForBus.__pingmailRealtimeBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    globalForBus.__pingmailRealtimeBus = emitter;
  }
  return globalForBus.__pingmailRealtimeBus;
}

export function publishMailboxEvent(mailboxId: string, event: RealtimeEvent): void {
  getBus().emit(`mailbox:${mailboxId}`, event);
}

export function subscribeMailboxEvents(
  mailboxId: string,
  handler: (event: RealtimeEvent) => void
): () => void {
  const bus = getBus();
  const channel = `mailbox:${mailboxId}`;
  bus.on(channel, handler);
  return () => {
    bus.off(channel, handler);
  };
}

export function publishDomainEvent(domainId: string, event: RealtimeEvent): void {
  getBus().emit(`domain:${domainId}`, event);
}

export function subscribeDomainEvents(
  domainId: string,
  handler: (event: RealtimeEvent) => void
): () => void {
  const bus = getBus();
  const channel = `domain:${domainId}`;
  bus.on(channel, handler);
  return () => {
    bus.off(channel, handler);
  };
}
