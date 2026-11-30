import type { WebSocket } from 'ws';
import { publishRealtime } from './realtimeBus.js';

export interface RealtimeEvent {
  type: string;
  [key: string]: unknown;
}

interface Client {
  userId: string;
  socket: WebSocket;
}

/**
 * In-process fan-out for WebSocket clients. One process holds its own socket
 * registry, which is all a single API node needs; running several nodes means
 * putting Redis pub/sub behind this same interface, not touching the callers.
 */
class RealtimeHub {
  private readonly byUser = new Map<string, Set<Client>>();
  private readonly bySocket = new Map<WebSocket, Client>();

  add(userId: string, socket: WebSocket): () => void {
    const client: Client = { userId, socket };
    const set = this.byUser.get(userId) ?? new Set<Client>();
    set.add(client);
    this.byUser.set(userId, set);
    this.bySocket.set(socket, client);

    return () => {
      const current = this.byUser.get(userId);
      current?.delete(client);
      if (current && current.size === 0) this.byUser.delete(userId);
      this.bySocket.delete(socket);
    };
  }

  isOnline(userId: string): boolean {
    return (this.byUser.get(userId)?.size ?? 0) > 0;
  }

  onlineAmong(userIds: string[]): Record<string, boolean> {
    const result: Record<string, boolean> = {};
    for (const id of userIds) result[id] = this.isOnline(id);
    return result;
  }

  /**
   * Returns how many sockets this node reached, so callers can tell "no app open".
   * With Redis configured the event is also published for the other nodes.
   */
  send(userId: string, event: RealtimeEvent): number {
    const delivered = this.sendLocal(userId, event);
    publishRealtime(userId, event);
    return delivered;
  }

  /** Fan-out on this process only; the bus calls this for events from other nodes. */
  sendLocal(userId: string, event: RealtimeEvent): number {
    const set = this.byUser.get(userId);
    if (!set) return 0;
    const payload = JSON.stringify(event);
    let delivered = 0;
    for (const client of set) {
      if (client.socket.readyState !== 1) continue;
      client.socket.send(payload);
      delivered += 1;
    }
    return delivered;
  }

  broadcast(userIds: Iterable<string>, event: RealtimeEvent): number {
    let delivered = 0;
    for (const id of new Set(userIds)) delivered += this.send(id, event);
    return delivered;
  }

  get connectionCount(): number {
    return this.bySocket.size;
  }

  get userCount(): number {
    return this.byUser.size;
  }

  /** Only used by tests, so one suite cannot leak sockets into the next. */
  reset(): void {
    this.byUser.clear();
    this.bySocket.clear();
  }
}

export const realtime = new RealtimeHub();
