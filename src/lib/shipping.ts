// Shared shipping logic. Used by BOTH the checkout page (to show the customer a price)
// and the server (/api/orders/create, to decide the real charge), so the two always agree.

export type ShippingZone = {
  id?: number;
  zone_name: string;
  region: string;
  price_min: number;
  price_max: number | null;
  delivery_days?: string | null;
  notes?: string | null;
};

// Used when no zone can be matched at all (e.g. no state entered).
export const DEFAULT_SHIPPING_COST = 3500;

// Lowercase and collapse spaces/hyphens so "Life Camp" and "Lifecamp" both match the zone "Lifecamp".
function norm(s: string) {
  return s.toLowerCase().replace(/[\s\-]+/g, "");
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find the delivery zone for an address.
 *  1. A specific zone named in the address/area/state wins.
 *  2. Otherwise fall back to a region-level zone based on the state.
 */
export function matchZone(zones: ShippingZone[], address: string, city: string, state: string): ShippingZone | null {
  if (!zones || zones.length === 0) return null;

  const rawSearch = `${address} ${city} ${state}`.toLowerCase();
  const normSearch = norm(`${address} ${city} ${state}`);

  const match = zones.find((z) => {
    const raw = z.zone_name.toLowerCase();
    const normalised = norm(z.zone_name);

    // Short zone names (≤ 5 chars) need a whole-word match, so "Apo" never matches inside "Apostle".
    if (raw.length <= 5) {
      const wordBoundary = new RegExp(`(?<![a-z])${escapeRegExp(raw)}(?![a-z])`);
      return wordBoundary.test(rawSearch);
    }
    if (rawSearch.includes(raw) || normSearch.includes(normalised)) return true;

    // Zones like "Anambra (Onitsha, Awka, Nnewi)" also match on the cities in the brackets,
    // and on the name before the bracket ("Kano" in "Kano (Park delivery)").
    const parenMatch = z.zone_name.match(/\(([^)]+)\)/);
    if (parenMatch) {
      const beforeParen = z.zone_name.replace(/\(.*\)/, "").trim().toLowerCase();
      if (beforeParen && rawSearch.includes(beforeParen)) return true;
      const cities = parenMatch[1].split(/[,،]+/).map((c) => c.trim().toLowerCase()).filter(Boolean);
      return cities.some((c) => rawSearch.includes(c));
    }
    return false;
  });
  if (match) return match;

  const st = state.toLowerCase();
  if (st.includes("abuja") || st.includes("fct")) return zones.find((z) => z.region === "Abuja") || null;
  if (st.includes("lagos")) return zones.find((z) => z.region === "Lagos") || null;
  if (st) return zones.find((z) => z.region === "Other States") || null;
  return null;
}

/** A zone's price: the midpoint of its range, or its single price. */
export function zoneCost(zone: ShippingZone | null): number {
  if (!zone) return DEFAULT_SHIPPING_COST;
  return zone.price_max ? Math.round((zone.price_min + zone.price_max) / 2) : zone.price_min;
}

/** What the customer pays for delivery on this order. */
export function computeShipping(opts: {
  zone: ShippingZone | null;
  subtotal: number;          // items total, before discount
  freeThreshold: number;     // free delivery at or above this subtotal
  stockpile: boolean;        // stockpiled orders pay shipping later
  freeShippingCode?: boolean; // a "free shipping" discount code was applied
}): number {
  if (opts.stockpile) return 0;
  if (opts.freeShippingCode) return 0;
  if (opts.subtotal >= opts.freeThreshold) return 0;
  return zoneCost(opts.zone);
}
