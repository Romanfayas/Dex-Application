import { useEffect, useState } from "react";

/** Avoids SSR/CSR hydration mismatches for wallet-dependent UI. */
export function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}
