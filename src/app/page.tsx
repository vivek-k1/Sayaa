"use client";

import { useEffect } from "react";
import { SayaaShell } from "@/components/shell/SayaaShell";
import { SayaaProvider } from "@/components/state/SayaaProvider";

export default function HomePage() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  return (
    <SayaaProvider>
      <SayaaShell />
    </SayaaProvider>
  );
}
