import { AgentRoleSchema, type AgentRole, type TaskRequest } from "@orqenly/contracts";

export interface TaskRouting {
  roles: AgentRole[];
  peerReview: boolean;
  complexity: "simple" | "standard" | "high";
  contextBudgetChars: number;
}

const roleSignals: Record<AgentRole, RegExp> = {
  security: /\b(?:security|secure|auth|oauth|permission|vulnerab|secret|token|encrypt|xss|csrf|injection|threat|compliance|guvenlik|kimlik|yetki|sifre|kontrol acigi|acik)\b/i,
  llm: /\b(?:ai|llm|model|agent|prompt|embedding|retrieval|rag|eval|openai|anthropic|claude|codex|mcp|yapay zeka|ajan)\b/i,
  data: /\b(?:data|database|sql|schema|migration|pipeline|etl|warehouse|analytics|postgres|mysql|mongo|redis|veri|veritabani|sema|migrasyon)\b/i,
  backend: /\b(?:backend|api|server|service|endpoint|queue|cache|worker|webhook|database|deploy|docker|performance|sunucu|servis|dagitim|performans)\b/i,
  frontend: /\b(?:frontend|ui|ux|react|vue|svelte|css|html|component|responsive|accessib|browser|layout|design|website|web sitesi|sitenin|arayuz|tasarim|bilesen|tarayici)\b/i,
};

const highRisk = /\b(?:security|auth|permission|payment|billing|secret|token|migration|production|deploy|delete|compliance|guvenlik|odeme|yetki|silme|canli|migrasyon)\b/i;

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0131/g, "i").replace(/\u0130/g, "I");
}

export function routeTask(task: TaskRequest): TaskRouting {
  if (task.requestedRoles.length > 0) {
    const roles = [...new Set(task.requestedRoles)];
    const complexity = roles.length >= 3 ? "high" : roles.length === 2 ? "standard" : "simple";
    return {
      roles,
      peerReview: roles.length > 1 && (task.mode === "build" || task.mode === "review"),
      complexity,
      contextBudgetChars: complexity === "high" ? 120_000 : complexity === "standard" ? 64_000 : 32_000,
    };
  }

  const input = normalize(`${task.prompt}\n${task.constraints.join("\n")}`);
  const matched = AgentRoleSchema.options.filter((role) => roleSignals[role].test(input));
  let roles: AgentRole[] = [...matched];

  if (roles.length === 0) {
    if (task.mode === "review") roles = ["security", "backend"];
    else if (task.mode === "test" || task.mode === "diagnose") roles = ["backend"];
    else if (task.mode === "plan") roles = ["backend", "frontend"];
    else roles = ["backend", "frontend"];
  }
  if (highRisk.test(input) && !roles.includes("security")) roles.unshift("security");
  roles = roles.slice(0, 3);

  const peerReview = roles.length > 1
    && (task.mode === "review" || (task.mode === "build" && highRisk.test(input)));
  const complexity = highRisk.test(input) || roles.length >= 3 || input.length > 2_000
    ? "high"
    : roles.length === 2 || input.length > 800
      ? "standard"
      : "simple";
  return {
    roles,
    peerReview,
    complexity,
    contextBudgetChars: complexity === "high" ? 120_000 : complexity === "standard" ? 64_000 : 32_000,
  };
}
