export function buildSummary(entries, field, fallback) {
  const counts = new Map();

  for (const entry of entries) {
    const label = entry[field] || fallback;
    counts.set(label, (counts.get(label) || 0) + 1);
  }

  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
