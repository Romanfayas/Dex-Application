// Shared serializers (DB row -> API JSON)
export const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export function tokenJson(r: any) {
  return {
    address: r.address as string,
    symbol: r.symbol as string,
    name: r.name as string,
    decimals: Number(r.decimals),
    color: (r.color as string) ?? null,
    isTest: !!r.is_test,
    isStable: !!r.is_stable,
    priceUsd: num(r.price_usd),
  };
}

export function isAddress(s: string) {
  return /^0x[0-9a-fA-F]{40}$/.test(s);
}
