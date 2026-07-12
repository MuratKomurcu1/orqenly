import type { AgentRole, SpecialistReport } from "@orqenly/contracts";
import type { TaskRouting } from "./routing.js";

export interface CollaborationLink {
  from: AgentRole;
  to: AgentRole;
}

export function buildCollaborationLinks(roles: AgentRole[]): CollaborationLink[] {
  const links: CollaborationLink[] = [];
  for (let left = 0; left < roles.length; left += 1) {
    for (let right = left + 1; right < roles.length; right += 1) {
      links.push({ from: roles[left]!, to: roles[right]! });
      links.push({ from: roles[right]!, to: roles[left]! });
    }
  }
  return links;
}

export function needsCrossReview(routing: TaskRouting, reports: SpecialistReport[]): boolean {
  return routing.peerReview || reports.some((report) =>
    report.confidence < 0.72
    || report.findings.some((finding) => finding.severity === "critical"),
  );
}

export function peerReportsFor(role: AgentRole, reports: SpecialistReport[]): SpecialistReport[] {
  if (reports.length === 1) return reports;
  return reports.filter((report) => report.role !== role);
}
