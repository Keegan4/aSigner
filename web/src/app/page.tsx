import type { Metadata } from "next";

import { Home } from "@/components/home/Home";
import { lessonsAhead } from "@/lib/lessonsAhead";

export const metadata: Metadata = { title: { absolute: "aSigner: learn Singapore Sign Language" } };

export default async function Page() {
  return <Home ahead={await lessonsAhead()} />;
}
