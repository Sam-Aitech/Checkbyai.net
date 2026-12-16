import { useEffect, useState } from "react";
import { useSearch } from "wouter";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";

export default function FreeWatchUnsubscribe() {
  const params = new URLSearchParams(useSearch());
  const [state, setState] = useState<"working" | "done" | "error">("working");

  useEffect(() => {
    fetch("/api/free-watch/unsubscribe", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: Number(params.get("id")), token: params.get("t") || "" }),
    }).then((r) => setState(r.ok ? "done" : "error")).catch(() => setState("error"));
  }, []);

  return (
    <PageLayout>
      <SEOHead title="Unsubscribe | CheckByAI" description="Unsubscribe from the free weekly Friday summary." canonicalUrl="https://checkbyai.net/watch/unsubscribe" />
      <div className="container mx-auto px-4 py-12 max-w-lg" role="status">
        {state === "working" && <p>Unsubscribing…</p>}
        {state === "done" && <><h1 className="type-h1 mb-2">You are unsubscribed</h1><p className="text-muted-foreground">You will not get any more weekly Friday summaries.</p></>}
        {state === "error" && <p role="alert">This unsubscribe link is not valid. Reply to any summary email and we will remove you.</p>}
      </div>
    </PageLayout>
  );
}
