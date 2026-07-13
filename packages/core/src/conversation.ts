import type { OrchestrationResult } from "@orqenly/contracts";

function normalize(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0131/g, "i");
}

export function isFollowUpRequest(prompt: string): boolean {
  return /\b(?:bunlari|bunu|devam|uygula|duzelt|yukaridaki|onceki|these|those|them|continue|apply|fix them|above|previous)\b/.test(normalize(prompt));
}

export function buildPriorRunContext(result: OrchestrationResult): string {
  const findings = result.reports.flatMap((report) => report.findings).slice(0, 20).map((finding) => ({
    severity: finding.severity,
    title: finding.title,
    recommendation: finding.recommendation,
    ...(finding.file ? { file: finding.file } : {}),
    ...(finding.line ? { line: finding.line } : {}),
  }));
  return `Previous Orqenly result referenced by the follow-up request:\n${JSON.stringify({
    status: result.status,
    summary: result.summary.slice(0, 4_000),
    findings,
    nextActions: result.nextActions.slice(0, 12),
  })}`.slice(0, 12_000);
}
