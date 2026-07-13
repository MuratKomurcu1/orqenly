import type { OrchestrationResult, SpecialistReport, TaskRequest } from "@orqenly/contracts";
import { detectResponseLanguage } from "./language.js";

function normalize(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0131/g, "i");
}

export function isReadOnlyAnalysis(task: TaskRequest): boolean {
  const input = normalize(`${task.prompt}\n${task.constraints.join("\n")}`);
  return /(?:degistirmeden|sadece analiz|yalnizca analiz|salt okunur|read[ -]?only|without (?:changing|modifying)|do not (?:change|modify))/.test(input);
}

export function synthesizeReadOnlyAnalysis(
  task: TaskRequest,
  reports: SpecialistReport[],
): OrchestrationResult {
  const critical = reports.some((report) => report.findings.some((finding) => finding.severity === "critical"));
  const findings = reports.reduce((total, report) => total + report.findings.length, 0);
  const nextActions = [...new Set(reports.flatMap((report) => report.proposedActions))].slice(0, 12);
  const turkish = detectResponseLanguage(task.prompt) === "tr";
  return {
    taskId: task.id,
    status: critical ? "blocked" : "completed",
    summary: `${reports.map((report) => report.summary).join("\n\n")}\n\n${turkish ? `${reports.length} uzman raporunda kanıtlanmış ${findings} bulgu.` : `${findings} evidenced finding(s) across ${reports.length} specialist report(s).`}`,
    reports,
    gates: [
      {
        name: turkish ? "Salt okunur analiz" : "Read-only analysis",
        passed: true,
        evidence: turkish ? "Hiçbir broker eylemi önerilmedi veya uygulanmadı." : "No broker actions were proposed or applied.",
      },
      {
        name: turkish ? "Kritik bulgu yok" : "No critical finding",
        passed: !critical,
        evidence: critical
          ? turkish ? "En az bir kritik bulgunun çözülmesi gerekiyor." : "At least one critical finding requires resolution."
          : turkish ? "Hiçbir uzman kritik bulgu bildirmedi." : "No specialist reported a critical finding.",
      },
    ],
    proposedActions: [],
    nextActions,
  };
}
