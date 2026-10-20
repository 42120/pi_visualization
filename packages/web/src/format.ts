// Mirrors Pi's footer formatting: 999, 9.9k, 99k, 9.9M, 99M.
export const formatTokens = (count: number) => count < 1000 ? String(count) : count < 10000 ? `${(count / 1000).toFixed(1)}k` : count < 1000000 ? `${Math.round(count / 1000)}k` : count < 10000000 ? `${(count / 1000000).toFixed(1)}M` : `${Math.round(count / 1000000)}M`;
