import type { OrchestrationResult, SpecialistReport, TaskRequest } from "@orqenly/contracts";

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
  return {
    taskId: task.id,
    status: critical ? "blocked" : "completed",
    summary: `${reports.map((report) => report.summary).join("\n\n")}\n\n${findings} evidenced finding(s) across ${reports.length} specialist report(s).`,
    reports,
    gates: [
      { name: "Read-only analysis", passed: true, evidence: "No broker actions were proposed or applied." },
      { name: "No critical finding", passed: !critical, evidence: critical ? "At least one critical finding requires resolution." : "No specialist reported a critical finding." },
    ],
    proposedActions: [],
    nextActions,
  };
}
