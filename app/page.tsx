import { HomeScreen } from "@/components/HomeScreen";

/**
 * Home. The screen stays a client component because the register, the
 * outbox count and the signal state all come from the device, not the server
 * — this app has to open identically with no network at all.
 */
export default function Page() {
  return <HomeScreen />;
}
