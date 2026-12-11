import type { Metadata } from "next";
import { isLiveAuthConfigured } from "@/lib/auth/live";
import { LiveSignIn } from "./live-sign-in";
import { MockSignIn } from "./mock-sign-in";

export const metadata: Metadata = { title: "Sign in · PanelCare" };

/** Real sign-in when Supabase is configured (PC-S2-02); the S1 demo roles only when it is not. */
export default function LoginPage() {
  return isLiveAuthConfigured() ? <LiveSignIn /> : <MockSignIn />;
}
