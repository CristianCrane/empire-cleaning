// real Google reviews, word for word ("…" marks where a long one is cut);
// the owner swaps them here. Names are shortened to a first name and initial.
// The clean each was for is our label, so it's in the page's language; the
// Spanish is a draft the owner checks (#206)
export const reviews = [
  {
    name: "Sheila C.",
    service: { en: "Home cleaning", es: "Limpieza de casa" },
    text: "Daniela and Alba showed up early, were so kind and professional, and they did an amazing job. My house looks and feels so clean and organized—they were super detailed and didn’t miss a thing. And with two little kids and a dog, that’s saying a lot!",
  },
  {
    name: "Liam W.",
    service: { en: "Move-in deep clean", es: "Limpieza profunda de mudanza" },
    text: "Empire Cleaning did a deep clean of our entire apartment for a move-in and did an excellent job. The entire place looked amazing after they were done. They are diligent and wanted to ensure maximum satisfaction before leaving. Very happy client!",
  },
  {
    name: "Zhen C.",
    service: { en: "Post-construction", es: "Después de obras" },
    text: "Hired Jennifer and her crew for a post-construction cleaning. It was well worth the money and made it easy to just move in right after. They did such an amazing job and were able to squeeze me in their busy schedule. Highly recommended to everyone!",
  },
  {
    name: "Johann S.",
    service: { en: "Office cleaning", es: "Limpieza de oficinas" },
    text: "Empire Cleaning is absolutely fantastic! They do an amazing job keeping our commercial space spotless and always go above and beyond in their work. … The team is simply wonderful, professional, reliable, and incredibly friendly.",
  },
  {
    name: "Casey L.",
    service: { en: "Deep cleaning", es: "Limpieza profunda" },
    text: "Jennifer and her team are amazing ! Not only did she do us a huge favor by being so accommodating with a last minute deep clean request, but her professionalism and friendliness was first class. Our apartment was spotless and had never been cleaner !",
  },
] as const;
