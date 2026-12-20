export function computeScore(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  let total = 0;
  for (let i = 0; i < values.length; i++) {
    total += values[i];
  }

  const label = total > 10 ? "high" : total > 0 ? "low" : "zero";
  return label === "zero" ? 0 : total;
}
