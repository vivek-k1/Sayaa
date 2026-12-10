export interface TripBroadcast {
  type: "heartbeat" | "escalation" | "ended";
  token: string;
  payload: unknown;
}

export function publishTripEvent(event: TripBroadcast): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(`sayaa-trip-${event.token}`);
  channel.postMessage(event);
  channel.close();
}

export async function broadcastTrip(event: TripBroadcast): Promise<void> {
  publishTripEvent(event);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || typeof window === "undefined") return;
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(url, key);
  const channel = client.channel(`trip:${event.token}`);
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 2500);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel.send({ type: "broadcast", event: "trip", payload: event }).finally(() => {
          window.clearTimeout(timer);
          resolve();
        });
      }
    });
  });
  await client.removeChannel(channel);
}

export function subscribeTrip(token: string, onEvent: (event: TripBroadcast) => void): () => void {
  let closed = false;
  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(`sayaa-trip-${token}`);
    channel.onmessage = (message: MessageEvent<TripBroadcast>) => onEvent(message.data);
  }

  let removeSupabase: (() => Promise<void>) | null = null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url && key) {
    void import("@supabase/supabase-js").then(({ createClient }) => {
      if (closed) return;
      const client = createClient(url, key);
      const realtime = client.channel(`trip:${token}`);
      realtime.on("broadcast", { event: "trip" }, (payload) => {
        onEvent(payload.payload as TripBroadcast);
      });
      void realtime.subscribe();
      removeSupabase = async () => {
        await client.removeChannel(realtime);
      };
    });
  }

  const poll = window.setInterval(() => {
    void fetch(`/api/journey/${token}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!payload) return;
        onEvent({
          type: payload.status === "ended" ? "ended" : payload.escalation ? "escalation" : "heartbeat",
          token,
          payload,
        });
      })
      .catch(() => undefined);
  }, 4000);

  return () => {
    closed = true;
    channel?.close();
    window.clearInterval(poll);
    void removeSupabase?.();
  };
}
