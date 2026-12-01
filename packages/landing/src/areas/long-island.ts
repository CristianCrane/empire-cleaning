import { speakSpanish } from "../faqs.ts";
import type { Area } from "./index.ts";

// Long Island's page: Nassau and western Suffolk, one page, as the site
// says where we clean in one phrase (ADR-0039; the user, 2026-12-01: "yes,
// my expectation was merge"). Its title, description and words name the
// counties, so a search for either still finds it
export const longIsland: Area = {
  key: "long-island",
  slug: "long-island",
  name: "Long Island",
  // the counties, not Long Island's own page, which takes in Brooklyn,
  // Queens and the East End we don't go to
  served: [
    {
      name: "Nassau County",
      wiki: "https://en.wikipedia.org/wiki/Nassau_County,_New_York",
    },
    {
      name: "Western Suffolk County",
      wiki: "https://en.wikipedia.org/wiki/Suffolk_County,_New_York",
    },
  ],
  title: "Long Island House Cleaning: Nassau & West Suffolk",
  description:
    "House cleaning across Nassau County and western Suffolk, from Great Neck to Smithtown: deep, recurring, move-out and post-construction. Se habla español.",
  heading: "House cleaning on Long Island",
  intro:
    "We clean homes across Nassau County and western Suffolk, in the towns of Huntington, Babylon, Islip and Smithtown. Long Island homes are bigger than city apartments, with more bedrooms, more bathrooms and often a basement, and we clean them from the attic stairs to the laundry room.",
  places: {
    title: "Where we clean on Long Island",
    list: [
      "Great Neck",
      "Manhasset",
      "Port Washington",
      "Roslyn",
      "Garden City",
      "Mineola",
      "New Hyde Park",
      "Floral Park",
      "Valley Stream",
      "Rockville Centre",
      "Hempstead",
      "Freeport",
      "Long Beach",
      "Westbury",
      "Hicksville",
      "Levittown",
      "Massapequa",
      "Oyster Bay",
      "Huntington",
      "Huntington Station",
      "Cold Spring Harbor",
      "Northport",
      "Melville",
      "Dix Hills",
      "Commack",
      "Babylon",
      "West Babylon",
      "Lindenhurst",
      "Amityville",
      "Deer Park",
      "Bay Shore",
      "Islip",
      "Sayville",
      "Smithtown",
      "Hauppauge",
      "Kings Park",
    ],
    note: "All of Nassau, north shore to south, and Suffolk as far east as Smithtown and Islip. We don't go out to the East End: the Hamptons and the North Fork.",
  },
  homes: {
    title: "Houses with room to clean",
    text: [
      "Most of the homes we clean on Long Island are houses: a Cape in Levittown, a colonial in Garden City or Dix Hills, a high ranch in Commack, a beach house in Long Beach, a waterfront home in Northport or Bay Shore. More rooms and more bathrooms mean a longer visit, and many have a finished basement, a deck, a playroom or a home office besides. When you request a quote, tell us the bedrooms and bathrooms and anything extra you'd like cleaned, and we'll price it for your house.",
      "Houses gather different dirt than apartments: sand tracked in from the beach, mud from the yard, pet hair on every stair. A deep clean first gets to all of it, behind the appliances and along every baseboard. After that, a cleaning plan keeps it there: weekly, bi-weekly or monthly visits, each one 10% off. Skip a visit when you're away or end the plan whenever you need to.",
      "Pets can stay home while we work. Say so when you request a quote, so the crew knows who'll meet them at the door, and tell us about any rooms you'd like left alone.",
    ],
  },
  popular: {
    title: "What Long Island asks us for most",
    list: [
      {
        service: "recurring",
        text: "Weekly or bi-weekly visits for a busy family house, the same day each time: often enough that the house never gets away from you, 10% off every visit.",
      },
      {
        service: "deep",
        text: "Our first visit to most houses, and the one to book before a holiday, a party or a houseful of guests.",
      },
      {
        service: "move",
        text: "Selling, buying or moving out of a rental: an empty house cleaned from top to bottom, ready for the walk-through, the closing or the new owners.",
      },
      {
        service: "post-construction",
        text: "New builds, extensions, new kitchens and finished basements leave dust through the whole house. We clean it from every floor once the builders have gone.",
      },
    ],
  },
  faqs: [
    {
      question: "How far out on Long Island do you go?",
      answer:
        "All of Nassau, and in Suffolk the towns of Huntington, Babylon, Islip and Smithtown. We don't go further east, so the Hamptons and the North Fork are out of our area. If you're on the edge and not sure, call us and ask.",
    },
    {
      question: "Do you clean basements and home offices?",
      answer:
        "Yes. A finished basement is cleaned like any other floor of your home; tell us about it, and any home office, when you request a quote so it's in the price. For an unfinished basement, a garage or anything unusual, say what you need in the note and we'll quote it.",
    },
    {
      question: "How long does a clean take for a bigger house?",
      answer:
        "It depends on the rooms and how much cleaning the house needs. Your quote says how long we'll be there, so you can plan your day around it.",
    },
    {
      question: "Can I keep the same day every week?",
      answer:
        "Yes. A cleaning plan visits on the days you choose, every week, two weeks or month, and you can skip a visit or move it when something comes up.",
    },
    {
      question: "Do I need to be home?",
      answer:
        "No. Tell us how we get in, whether that's a lockbox, a code or a key under the mat, and we'll lock up when we're done.",
    },
    {
      question: "Do you clean new builds?",
      answer:
        "Yes. Once the builders are done, a post-construction clean clears the dust from every floor, and a deep clean or regular visits keep it that way after you move in.",
    },
    speakSpanish,
  ],
};
