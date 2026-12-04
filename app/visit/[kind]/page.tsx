import { notFound } from "next/navigation";
import { CASE_ORDER, isCaseKind } from "@/lib/i18n";
import { VisitFlow } from "@/components/VisitFlow";

/**
 * The five case routes are prerendered, so a visit can be started with no
 * network at all — the service worker only has to have the shell cached.
 */
export function generateStaticParams() {
  return CASE_ORDER.map((kind) => ({ kind }));
}

export default async function Page({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isCaseKind(kind)) notFound();
  return <VisitFlow kind={kind} />;
}
