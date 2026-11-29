import { percentOff } from "@/lib/pricing";

const naira = (n: number) => `₦${n.toLocaleString()}`;

type Variant = "card" | "cardDark" | "row" | "hero";

const STYLES: Record<Variant, { price: string; was: string; wrap: string }> = {
  // Shop / homepage / related product cards (light backgrounds)
  card:     { price: "text-sm font-bold text-[#1a6b2f]",   was: "text-xs text-gray-600 line-through", wrap: "flex items-baseline flex-wrap gap-x-1.5" },
  // Homepage "Essentials" carousel (dark background)
  cardDark: { price: "text-sm font-bold text-purple-400",  was: "text-xs text-white/60 line-through", wrap: "flex items-baseline flex-wrap gap-x-1.5" },
  // Cart and checkout lines
  row:      { price: "font-bold text-[#1a6b2f] text-base", was: "text-sm text-gray-600 line-through", wrap: "flex items-baseline flex-wrap gap-x-2" },
  // Product page headline price
  hero:     { price: "text-3xl font-bold text-[#1a6b2f]",  was: "text-lg text-gray-600 line-through", wrap: "flex items-baseline flex-wrap gap-x-3" },
};

/** The selling price, with the old price struck through when the item has been marked down. */
export function PriceTag({ price, original, variant = "card" }: { price: number; original?: number | null; variant?: Variant }) {
  const s = STYLES[variant];
  const off = percentOff(price, original);
  if (!off || !original) return <p className={s.price}>{naira(price)}</p>;
  return (
    <p className={s.wrap}>
      <span className="sr-only">Was {naira(original)}, now</span>
      <span className={s.price}>{naira(price)}</span>
      <span className={s.was} aria-hidden="true">{naira(original)}</span>
    </p>
  );
}

/** "-11%" pill for the corner of a product photo. Renders nothing if the item isn't marked down. */
export function SaleBadge({ price, original, className = "" }: { price: number; original?: number | null; className?: string }) {
  const off = percentOff(price, original);
  if (!off) return null;
  return (
    <span className={`text-[10px] font-bold tracking-wide px-2 py-0.5 rounded-full bg-red-600 text-white ${className}`}>
      <span aria-hidden="true">-{off}%</span>
      <span className="sr-only">{off}% off</span>
    </span>
  );
}

/** "You save ₦1,000 (11% off)" line for the product page. */
export function SavingsLine({ price, original }: { price: number; original?: number | null }) {
  const off = percentOff(price, original);
  if (!off || !original) return null;
  return (
    <p className="inline-block text-sm font-semibold text-red-700 bg-red-50 border border-red-100 rounded-full px-3 py-1">
      You save {naira(original - price)} ({off}% off)
    </p>
  );
}
