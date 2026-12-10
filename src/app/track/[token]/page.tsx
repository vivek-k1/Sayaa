"use client";

import { useParams } from "next/navigation";
import { GuardianView } from "@/components/track/GuardianView";

export default function TrackPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  return <GuardianView token={token} />;
}
