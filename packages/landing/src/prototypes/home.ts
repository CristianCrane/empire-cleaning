import { prototype } from "../prototype.ts";

// the public site's home page, round 2 (#505): main's page with only the
// user's four changes of 2026-11-25 (no bar; the hero's details kept; the
// headline says what we clean and where; no slogan), drawn beside today's.
// The layouts are the logo's size; each case is the page's top, the hero
// and the section under it
export default prototype({
  layouts: [
    { key: "today", name: "Today (main)" },
    { key: "logo", name: "Logo at today's size" },
    { key: "bigger", name: "Logo one size bigger" },
  ],
  cases: {
    en: { name: "English" },
    es: { name: "Spanish", lang: "es" },
  },
});
