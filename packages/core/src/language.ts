export type ResponseLanguage = "tr" | "en";

function normalizedTokens(value: string): string[] {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0131/g, "i").split(/[^a-z0-9]+/);
}

export function detectResponseLanguage(value: string): ResponseLanguage {
  if (/[\u011f\u011e\u0131\u0130\u015f\u015e\u00e7\u00c7\u00f6\u00d6\u00fc\u00dc]/.test(value)) return "tr";
  const markers = new Set(["bir", "bu", "bunlari", "icin", "ile", "ve", "veya", "gibi", "mi", "uygula", "analiz", "degistirmeden", "sitenin", "tamam"]);
  const score = normalizedTokens(value).filter((token) => markers.has(token)).length;
  return score >= 2 ? "tr" : "en";
}

export function responseLanguageInstruction(value: string): string {
  return detectResponseLanguage(value) === "tr"
    ? "RESPONSE LANGUAGE: Turkish. Write every user-facing summary, finding, gate, recommendation, action, and assumption in natural Turkish."
    : "RESPONSE LANGUAGE: English. Write every user-facing field in English.";
}
