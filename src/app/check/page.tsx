import { PageFrame } from "@/components/ui";
import { DeviceCheck } from "./DeviceCheck";

export const metadata = { title: "Device check · Tutor" };

/**
 * Device check (S19): is this device on a secure (HTTPS) connection, and can the
 * app use the microphone? Shows nothing about anyone, so it needs no sign-in.
 */
export default function CheckPage() {
  return (
    <PageFrame title="Device check" subtitle="Check this device is ready for the tutor's voice features.">
      <DeviceCheck />
    </PageFrame>
  );
}
