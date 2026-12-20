"use client";

import dynamic from "next/dynamic";

const Atlas = dynamic(() => import("@/components/Atlas"), {
  ssr: false,
  loading: () => (
    <div className="flex h-dvh items-center justify-center text-sm text-muted">Türkiye 3B Sismik Atlas yükleniyor…</div>
  ),
});

export default function Page() {
  return <Atlas />;
}
