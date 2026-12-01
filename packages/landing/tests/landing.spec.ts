import type { Locator, Page } from "@playwright/test";
import { analytics } from "../src/analytics.ts";
import { LANGUAGES, languageNames, messages } from "@empire-cleaning/models";
import { business, businessWords } from "../src/business.ts";
import { pages, pathOf } from "../src/routes.ts";
import { reviews } from "../src/reviews.ts";
import { words } from "../src/words.ts";
import { appUrl } from "../playwright.config.ts";
import {
  emailsTo,
  expect,
  expectAccessible,
  describeTheHome,
  headingOf,
  newEmail,
  test,
} from "./harness.ts";

// every kind of page: the home page, an area, a service, both guides
const everyKindOfPage = [
  "/",
  "/queens/",
  "/services/deep-cleaning/",
  ...pages
    .filter((page) => page.kind === "guide")
    .map((page) => pathOf(page, "en")),
];

// the form loads once its section scrolls into view, and lists the Services
// once they arrive from the API
const openQuoteForm = async (page: Page) => {
  await page.goto("/#quote");
  await expect(
    page.getByRole("radio", { name: /^Standard Clean/ }),
  ).toBeVisible();
};

// the form asks in steps; Next checks the step's required fields, and
// this waits for the next one to show
const next = async (page: Page) => {
  const step = page.getByText(/^Step \d of \d$/);
  const before = await step.textContent();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(step).not.toHaveText(before!);
};

// the first step: the Service asked for
const chooseService = async (page: Page, name = "Standard Clean") => {
  await page.locator("form").getByText(name, { exact: true }).click();
  await next(page);
};

// in the order they appear
const sections = [
  "What we clean",
  "What our clients say",
  "Why Empire",
  "How it works",
  "Request a quote",
  "Save 10% with a cleaning plan",
  "Questions we're asked",
];

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} theme`, () => {
    // dark is something a visitor chooses, remembered on their device
    test.beforeEach(async ({ page }) => {
      if (theme === "dark") {
        await page.addInitScript(() =>
          localStorage.setItem("ec-theme", "dark"),
        );
      }
    });

    test(
      "shows every section",
      { tag: theme === "light" ? "@desktop" : [] },
      async ({ page }) => {
        await page.goto("/");

        await expect(page.getByRole("heading", { level: 1 })).toHaveText(
          headingOf("en"),
        );
        for (const name of sections) {
          await expect(
            page.getByRole("heading", { level: 2, name }),
          ).toBeVisible();
        }
        await expect(page.getByRole("heading", { level: 2 })).toHaveText(
          sections,
        );
      },
    );

    test(
      "has no accessibility violations",
      { tag: theme === "light" ? "@desktop" : [] },
      async ({ page }) => {
        await openQuoteForm(page);
        // each step of the form
        await expectAccessible(page);
        await chooseService(page);
        await expectAccessible(page);
        await page.getByText("Apartment", { exact: true }).click();
        await page
          .getByRole("textbox", { name: "Street address" })
          .fill("41-12 Austin St");
        await page.getByRole("textbox", { name: "City" }).fill("Forest Hills");
        await page.getByRole("textbox", { name: "ZIP code" }).fill("11375");
        await next(page);
        // the Add-ons arrive from the API a moment after the step
        await expect(
          page.getByRole("group", { name: "Any extras?" }),
        ).toBeVisible();
        await expectAccessible(page);
        await describeTheHome(page);
        await next(page);
        await expect(
          page.getByRole("textbox", { name: "Full name" }),
        ).toBeVisible();
        await expectAccessible(page);
      },
    );
  });
}

test(
  "everything reads and works without JavaScript",
  { tag: "@smoke" },
  async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");

    for (const name of sections) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(
      page
        .getByRole("link", { name: `Call ${business.phone.display}` })
        .first(),
    ).toHaveAttribute("href", business.phone.href);
    // every review is there to swipe through, without buttons that do nothing
    await expect(
      page.getByRole("group", { name: `1 of ${reviews.length}` }),
    ).toContainText(reviews[0].text);
    await expect(page.locator("#reviews figure")).toHaveCount(reviews.length);
    await expect(
      page.getByRole("button", { name: "Next review" }),
    ).toBeHidden();
    // no form that couldn't send anything: the Quote section offers the phone
    await expect(page.locator("#quote form")).toBeHidden();
    await expect(
      page.getByText("and we'll put your Quote together"),
    ).toBeVisible();
    await context.close();
  },
);

test.describe("requesting a Quote", () => {
  // steps 1 and 2: a Standard Clean, then what and where
  const fillWhere = async (page: Page, zip = "11375") => {
    await chooseService(page);
    await page.getByText("Apartment", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "Street address" })
      .fill("41-12 Austin St");
    await page.getByRole("textbox", { name: "City" }).fill("Forest Hills");
    await page.getByRole("textbox", { name: "ZIP code" }).fill(zip);
  };

  // the last step: who's asking
  const fillDetails = async (page: Page, email: string) => {
    await page.getByRole("textbox", { name: "Full name" }).fill("Casey Client");
    await page.getByRole("textbox", { name: "Email" }).fill(email);
    await page.getByRole("textbox", { name: "Phone" }).fill("(646) 555-0100");
  };

  // every step, a home in moderate condition
  const fillIn = async (page: Page, email: string, zip = "11375") => {
    await fillWhere(page, zip);
    await next(page);
    await describeTheHome(page);
    await next(page);
    await fillDetails(page, email);
  };

  test(
    "a Guest sends it and is told where the Quote will go",
    { tag: "@smoke" },
    async ({ page }) => {
      const email = newEmail();
      await openQuoteForm(page);
      await fillWhere(page);
      await next(page);
      await describeTheHome(page, { condition: "Heavy" });
      await page
        .getByText("After my first clean, I'd like regular visits", {
          exact: false,
        })
        .click();
      await next(page);
      await fillDetails(page, email);

      await page.getByRole("button", { name: "Request a quote" }).click();

      await expect(
        page.getByText("Thanks, we've got your request"),
      ).toBeVisible();
      await expect(
        page.getByText(`We'll email your quote to ${email}`),
      ).toBeVisible();
      const [receipt] = await emailsTo(email);
      expect(receipt?.subject).toBe("We got your request for a quote");
    },
  );

  test("names each address field for the browser, so it can fill them in", async ({
    page,
  }) => {
    await openQuoteForm(page);
    await fillWhere(page);

    for (const [name, token] of [
      ["Street address", "address-line1"],
      ["Apartment or unit (optional)", "address-line2"],
      ["City", "address-level2"],
      ["ZIP code", "postal-code"],
    ] as const) {
      await expect(page.getByRole("textbox", { name })).toHaveAttribute(
        "autocomplete",
        token,
      );
    }
  });

  test("says which page it was sent from, and the link the visit began with", async ({
    page,
  }) => {
    const email = newEmail();
    // a visit from the Google Business Profile's link, asking from another
    // page
    await page.goto("/?utm_source=gbp&utm_medium=profile");
    await expect(
      page.getByRole("radio", { name: /^Standard Clean/ }),
    ).toBeVisible();
    await page.goto("/queens/#quote");
    await expect(
      page.getByRole("radio", { name: /^Standard Clean/ }),
    ).toBeVisible();
    await fillIn(page, email);

    const sent = page.waitForRequest(/\/api\/quotes\/ask$/);
    await page.getByRole("button", { name: "Request a quote" }).click();

    expect((await sent).postDataJSON().source).toEqual({
      page: "/queens/",
      utmSource: "gbp",
      utmMedium: "profile",
      utmCampaign: null,
    });
    await expect(
      page.getByText("Thanks, we've got your request"),
    ).toBeVisible();
  });

  test("a visit from no tagged link sends just the page", async ({ page }) => {
    const email = newEmail();
    await openQuoteForm(page);
    await fillIn(page, email);

    const sent = page.waitForRequest(/\/api\/quotes\/ask$/);
    await page.getByRole("button", { name: "Request a quote" }).click();

    expect((await sent).postDataJSON().source).toEqual({
      page: "/",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
    });
  });

  test("the API's explanation shows beside the field", async ({ page }) => {
    const email = newEmail();
    await openQuoteForm(page);
    await fillIn(page, email, "1137");

    await page.getByRole("button", { name: "Request a quote" }).click();

    // back on the step with the field, which takes the focus, so its
    // explanation is in view however far down the step it sits
    const zip = page.getByRole("textbox", { name: "ZIP code" });
    await expect(zip).toHaveAttribute("aria-invalid", "true");
    await expect(zip).toHaveAccessibleDescription(/Enter a 5-digit ZIP code/);
    await expect(zip).toBeFocused();
    await expect(zip).toBeInViewport();
    expect(await emailsTo(email)).toEqual([]);
  });

  test("asking too often says how long to wait (#32)", async ({ page }) => {
    const email = newEmail();
    // the server's limits are off in dev; it would answer like this
    await page.route("**/api/quotes/ask", (route) =>
      route.fulfill({
        status: 429,
        headers: { "retry-after": "720" },
        json: {
          message:
            "Too many tries. Please try again in 12 minutes, or call us on (646) 320-9076.",
        },
      }),
    );
    await openQuoteForm(page);
    await fillIn(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();

    await expect(
      page.getByText(
        "Too many tries. Please try again in 12 minutes, or call us on (646) 320-9076.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Full name" }),
    ).toBeVisible();
  });

  test("an answer that can't be read says it didn't go through, and can be sent again", async ({
    page,
  }) => {
    const email = newEmail();
    // a page in front of the API (a proxy's own "too many requests"), not JSON
    await page.route("**/api/quotes/ask", (route) =>
      route.fulfill({
        status: 429,
        contentType: "text/html",
        body: "<html><body>Too many requests</body></html>",
      }),
    );
    await openQuoteForm(page);
    await fillIn(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();

    await expect(
      page.getByText(/^Your request didn't go through\./),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Request a quote" }),
    ).toBeEnabled();
  });

  test("the field for bots is out of sight and reach, and sent only if filled (#32)", async ({
    page,
  }) => {
    const email = newEmail();
    await openQuoteForm(page);
    await fillIn(page, email);

    const field = page.locator('input[name="website"]');
    await expect(field).not.toBeInViewport();
    await expect(field).toHaveAttribute("tabindex", "-1");
    await expect(page.getByRole("textbox", { name: /website/i })).toHaveCount(
      0,
    );
    const sent = page.waitForRequest(/\/api\/quotes\/ask$/);
    await page.getByRole("button", { name: "Request a quote" }).click();

    expect((await sent).postDataJSON()).not.toHaveProperty("website");
  });

  test("asking again about the same home is thanked, and the inbox told a Quote is on its way", async ({
    page,
  }) => {
    const email = newEmail();
    await openQuoteForm(page);
    await fillIn(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();
    await expect(
      page.getByText("Thanks, we've got your request"),
    ).toBeVisible();

    await page.reload();
    await openQuoteForm(page);
    await fillIn(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();

    // anyone could have typed it, so the page says what it says to anyone,
    // and only the Client's inbox why (#243)
    await expect(
      page.getByText("Thanks, we've got your request"),
    ).toBeVisible();
    const mail = await emailsTo(email);
    expect(mail.map((m) => m.subject)).toEqual([
      "We got your request for a quote",
      "About your request for a quote",
    ]);
    expect(mail[1]!.text).toContain(
      "You've already asked us for a quote for 41-12 Austin St, Forest Hills, 11375.",
    );
  });

  test("the Add-ons are the last Service chosen's, even when the first one's come late", async ({
    page,
  }) => {
    // the first Service's extras are held back until the next one's are in
    let answerLate!: () => Promise<void>;
    let firstUrl = "";
    const held = new Promise<void>((resolve) => {
      void page.route("**/api/price-list/add-ons?*", async (route) => {
        if (firstUrl) return route.fallback();
        firstUrl = route.request().url();
        answerLate = () =>
          route.fulfill({
            json: [{ key: "from-before", name: "From the first Service" }],
          });
        resolve();
      });
    });
    await openQuoteForm(page);
    const form = page.locator("form");
    await form.getByText("Standard Clean", { exact: true }).click();
    await held;
    const second = page.waitForResponse(
      (r) =>
        r.url().includes("/api/price-list/add-ons?") && r.url() !== firstUrl,
    );
    await form.getByText("Deep Clean", { exact: true }).click();
    await second;
    const late = page.waitForResponse(firstUrl);
    await answerLate();
    await late;

    await next(page);
    await page.getByText("Apartment", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "Street address" })
      .fill("41-12 Austin St");
    await page.getByRole("textbox", { name: "City" }).fill("Forest Hills");
    await page.getByRole("textbox", { name: "ZIP code" }).fill("11375");
    await next(page);
    const extras = page.getByRole("group", { name: "Any extras?" });
    await expect(extras.getByRole("checkbox").first()).toBeVisible();
    await expect(extras.getByText("From the first Service")).toHaveCount(0);
  });

  test("Add-ons refused on sending are asked for again, for the Service chosen by then", async ({
    page,
  }) => {
    const email = newEmail();
    // an extra withdrawn since the form loaded: the server would answer so
    await page.route("**/api/quotes/ask", (route) =>
      route.fulfill({
        status: 400,
        json: { details: [{ path: "addOns.0", issue: "No longer offered" }] },
      }),
    );
    // the extras asked for again after the refusal are held back
    let asked = 0;
    let answerLate!: () => Promise<void>;
    let heldUrl = "";
    const held = new Promise<void>((resolve) => {
      void page.route("**/api/price-list/add-ons?*", async (route) => {
        if (++asked !== 2) return route.fallback();
        heldUrl = route.request().url();
        answerLate = () =>
          route.fulfill({
            json: [{ key: "from-before", name: "From the first Service" }],
          });
        resolve();
      });
    });
    await openQuoteForm(page);
    await fillWhere(page);
    await next(page);
    await page
      .getByRole("group", { name: "Any extras?" })
      .getByText("Inside the fridge")
      .click();
    await describeTheHome(page);
    await next(page);
    await fillDetails(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();
    await expect(
      page.getByText(
        "Some of the extras you chose are no longer offered. Please check your choices.",
      ),
    ).toBeVisible();
    await held;

    // back to the start, for another Service, before the answer comes
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Back" }).click();
    const deep = page.waitForResponse(
      (r) =>
        r.url().includes("/api/price-list/add-ons?") && r.url() !== heldUrl,
    );
    await page.locator("form").getByText("Deep Clean", { exact: true }).click();
    await deep;
    const late = page.waitForResponse(heldUrl);
    await answerLate();
    await late;
    await next(page);
    await next(page);

    const extras = page.getByRole("group", { name: "Any extras?" });
    await expect(extras.getByRole("checkbox").first()).toBeVisible();
    await expect(extras.getByText("From the first Service")).toHaveCount(0);
  });

  test("Add-ons are offered by name, with no prices, and can be chosen", async ({
    page,
  }) => {
    const email = newEmail();
    await openQuoteForm(page);
    await fillWhere(page);
    await next(page);
    const extras = page.getByRole("group", { name: "Any extras?" });
    await expect(extras.getByRole("checkbox")).toHaveCount(4);
    await expect(extras).not.toContainText("$");

    await extras.getByText("Inside the fridge").click();
    await expect(
      extras.getByRole("checkbox", { name: "Inside the fridge" }),
    ).toBeChecked();
    await describeTheHome(page);
    await next(page);
    await fillDetails(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();

    await expect(
      page.getByText("Thanks, we've got your request"),
    ).toBeVisible();
  });

  test("a Service like Painting asks only what it needs: a rough area, no Condition or visits", async ({
    page,
  }) => {
    const email = newEmail();
    await openQuoteForm(page);
    // the Service chosen says what it is
    await page.locator("form").getByText("Painting", { exact: true }).click();
    await expect(page.getByText(/^Walls, ceilings and trim/)).toBeVisible();
    await next(page);
    // offered for homes and businesses alike
    await expect(page.getByText("A business", { exact: true })).toBeVisible();
    await page.getByText("Apartment", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "Street address" })
      .fill("41-12 Austin St");
    await page.getByRole("textbox", { name: "City" }).fill("Forest Hills");
    await page.getByRole("textbox", { name: "ZIP code" }).fill("11375");
    await next(page);

    await expect(page.getByText("How much cleaning does it need?")).toHaveCount(
      0,
    );
    await expect(page.getByText(/regular visits/)).toHaveCount(0);
    // nor its rooms, which only price cleaning
    await expect(page.getByText("Bedrooms", { exact: true })).toHaveCount(0);
    await page
      .getByRole("textbox", { name: "Area in sq ft (optional)" })
      .fill("350");
    await next(page);
    await fillDetails(page, email);
    await page.getByRole("button", { name: "Request a quote" }).click();

    await expect(
      page.getByText(`We'll email your quote to ${email}`),
    ).toBeVisible();
  });

  test("a business asks for its premises to be cleaned on chosen days", async ({
    page,
  }) => {
    const email = newEmail();
    await openQuoteForm(page);
    // for business premises alone, so where is all the next step asks
    await chooseService(page, "Commercial cleaning");
    await expect(page.getByText("Apartment", { exact: true })).toHaveCount(0);
    await page
      .getByRole("textbox", { name: "Street address" })
      .fill("200 Park Ave S");
    await page.getByRole("textbox", { name: "City" }).fill("New York");
    await page.getByRole("textbox", { name: "ZIP code" }).fill("10003");
    await next(page);
    // a Site Visit finds these, so they aren't asked
    await expect(page.getByText("How much cleaning does it need?")).toHaveCount(
      0,
    );
    await expect(page.getByRole("group", { name: "Any extras?" })).toHaveCount(
      0,
    );
    await page.getByRole("button", { name: /Type of business/ }).click();
    await page.getByRole("option", { name: "Medical" }).click();
    // how often, unsaid until they say it
    await page.getByText("Regularly", { exact: true }).click();
    await page.getByText("Tue", { exact: true }).click();
    await page.getByText("Thu", { exact: true }).click();
    await page.getByRole("button", { name: /Preferred start time/ }).click();
    await page.getByRole("option", { name: "7:30 PM" }).click();
    await next(page);
    await page
      .getByRole("textbox", { name: "Business name" })
      .fill("Acme Dental");
    await fillDetails(page, email);

    await page.getByRole("button", { name: "Request a quote" }).click();

    await expect(
      page.getByText(`We'll email your quote to ${email}`),
    ).toBeVisible();
    const [receipt] = await emailsTo(email);
    expect(receipt?.text).toContain("200 Park Ave S, New York, 10003");
  });

  test("required details are asked for before anything is sent", async ({
    page,
  }) => {
    await openQuoteForm(page);

    await page.getByRole("button", { name: "Next", exact: true }).click();

    // still on the first step, then the second
    await expect(page.getByText("Step 1 of 4")).toBeVisible();
    await chooseService(page);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "Street address" }),
    ).toHaveAttribute("aria-invalid", "true");
    await page.getByRole("button", { name: "Back" }).click();
    await fillWhere(page);
    await next(page);
    // nothing said for them about the home: each answer's asked for
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    for (const condition of ["Light", "Moderate", "Heavy"]) {
      await expect(
        page.getByRole("radio", { name: condition }),
      ).not.toBeChecked();
    }
    await expect(
      page.getByRole("textbox", { name: "Bedrooms" }),
    ).toHaveAttribute("aria-invalid", "true");
    await describeTheHome(page);
    await next(page);
    await page.getByRole("button", { name: "Request a quote" }).click();
    await expect(
      page.getByRole("textbox", { name: "Full name" }),
    ).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Thanks, we've got your request")).toHaveCount(
      0,
    );
  });
});

test.describe("reviews", () => {
  // the smooth scroll most visitors get: under reduced motion, the tests'
  // default (playwright.config.ts), the buttons jump instead
  test.use({ reducedMotion: "no-preference" });
  const review = (page: Page, i: number) =>
    page.getByRole("group", { name: `${i} of ${reviews.length}` });

  test("show one at a time, stepping through with Previous and Next", async ({
    page,
  }) => {
    await page.goto("/#reviews");
    const count = page.locator("#reviews [data-count]");
    await expect(count).toHaveText(`1 of ${reviews.length}`);
    await expect(review(page, 1)).toBeInViewport({ ratio: 0.9 });
    await expect(review(page, 2)).not.toBeInViewport();

    await page.getByRole("button", { name: "Next review" }).click();
    await expect(count).toHaveText(`2 of ${reviews.length}`);
    await expect(review(page, 2)).toBeInViewport({ ratio: 0.9 });
    await expect(review(page, 1)).not.toBeInViewport();
  });

  test("wrap round at either end", async ({ page }) => {
    await page.goto("/#reviews");
    const count = page.locator("#reviews [data-count]");

    await page.getByRole("button", { name: "Previous review" }).click();
    await expect(count).toHaveText(`${reviews.length} of ${reviews.length}`);
    await expect(review(page, reviews.length)).toBeInViewport({ ratio: 0.9 });

    await page.getByRole("button", { name: "Next review" }).click();
    await expect(count).toHaveText(`1 of ${reviews.length}`);
  });

  test("link to all our reviews on Google", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByRole("link", { name: "Read all our reviews on Google" }),
    ).toHaveAttribute("href", business.social.google.href);
  });
});

test("the only JavaScript is the theme toggle, the Quote form and the reviews' buttons", async ({
  page,
}) => {
  await page.goto("/");

  // the reviews' buttons are a few lines of plain script, not an island
  const islands = page.locator("astro-island");
  await expect(islands).toHaveCount(2);
  expect(
    await islands.evaluateAll((all) =>
      all.map((i) => i.getAttribute("component-export") ?? "").sort(),
    ),
  ).toEqual(["QuoteForm", "ThemeToggleIn"]);
});

// built with no PUBLIC_CF_ANALYTICS_TOKEN, as dev and the test site are: the
// analytics a token would bring (src/analytics.ts) are neither loaded nor
// allowed
test("a build with no analytics token has no beacon, and its CSP allows none", async ({
  page,
}) => {
  const withToken = analytics("any")!;
  await page.goto("/");

  await expect(page.locator(`script[src="${withToken.beacon}"]`)).toHaveCount(
    0,
  );
  const csp = await page
    .locator('meta[http-equiv="content-security-policy"]')
    .getAttribute("content");
  for (const source of [...withToken.scriptSrc, ...withToken.connectSrc])
    expect(csp).not.toContain(source);
});

test("a chosen theme applies straight away and is remembered", async ({
  page,
}) => {
  await page.goto("/");
  // the toggle hydrates once the browser is idle; Astro drops "ssr" when it has
  await expect(
    page.locator(`astro-island[component-export="ThemeToggleIn"]`),
  ).not.toHaveAttribute("ssr");
  await page.getByRole("button", { name: "Dark theme" }).click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test.describe("on a device set to dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("the page is still light until the visitor chooses dark", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    const scheme = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    expect(scheme).toBe("light");
  });
});

test.describe("the Quote form, as it loads", () => {
  // the Services slow to arrive, as on a poor connection
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/services/on-offer", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
  });

  test(
    "holds its room, so nothing moves when it arrives",
    { tag: "@desktop" },
    async ({ page }) => {
      await page.goto("/#quote");
      const height = () =>
        page
          .locator("#quote")
          .evaluate((el) => el.getBoundingClientRect().height);
      // drawn in the page from the start, its tiles blank
      await expect(page.locator("#quote [aria-busy]")).toBeVisible();
      const before = await height();
      // from once the page's fonts are in: on a busy machine they land after
      // the first paint and move text all down the page, which isn't the
      // form arriving (#593's CI)
      const settled = await page.evaluate(async () => {
        await document.fonts.ready;
        return performance.now();
      });
      expect(
        await page.getByRole("radio", { name: /^Standard Clean/ }).count(),
        "the Services arrived before the page settled",
      ).toBe(0);

      await expect(
        page.getByRole("radio", { name: /^Standard Clean/ }),
      ).toBeVisible();
      expect(await height()).toBeCloseTo(before, 0);

      // and the browser saw no layout shift worth the name
      const shift = await page.evaluate(
        (settled) =>
          new Promise<{ total: number; moved: string[] }>((resolve) => {
            let total = 0;
            const moved: string[] = [];
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries() as (PerformanceEntry & {
                value: number;
                sources: { node?: Node }[];
              })[]) {
                if (entry.startTime < settled) continue;
                total += entry.value;
                for (const { node } of entry.sources)
                  moved.push(
                    (node as Element | undefined)?.closest?.("[id]")?.id ??
                      node?.nodeName ??
                      "?",
                  );
              }
            }).observe({ type: "layout-shift", buffered: true });
            setTimeout(() => resolve({ total, moved }), 100);
          }),
        settled,
      );
      expect(shift.total, `moved: ${shift.moved.join(", ")}`).toBeLessThan(
        0.01,
      );
    },
  );

  test("can't be used before it's ready", async ({ browser }) => {
    // the page as drawn, before its script runs
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    const form = page.locator("#quote form");
    // inert, whatever shows
    expect(await form.evaluate((f) => f.closest("[inert]") !== null)).toBe(
      true,
    );
    await context.close();
  });
});

test("Sign in in the header leads to the app, on a phone too, saying the page's language", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Sign in" }),
  ).toHaveAttribute("href", `${appUrl}/?lang=en`);
  // the app's sign-in screens follow it (ADR-0025), and the design
  // system's own words follow the page
  await page.goto("/es/");
  const banner = page.getByRole("banner");
  await expect(
    banner.getByRole("link", { name: "Iniciar sesión" }),
  ).toHaveAttribute("href", `${appUrl}/?lang=es`);
  await expect(
    banner.getByRole("button", { name: "Tema oscuro" }),
  ).toBeVisible();
});

test("Request a Quote leads to the quote section", async ({ page }) => {
  await page.goto("/");

  await page
    .getByRole("main")
    .getByRole("link", { name: "Request a quote" })
    .click();

  await expect(page).toHaveURL(/#quote$/);
  await expect(
    page.getByRole("heading", { level: 2, name: "Request a quote" }),
  ).toBeInViewport();
});

test(
  "fits the screen without sideways scrolling",
  { tag: "@desktop" },
  async ({ page }) => {
    await page.goto("/");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  },
);

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const textAlign = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => getComputedStyle(el).textAlign);

  test("How it works' steps are centred, on a phone and three across", async ({
    page,
  }) => {
    await page.goto("/");
    const step = page.locator("#how-it-works li").first();
    const centred = () =>
      step.evaluate((li) => {
        const number = li.querySelector("span")!.getBoundingClientRect();
        const box = li.getBoundingClientRect();
        return {
          align: getComputedStyle(li).textAlign,
          // the number's middle is the step's middle
          numberCentred:
            Math.abs(
              number.left + number.width / 2 - (box.left + box.width / 2),
            ) < 1,
        };
      });
    expect(await centred()).toEqual({ align: "center", numberCentred: true });

    await page.setViewportSize({ width: 1280, height: 900 });
    expect(await centred()).toEqual({ align: "center", numberCentred: true });
  });

  test("the footer is centred, its policies and © too", async ({ page }) => {
    await page.goto("/");
    for (const part of [
      "footer > div:first-of-type",
      "footer > div:last-of-type",
    ]) {
      expect(await textAlign(page, part)).toBe("center");
    }
  });
});

test("an intro is centred under its title at every width", async ({ page }) => {
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const intro = page.locator("#quote-title + p");
    expect(await intro.evaluate((p) => getComputedStyle(p).textAlign)).toBe(
      "center",
    );
  }
});

test("from a tablet, the footer has the areas left, the logo in the middle and the details right, level, then the © centred under them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  const footer = page.locator("footer");
  const box = async (part: Locator) => (await part.boundingBox())!;
  const [areas, logo, details, copyright, row] = await Promise.all([
    box(footer.getByRole("navigation", { name: "Areas we serve" })),
    box(footer.getByRole("img", { name: business.brand })),
    box(footer.locator("> div:first-of-type > :last-child")),
    box(footer.getByText(/^©/)),
    box(footer.locator("> div:first-of-type")),
  ]);
  const middle = (b: { y: number; height: number }) => b.y + b.height / 2;
  const centre = (b: { x: number; width: number }) => b.x + b.width / 2;

  expect(areas.x + areas.width).toBeLessThan(logo.x);
  expect(logo.x + logo.width).toBeLessThan(details.x);
  expect(centre(logo)).toBeCloseTo(centre(row), 0);
  expect(middle(areas)).toBeCloseTo(middle(details), 0);
  expect(middle(logo)).toBeCloseTo(middle(details), 0);
  expect(copyright.y).toBeGreaterThan(row.y + row.height);
  expect(centre(copyright)).toBeCloseTo(centre(row), 0);
});

test("every Why Empire point is a card alike", async ({ page }) => {
  await page.goto("/");

  const points = page.locator("#why-empire li");
  await expect(points).toHaveCount(4);
  const borders = await points.evaluateAll((all) =>
    all.map((li) => getComputedStyle(li).borderTopWidth),
  );
  expect(borders.every((b) => b === borders[0] && b !== "0px")).toBe(true);
});

for (const path of everyKindOfPage) {
  test(`${path}'s bands alternate, plain and raised, the form on a raised one`, async ({
    page,
  }) => {
    await page.goto(path);

    const raised = await page
      .locator("main > section")
      .evaluateAll((all) =>
        all.map(
          (s) => getComputedStyle(s).backgroundColor !== "rgba(0, 0, 0, 0)",
        ),
      );
    // the hero first, plain, then each the other of the one before
    expect(raised).toEqual(raised.map((_, i) => i % 2 === 1));
    // the form's tiles are drawn for a raised band; a guide with an odd
    // number of parts puts it on a plain one
    expect(
      await page
        .locator("#quote")
        .evaluate((s) => getComputedStyle(s).backgroundColor),
    ).not.toBe("rgba(0, 0, 0, 0)");
  });
}

// every page imports the footer on its own, a policy and the 404 too
for (const path of [
  ...everyKindOfPage,
  pathOf({ kind: "legal", legal: "privacy" }, "en"),
  "/no-such-page",
]) {
  test(`${path}'s foot links the business on Facebook, Instagram, Yelp and Google, each in a new tab`, async ({
    page,
  }) => {
    await page.goto(path);

    for (const { name, href } of Object.values(business.social)) {
      const link = page
        .locator("footer")
        .getByRole("link", { name: `Empire Cleaning on ${name}` });
      await expect(link).toHaveAttribute("href", href);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener");
    }
  });

  test(`${path}'s foot links the Privacy policy and the Terms of service`, async ({
    page,
  }) => {
    await page.goto(path);

    const policies = page
      .locator("footer")
      .getByRole("navigation", { name: "Policies" });
    for (const [legal, name] of [
      ["privacy", "Privacy policy"],
      ["terms", "Terms of service"],
    ] as const) {
      await expect(
        policies.getByRole("link", { name, exact: true }),
      ).toHaveAttribute("href", pathOf({ kind: "legal", legal }, "en"));
    }
  });
}

test.describe("the hero", () => {
  // phones, a tablet, laptops (the words move beside the logo at 1024), a
  // wide desktop
  for (const width of [360, 430, 768, 1024, 1280, 1440, 1920]) {
    test(`keeps its background's details clear of the words at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const hero = page.locator("section").first();
      const words = hero.locator("[data-hero-words]");
      const heroBox = await hero.boundingBox();
      // where the words are: each line of text and each button. Not the box
      // they sit in: a balanced heading leaves its box's corners empty, and
      // a detail may cross those
      const areas = await words.evaluate((el) => {
        const rects: DOMRect[] = [];
        const range = document.createRange();
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = texts.nextNode(); n; n = texts.nextNode()) {
          if (!n.textContent?.trim()) continue;
          range.selectNodeContents(n);
          rects.push(...range.getClientRects());
        }
        for (const a of el.querySelectorAll("a")) {
          rects.push(a.getBoundingClientRect());
        }
        return rects.map(({ x, y, width: w, height: h }) => ({ x, y, w, h }));
      });

      // the background alone, the words hidden and their place kept; then
      // without its details (city, arcs, ripples, swoosh, glints), just
      // the soft light
      await words.evaluate((el) => (el.style.visibility = "hidden"));
      const withDetails = (await hero.screenshot()).toString("base64");
      await hero
        .locator("[data-backdrop-detail]")
        .evaluate((el) => (el.style.visibility = "hidden"));
      const plain = (await hero.screenshot()).toString("base64");

      // how far any pixel where the words sit is changed by the details, per
      // colour channel (0 to 255)
      const stray = await page.evaluate(
        async ({ withDetails, plain, areas }) => {
          const canvasOf = async (shot: string) => {
            const img = new Image();
            img.src = `data:image/png;base64,${shot}`;
            await img.decode();
            const canvas = new OffscreenCanvas(img.width, img.height);
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(img, 0, 0);
            return ctx;
          };
          const [a, b] = [await canvasOf(withDetails), await canvasOf(plain)];
          const scale = a.canvas.width / window.innerWidth;
          let most = 0;
          for (const { x, y, w, h } of areas) {
            const at = (ctx: OffscreenCanvasRenderingContext2D) =>
              ctx.getImageData(
                Math.round(x * scale),
                Math.round(y * scale),
                Math.round(w * scale),
                Math.round(h * scale),
              ).data;
            const [p, q] = [at(a), at(b)];
            for (let i = 0; i < p.length; i += 4) {
              for (let c = 0; c < 3; c++) {
                most = Math.max(most, Math.abs(p[i + c]! - q[i + c]!));
              }
            }
          }
          return most;
        },
        {
          withDetails,
          plain,
          areas: areas.map((r) => ({
            ...r,
            x: r.x - heroBox!.x,
            y: r.y - heroBox!.y,
          })),
        },
      );
      expect(stray).toBeLessThanOrEqual(8);
    });
  }

  test("is centred up to a laptop, and beside the logo from there", async ({
    page,
  }) => {
    const align = () =>
      page
        .getByRole("heading", { level: 1 })
        .evaluate((h) => getComputedStyle(h).textAlign);

    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/");
    expect(await align()).toBe("center");

    await page.setViewportSize({ width: 1280, height: 900 });
    expect(await align()).toBe("left");
  });

  // a stranger's first view, on a phone, a tablet and a laptop: what we
  // clean and where, and both ways in, whole, with no strip above them: the
  // hero starts at the page's top, the header's actions over it, and its
  // words start under them
  for (const lang of LANGUAGES) {
    for (const [width, height] of [
      [390, 844],
      [768, 1024],
      [1280, 800],
    ] as const) {
      test(
        `shows what we clean and where, and both ways in, in the first view, in ${languageNames[lang]} at ${width}px`,
        { tag: width >= 1024 ? "@desktop" : [] },
        async ({ page }) => {
          await page.setViewportSize({ width, height });
          await page.goto(pathOf({ kind: "home" }, lang));
          const hero = page.locator("section").first();

          for (const part of [
            hero.getByRole("heading", { level: 1 }),
            hero.getByRole("link", { name: messages[lang].REQUEST_A_QUOTE }),
            hero.getByRole("link", {
              name: words[lang].call(business.phone.display),
            }),
          ]) {
            await expect(part).toBeInViewport({ ratio: 1 });
          }
          const top = (await hero.boundingBox())!;
          const header = (await page.locator("header").boundingBox())!;
          expect(top.y).toBe(0);
          expect(header.y).toBe(0);
          expect(
            await hero.evaluate((el) => getComputedStyle(el).paddingTop),
          ).toBe(`${header.height}px`);
        },
      );
    }
  }
});

test.describe("search engines", () => {
  test("get a title, description and link preview", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle(businessWords.en.title);
    const meta = (selector: string) =>
      page.locator(selector).getAttribute("content");
    expect(await meta('meta[name="description"]')).toBe(
      businessWords.en.description,
    );
    expect(await meta('meta[property="og:title"]')).toBe(
      businessWords.en.title,
    );
    expect(await meta('meta[property="og:url"]')).toBe(business.url);
    expect(await meta('meta[property="og:image"]')).toBe(
      `${business.url}og-image.png`,
    );
    // the picture itself ships with the site
    expect((await page.request.get("/og-image.png")).ok()).toBe(true);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      business.url,
    );
  });

  test("get the business's details as structured data", async ({ page }) => {
    await page.goto("/");

    const data = JSON.parse(
      (await page
        .locator('script[type="application/ld+json"]')
        .textContent()) ?? "",
    );
    const [place, site] = data["@graph"];
    expect(place).toMatchObject({
      "@type": "HomeAndConstructionBusiness",
      "@id": `${business.url}#business`,
      name: business.brand,
      legalName: business.name,
      telephone: business.phone.e164,
      url: business.url,
      openingHoursSpecification: {
        dayOfWeek: [
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
        ],
        opens: "08:00",
        closes: "18:00",
      },
      knowsLanguage: ["en", "es"],
    });
    expect(place.areaServed.map((a: { name: string }) => a.name)).toEqual([
      "Queens",
      "Brooklyn",
      "Manhattan",
      "Nassau County",
      "Western Suffolk County",
    ]);
    // each area says which place it is
    for (const area of place.areaServed) {
      expect(area.sameAs).toMatch(/^https:\/\/en\.wikipedia\.org\/wiki\//);
    }
    // and the business, by its pages elsewhere (#178)
    expect(place.sameAs).toEqual(
      Object.values(business.social).map(({ href }) => href),
    );
    expect(place.hasOfferCatalog.itemListElement).toHaveLength(8);
    // Google ignores, and may penalise, a business's own reviews marked up
    expect(place).not.toHaveProperty("aggregateRating");
    expect(place).not.toHaveProperty("review");
    // the logo and the picture it names ship with the site
    for (const url of [place.logo, place.image]) {
      expect((await page.request.get(new URL(url).pathname)).ok()).toBe(true);
    }
    expect(site).toMatchObject({
      "@type": "WebSite",
      url: business.url,
      publisher: { "@id": place["@id"] },
    });
  });

  test("read what we do and where in the heading, and the Spanish", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      headingOf("en"),
    );
    // where we clean, in the heading's one phrase, each place a link to its
    // page (areas.spec.ts), and said in the footer only as those links
    // (#592's U6)
    await expect(page.locator("#why-empire li p").first()).toHaveText(
      `${business.area.en}.`,
    );
    await expect(page.locator("footer")).not.toContainText(business.area.en);
    // the Spanish said once, in the footer, not in the area's card (U3)
    await expect(page.locator('footer [lang="es"]')).toHaveText(
      "Se habla español",
    );
    await expect(page.locator("footer")).toContainText(businessWords.en.hours);

    // the Spanish card builds the same phrase from the areas' Spanish names
    await page.goto("/es/");
    await expect(page.locator("#why-empire li p").first()).toHaveText(
      `${business.area.es}.`,
    );
  });

  test("get icons for the tab, the home screen and the results", async ({
    page,
  }) => {
    await page.goto("/");

    for (const selector of [
      'link[rel="icon"][type="image/svg+xml"]',
      'link[rel="icon"][sizes="48x48"]',
      'link[rel="apple-touch-icon"]',
      'link[rel="manifest"]',
    ]) {
      const href = await page.locator(selector).getAttribute("href");
      expect((await page.request.get(href ?? "")).ok(), selector).toBe(true);
    }
    const manifest = await (await page.request.get("/site.webmanifest")).json();
    for (const { src } of manifest.icons) {
      expect((await page.request.get(src)).ok(), src).toBe(true);
    }
  });

  test("get a 404 for an address that isn't a page", async ({ page }) => {
    const response = await page.goto("/no-such-page");

    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle("Page not found | Empire Cleaning");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Request a quote" }),
    ).toHaveAttribute("href", "/#quote");
    await expect(
      page.getByRole("link", { name: `Call ${business.phone.display}` }),
    ).toHaveAttribute("href", business.phone.href);
  });

  test("find the page through robots.txt and the sitemap", async ({
    request,
  }) => {
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toContain(`Sitemap: ${business.url}sitemap-index.xml`);

    const index = await request.get("/sitemap-index.xml");
    expect(index.ok()).toBe(true);
    const sitemap = await (await request.get("/sitemap-0.xml")).text();
    expect(sitemap).toContain(`<loc>${business.url}</loc>`);
    expect(sitemap).not.toContain("404");
  });
});
