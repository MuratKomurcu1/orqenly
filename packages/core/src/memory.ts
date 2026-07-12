function memoryTokens(value: string): Set<string> {
  const normalized = value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("ı", "i");
  return new Set(normalized.split(/[^a-z0-9_]+/).filter((token) => token.length >= 3));
}

export function selectRelevantMemories(
  query: string,
  memories: string[],
  limit = 8,
  charBudget = 8_000,
): string[] {
  const queryTokens = memoryTokens(query);
  const ranked = memories.map((text, index) => {
    const candidateTokens = memoryTokens(text);
    let overlap = 0;
    for (const token of queryTokens) if (candidateTokens.has(token)) overlap += 1;
    return { text, index, score: overlap / Math.sqrt(Math.max(1, candidateTokens.size)) };
  }).sort((a, b) => b.score - a.score || b.index - a.index);

  const relevant = ranked.some((entry) => entry.score > 0)
    ? ranked.filter((entry) => entry.score > 0)
    : ranked.slice(0, 3);
  const selected: string[] = [];
  let used = 0;
  for (const entry of relevant) {
    if (selected.length >= limit || used + entry.text.length > charBudget) break;
    selected.push(entry.text);
    used += entry.text.length;
  }
  return selected;
}
