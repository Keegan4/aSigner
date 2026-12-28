import type { Metadata } from "next";

import { LiveTranslator } from "@/components/translate/LiveTranslator";

export const metadata: Metadata = { title: "Translate" };

export default function Page() {
  return <LiveTranslator />;
}
