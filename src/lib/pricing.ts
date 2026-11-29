// Shared pricing helpers (browser display + server charge use the same maths).

export type PriceLine = { productId: number; price: number; quantity: number };

export type DiscountRule = {
  discount_type: "percentage" | "fixed" | "free_shipping" | string;
  discount_value: number;
  product_scope?: string | null;     // "all" | "specific"
  product_ids?: number[] | null;
};

export function subtotalOf(lines: PriceLine[]): number {
  return lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
}

/** The part of the cart a code applies to (the whole cart, or only the products the code lists). */
export function eligibleSubtotal(lines: PriceLine[], rule: DiscountRule | null): number {
  if (rule && rule.product_scope === "specific" && rule.product_ids && rule.product_ids.length > 0) {
    return subtotalOf(lines.filter((l) => rule.product_ids!.includes(l.productId)));
  }
  return subtotalOf(lines);
}

/** Money taken off by a discount code. Applies to the current (possibly marked-down) prices. */
export function discountAmount(rule: DiscountRule | null, lines: PriceLine[]): number {
  if (!rule) return 0;
  const base = eligibleSubtotal(lines, rule);
  if (rule.discount_type === "percentage") return Math.round((base * rule.discount_value) / 100);
  if (rule.discount_type === "fixed") return Math.min(rule.discount_value, base);
  return 0; // free_shipping is handled in computeShipping
}

/** "11% off" style figure for a marked-down item, or null when it isn't marked down. */
export function percentOff(price: number, original?: number | null): number | null {
  if (!original || original <= price) return null;
  return Math.round(((original - price) / original) * 100);
}
