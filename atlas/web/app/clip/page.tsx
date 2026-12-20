"use client";

import dynamic from "next/dynamic";

const Clip = dynamic(() => import("@/components/Clip"), { ssr: false, loading: () => <div className="h-dvh bg-abyss" /> });

export default function Page() {
  return <Clip />;
}
