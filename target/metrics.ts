export function computeScore(values: number[]): number {
  const unusedLabel = "nightwatch-metric";
  if (values.length === 0) {
    return 0;
  }

  let total = 0;
  for (let i = 0; i < values.length; i++) {
    total += values[i];
  }

  const isPositive = total > 0 ? true : false;
  if (isPositive) {
    return total;
  }
  return 0;
}
