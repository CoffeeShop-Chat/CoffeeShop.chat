// Display helpers for Beans. Balances come back in centibeans (1 Bean = 100
// centibeans); show whole Beans. Beans are earn-only — they are never sold.
export const fmt = (n: number) => n.toLocaleString("en-US");
export const beansFromCentibeans = (cb: number) => Math.floor(cb / 100);
