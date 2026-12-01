// the hero's background, after the owner's banner: drawn once at build time

// a city along the hero's whole foot (#505): buildings of every kind, low
// where the logo sits on a laptop, rising to a downtown on the right; from a
// fixed seed, in a 1440 by 200 box
export const city = { width: 1440, height: 200 };

// the same buildings each build
let seed = 7;
const random = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};
const between = (lo: number, hi: number) => lo + random() * (hi - lo);

// how tall the city stands at x: low on the left, a downtown on the right,
// past the buttons' end on a laptop
const reach = (x: number) =>
  45 +
  110 * Math.exp(-(((x - 1140) / 160) ** 2)) +
  30 * Math.exp(-(((x - 640) / 120) ** 2));

const base = city.height;
const building = (x: number, w: number, h: number) => {
  const top = base - h;
  const kind = random();
  // a flat roof
  if (kind < 0.3) return `M${x} ${base}V${top}H${x + w}V${base}Z`;
  // a setback: a narrower tier on top
  if (kind < 0.5) {
    const step = h * between(0.18, 0.3);
    const inset = w * between(0.18, 0.28);
    return `M${x} ${base}V${top + step}H${x + inset}V${top}H${x + w - inset}V${top + step}H${x + w}V${base}Z`;
  }
  // a spire
  if (kind < 0.62) {
    const spire = between(16, 34);
    const mid = x + w / 2;
    return (
      `M${x} ${base}V${top}H${x + w}V${base}Z` +
      `M${mid - 1.5} ${top}V${top - spire}h3V${top}Z`
    );
  }
  // a pointed roof
  if (kind < 0.74) {
    const peak = Math.min(w * 0.6, 22);
    return `M${x} ${base}V${top + peak}L${x + w / 2} ${top}L${x + w} ${top + peak}V${base}Z`;
  }
  // a slanted roof
  if (kind < 0.84) {
    const fall = between(8, 18);
    return `M${x} ${base}V${top}L${x + w} ${top + fall}V${base}Z`;
  }
  // a stepped crown: two tiers up
  if (kind < 0.92) {
    const a = h * 0.12;
    const i1 = w * 0.15;
    const i2 = w * 0.32;
    return `M${x} ${base}V${top + 2 * a}H${x + i1}V${top + a}H${x + i2}V${top}H${x + w - i2}V${top + a}H${x + w - i1}V${top + 2 * a}H${x + w}V${base}Z`;
  }
  // a rounded top
  const r = w / 2;
  return `M${x} ${base}V${top + r}A${r} ${r} 0 0 1 ${x + w} ${top + r}V${base}Z`;
};

const parts: string[] = [];
for (let x = -10; x < city.width;) {
  const w = between(18, 62);
  const h = Math.max(14, reach(x + w / 2) * between(0.35, 1));
  parts.push(building(x, w, h));
  // mostly side by side, now and then a gap or an overlap
  x += w + between(-8, 10);
}
export const cityPath = parts.join("");

// the silk ripples in the band under the buttons, in a 1440 by 160 box
export const ripples = Array.from({ length: 9 }, (_, i) => {
  const y = 30 + i * 13;
  return `M-40 ${y + 30}C260 ${y - 40} 520 ${y + 50} 820 ${y + 5}S1260 ${y - 35} 1480 ${y + 15}`;
});

// a four-point glint, centred on (cx, cy)
export const glint = (cx: number, cy: number, r: number) => {
  const k = r * 0.14;
  return `M${cx} ${cy - r}Q${cx + k} ${cy - k} ${cx + r} ${cy}Q${cx + k} ${cy + k} ${cx} ${cy + r}Q${cx - k} ${cy + k} ${cx - r} ${cy}Q${cx - k} ${cy - k} ${cx} ${cy - r}Z`;
};
