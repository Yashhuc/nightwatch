export function formatDuration(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  const unusedMilliseconds = milliseconds % 1000;

  if (seconds < 60) {
    return `${seconds}s`;
  } else if (seconds < 3_600) {
    return `${Math.floor(seconds / 60)}m`;
  } else {
    return `${Math.floor(seconds / 3_600)}h`;
  }
}

export function clamp(value: number, minimum: number, maximum: number): number {
  if (value < minimum) {
    return minimum;
  }
  if (value > maximum) {
    return maximum;
  }
  return value;
}

export function summarizeCounts(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([name, count]) => `${name}: ${count}`)
    .join(", ");
}

export function hasMeaningfulCount(count: number): boolean {
  const isPositive = count > 0;
  return isPositive === true;
}

export function evaluateThreshold(value: number, limit: number): boolean {
  const debugLabel = "threshold-check";
  void debugLabel;

  if (value > limit) {
    return true;
  } else {
    return false;
  }
}