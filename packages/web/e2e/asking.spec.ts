import type { Page } from "@playwright/test";
import {
  signedInAs,
  createStaff,
  expect,
  expectAccessible,
  nextStep,
  chooseService,
  describeTheHome,
  requestQuoteAsGuest,
  test,
  expectCurrentSection,
  goTo,
  signInLinkFor,
  eachTheme,
  openTheHome,
  pageAction,
} from "./harness.ts";

const casey = { name: "Casey Client", email: "casey@example.com" };
const officeStaff = {
  email: "olive@example.com",
  name: "Olive Owner",
  roles: ["office_staff" as const],
};

const signInAs = (page: Page, email: string) => signedInAs(page, email);

// the shared form's first step for a new home: what and where
const describeNewHome = async (
  page: Page,
  { zip = "11375", street = "35-06 Ditmars Blvd", unit = "" } = {},
) => {
  await page.getByText("Apartment", { exact: true }).click();
  await page.getByRole("textbox", { name: "Street address" }).fill(street);
  if (unit) {
    await page.getByRole("textbox", { name: /^Apartment or unit/ }).fill(unit);
  }
  await page.getByRole("textbox", { name: "City" }).fill("Forest Hills");
  await page.getByRole("textbox", { name: "ZIP code" }).fill(zip);
};

test(
  "someone who signed up first becomes a Client by asking for a Quote",
  { tag: "@smoke" },
  async ({ page }) => {
    await signInAs(page, "new@example.com");
    await expect(page).toHaveURL("/welcome");

    await chooseService(page);
    await describeNewHome(page);
    await nextStep(page);
    await describeTheHome(page);
    await nextStep(page);
    await page.getByRole("textbox", { name: "Full name" }).fill("Nina New");
    await page.getByRole("textbox", { name: "Phone" }).fill("(718) 555-0111");
    await page.getByRole("button", { name: "Request a quote" }).click();

    await expect(page).toHaveURL("/portal");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Hi, Nina",
    );
    // Home says what's next: their Quote being prepared
    await expect(page.getByText("We're working on it")).toBeVisible();
    await expect(
      page.getByText(/at 35-06 Ditmars Blvd, Forest Hills, 11375, asked/),
    ).toBeVisible();
  },
);

test("the form starts blank for someone new, and asks each answer before going on", async ({
  page,
}) => {
  await signInAs(page, "new@example.com");
  await chooseService(page);
  const step = page.getByText(/^Step \d of \d$/);
  const next = page.getByRole("button", { name: "Next", exact: true });

  // no kind of home said for them
  for (const kind of ["House", "Apartment", "Townhouse"]) {
    await expect(
      page.getByRole("radio", { name: kind, exact: true }),
    ).not.toBeChecked();
  }
  await page
    .getByRole("textbox", { name: "Street address" })
    .fill("35-06 Ditmars Blvd");
  await page.getByRole("textbox", { name: "City" }).fill("Forest Hills");
  await page.getByRole("textbox", { name: "ZIP code" }).fill("11375");
  await next.click();
  await expect(step).toHaveText("Step 2 of 4");
  await page.getByText("Apartment", { exact: true }).click();
  await nextStep(page);

  // nor how much cleaning it needs, nor its rooms
  for (const condition of ["Light", "Moderate", "Heavy"]) {
    await expect(
      page.getByRole("radio", { name: condition }),
    ).not.toBeChecked();
  }
  for (const room of ["Bedrooms", "Bathrooms", "Floors"]) {
    await expect(page.getByRole("textbox", { name: room })).toHaveValue("");
  }
  await next.click();
  await expect(step).toHaveText("Step 3 of 4");
  await expect(page.getByRole("textbox", { name: "Bedrooms" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("a Condition given stays when the Service asked for changes", async ({
  page,
}) => {
  await signInAs(page, "new@example.com");
  await chooseService(page);
  await describeNewHome(page);
  await nextStep(page);
  await page.getByText("Heavy", { exact: true }).click();

  const back = page.getByRole("button", { name: "Back" });
  await back.click();
  await back.click();
  await chooseService(page, "Deep Clean");
  await nextStep(page);
  await expect(page.getByRole("radio", { name: "Heavy" })).toBeChecked();
});

test("a home with a Quote open can't be asked about again, and points to it", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey);
  await signInAs(page, casey.email);
  await page.getByRole("link", { name: "Request a quote" }).click();
  await expect(page).toHaveURL("/portal/request");
  await expect(
    page.getByText("We're working on your quote for 41-12 Austin St"),
  ).toBeVisible();

  // their home is listed, but not selectable for the same Service: its
  // Quote is on the way
  await chooseService(page);
  const existing = page.getByRole("radio", {
    name: /41-12 Austin St, 4B, Forest Hills, 11375/,
  });
  await expect(existing).toBeDisabled();
  await expect(
    page.getByText("This home already has a quote open."),
  ).toBeVisible();

  // but it can be for Painting, which can't overlap a Standard Clean
  await page.getByRole("button", { name: "Back" }).click();
  await chooseService(page, "Painting");
  await expect(existing).toBeEnabled();
  await page.getByRole("button", { name: "Back" }).click();
  await chooseService(page);

  // typing the same address another way is still the same home
  await page.getByText("A different home", { exact: true }).click();
  await describeNewHome(page, {
    street: "41-12 Austin Street",
    unit: "apt 4b",
  });
  await nextStep(page);
  await describeTheHome(page);
  await page.getByRole("button", { name: "Request a quote" }).click();

  await expect(
    page.getByText("You've already asked us for a quote for this home."),
  ).toBeVisible();
  await expect(page).toHaveURL("/portal/request");

  // the way on is the Quote they have
  await page
    .getByRole("link", { name: "41-12 Austin St, 4B, Forest Hills, 11375" })
    .click();
  await expect(page).toHaveURL(/\/portal\/quotes\/[0-9a-f-]{36}$/);
  await expect(page.getByText("We're working on your quote")).toBeVisible();
});

test("a Client's Home leads to a Quote they asked for, as they asked it", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey, ["Inside the oven"]);
  await signInAs(page, casey.email);

  await expect(page.getByText("We're working on it")).toBeVisible();
  await page.getByRole("link", { name: "See what you asked for" }).click();

  await expect(page).toHaveURL(/\/portal\/quotes\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Your quote",
  );
  await expect(
    page.getByText(
      "We're working on your quote. We'll email it to you, usually within a working day.",
    ),
  ).toBeVisible();
  const asked = page.getByRole("region", { name: "What you asked for" });
  await expect(asked).toContainText("Inside the oven");
  await expect(asked).toContainText("Wanted after the first clean");
  // nothing to accept until it's Sent
  await expect(page.getByRole("button", { name: /Accept/ })).toBeHidden();
});

test("a home asked about only for Painting gives its rooms when it's asked about for cleaning", async ({
  page,
}) => {
  await signInAs(page, "new@example.com");
  await chooseService(page, "Painting");
  await describeNewHome(page);
  await nextStep(page);
  // only cleaning is priced from a home's rooms
  await expect(page.getByText("Bedrooms", { exact: true })).toHaveCount(0);
  await nextStep(page);
  await page.getByRole("textbox", { name: "Full name" }).fill("Nina New");
  await page.getByRole("textbox", { name: "Phone" }).fill("(718) 555-0111");
  await page.getByRole("button", { name: "Request a quote" }).click();
  await expect(page).toHaveURL("/portal");

  await page.getByRole("link", { name: "Request a quote" }).click();
  await chooseService(page, "Move-in/out Clean");
  await expect(
    page.getByRole("radio", { name: /35-06 Ditmars Blvd/ }),
  ).toBeChecked();
  await nextStep(page);
  await describeTheHome(page, { bedrooms: 3 });
  await page.getByRole("button", { name: "Request a quote" }).click();

  await expect(page).toHaveURL("/portal");
  await page.goto("/portal/details");
  await expect(
    page.getByText(/Apartment\s·\s3\sbedrooms/).first(),
  ).toBeVisible();
});

test("a Client asks about a second home", async ({ page }) => {
  await requestQuoteAsGuest(casey);
  await signInAs(page, casey.email);
  await page.goto("/portal/request");

  await chooseService(page);
  await page.getByText("A different home", { exact: true }).click();
  await describeNewHome(page);
  await nextStep(page);
  // a new home's Condition is unsaid, not the home on file's
  for (const condition of ["Light", "Moderate", "Heavy"]) {
    await expect(
      page.getByRole("radio", { name: condition }),
    ).not.toBeChecked();
  }
  await describeTheHome(page);
  await page.getByRole("button", { name: "Request a quote" }).click();

  await expect(page).toHaveURL("/portal");
  await expect(page.getByText("Quote requested")).toBeVisible();
  await page.goto("/portal/details");
  const homes = page.getByRole("grid", { name: "Your homes" });
  await expect(
    homes.getByRole("row", {
      name: /41-12 Austin St, 4B, Forest Hills, 11375/,
    }),
  ).toBeVisible();
  await expect(
    homes.getByRole("row", { name: /35-06 Ditmars Blvd, Forest Hills, 11375/ }),
  ).toContainText("Quote asked for");
});

test(
  "the portal shows where you are",
  { tag: "@desktop" },
  async ({ page, isMobile }) => {
    await requestQuoteAsGuest(casey);
    await signInAs(page, casey.email);
    const portalNav = page.getByRole("navigation", { name: "Client portal" });

    await page.getByRole("link", { name: "Request a quote" }).click();
    await expect(page).toHaveURL("/portal/request");

    const crumbs = page.getByLabel("Breadcrumbs");
    await expect(crumbs.getByText("Request a quote")).toHaveAttribute(
      "aria-current",
      "page",
    );
    // the section it belongs to is marked in the navigation
    await expect(portalNav.getByRole("link", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // its crumb, the way back up, is read out at any width but drawn only
    // from md: on a phone the top bar names Home and its tab is the way
    // back, so the crumb would only repeat them (the user's ruling on
    // #580's design review U3)
    const up = crumbs.getByRole("link", { name: "Home" });
    await expect(up).toHaveAttribute("href", "/portal");
    // its step, not its link, is what's drawn or left out
    const step = crumbs
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name: "Home" }) });
    const { width } = (await step.boundingBox())!;
    if (isMobile) {
      expect(width).toBeLessThanOrEqual(1);
      await goTo(page, "Home");
    } else {
      expect(width).toBeGreaterThan(1);
      await up.click();
    }
    await expect(page).toHaveURL("/portal");
  },
);

test("a Client who first asked in Spanish asks again in Spanish, the API's messages in Spanish too (#302)", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey, [], undefined, "es");
  await signInAs(page, casey.email);
  await page.goto("/portal/request");

  await page
    .locator("form")
    .getByText("Limpieza profunda", { exact: true })
    .click();
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await page.getByText("Otra casa", { exact: true }).click();
  await page.getByText("Apartamento", { exact: true }).click();
  await page.getByRole("textbox", { name: "Dirección" }).fill("7 Elm St");
  await page.getByRole("textbox", { name: "Ciudad" }).fill("Forest Hills");
  await page.getByRole("textbox", { name: "Código postal" }).fill("1137");
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await expect(page.getByText("Paso 3 de 3")).toBeVisible();
  await describeTheHome(page, {
    condition: "Intensa",
    names: ["Dormitorios", "Baños", "Pisos"],
  });
  await page.getByRole("button", { name: "Pedir una cotización" }).click();

  const zip = page.getByRole("textbox", { name: "Código postal" });
  await expect(zip).toHaveAccessibleDescription(
    /Escriba un código postal de 5 dígitos/,
  );
  await expectAccessible(page);
});

test("the API's explanation shows beside the field", async ({ page }) => {
  await requestQuoteAsGuest(casey);
  await signInAs(page, casey.email);
  await page.goto("/portal/request");

  await chooseService(page);
  await page.getByText("A different home", { exact: true }).click();
  await describeNewHome(page, { zip: "1137" });
  await nextStep(page);
  await describeTheHome(page);
  await page.getByRole("button", { name: "Request a quote" }).click();

  // back on the step with the field
  const zip = page.getByRole("textbox", { name: "ZIP code" });
  await expect(zip).toHaveAttribute("aria-invalid", "true");
  await expect(zip).toHaveAccessibleDescription(/Enter a 5-digit ZIP code/);
});

test("a Client edits their contact details and Access Instructions", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey);
  await signInAs(page, casey.email);
  await page.getByRole("link", { name: "Your details", exact: true }).click();
  await expect(page).toHaveURL("/portal/details");

  await expectAccessible(page);
  // read first, a line, changed in a dialog
  const contact = page
    .getByRole("grid", { name: "Your details" })
    .getByRole("row")
    .filter({ hasText: "Contact details" });
  await contact.click();
  let dialog = page.getByRole("dialog", { name: "Contact details" });
  await dialog.getByRole("textbox", { name: "Phone" }).fill("(718) 555-0123");
  await dialog.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Details saved")).toBeVisible();
  await expect(contact).toContainText("(718) 555-0123");

  // how we get in is on the home's own page
  await page
    .getByRole("grid", { name: "Your home" })
    .getByRole("row", { name: /41-12 Austin St/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "41-12 Austin St",
  );
  // fresh: tapping a row leaves react-aria's announcement of it behind
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Edit how we get in" }).click();
  dialog = page.getByRole("dialog", { name: "How we get in" });
  await dialog
    .getByRole("textbox", { name: "How do we get in?" })
    .fill("Key in the lockbox, code 4821");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved how we get in")).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("region", { name: "Home details" }),
  ).toContainText("Key in the lockbox, code 4821");
  await goTo(page, "Your details");
  await expect(contact).toContainText("(718) 555-0123");
});

// a new email is theirs once they open the link sent to it (#243)
test("a Client's new email waits for them to open the link sent to it", async ({
  page,
}) => {
  const work = "casey@work.example.com";
  await requestQuoteAsGuest(casey);
  await signInAs(page, casey.email);
  await page.getByRole("link", { name: "Your details", exact: true }).click();

  const contact = page
    .getByRole("grid", { name: "Your details" })
    .getByRole("row")
    .filter({ hasText: "Contact details" });
  await contact.click();
  const dialog = page.getByRole("dialog", { name: "Contact details" });
  await dialog.getByRole("textbox", { name: "Email" }).fill(work);
  await dialog.getByRole("button", { name: "Save details" }).click();

  await expect(page.getByText(`Check ${work} for a link`)).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    `We've emailed a link to ${work}. Your email changes once you open it.`,
  );
  await expect(contact).toContainText(casey.email);
  await expectAccessible(page);

  // opening the link changes nothing until its button is pressed, so a mail
  // scanner opening it first confirms nothing
  const link = await signInLinkFor(work);
  await page.goto(link);
  await expect(
    page.getByRole("heading", { name: "Confirm your new email" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Confirm my email" }).click();
  await expect(
    page.getByRole("heading", { name: "Email confirmed" }),
  ).toBeVisible();
  await expect(
    page.getByText(`We'll send your quotes and notices to ${work}.`),
  ).toBeVisible();
  await expectAccessible(page);

  await page.goto("/portal/details");
  await expect(contact).toContainText(work);
  await expect(contact).not.toContainText("We've emailed a link");

  // a link works once
  await page.goto(link);
  await page.getByRole("button", { name: "Confirm my email" }).click();
  await expect(
    page.getByRole("heading", { name: "Email not changed" }),
  ).toBeVisible();
  await expect(
    page.getByText("This link has expired or was used already."),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Change it again" }).click();
  await expect(page).toHaveURL("/portal/details");
});

test("Office Staff see the Quote, open the home and correct its details", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey);
  await createStaff(officeStaff);
  await signInAs(page, officeStaff.email);

  await goTo(page, "Quotes");
  await expect(page).toHaveURL("/office/quotes");
  await page.getByText("Casey Client").click();
  // the Quote first; its home is one step further
  await expect(page).toHaveURL(/\/office\/quotes\//);
  await openTheHome(page);

  await expect(page).toHaveURL(/\/office\/properties\//);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "41-12 Austin St, 4B, Forest Hills, 11375",
  );
  // read first, corrected in a dialog
  await pageAction(page, "Correct details");
  const save = page.getByRole("button", { name: "Save corrections" });
  await expect(save).toBeDisabled();

  await page.getByRole("textbox", { name: "City" }).fill("Kew Gardens");
  await page.getByRole("textbox", { name: "Bedrooms" }).fill("4");
  await page.getByText("Heavy", { exact: true }).click();
  await page
    .getByRole("textbox", { name: "How we get in" })
    .fill("Key under the mat");
  await save.click();
  await expect(page.getByText("Details corrected")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "41-12 Austin St, 4B, Kew Gardens, 11375",
  );
  const details = page.getByRole("region", { name: "Home details" });
  await expect(details).toContainText("Key under the mat");
  await expect(details).toContainText("4 bedrooms");
  await expect(details).toContainText("Heavy");
});

test("Office Staff see which page and link a Guest asked from", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey, [], {
    page: "/queens/",
    utmSource: "gbp",
    utmMedium: "profile",
    utmCampaign: null,
  });
  await createStaff(officeStaff);
  await signInAs(page, officeStaff.email);

  await goTo(page, "Quotes");
  await page.getByText("Casey Client").click();

  await expect(
    page.getByText("The website, /queens/, via gbp (profile)"),
  ).toBeVisible();
  // when it was asked is its entry's, just above, not said again
  await expect(
    page.getByRole("term").filter({ hasText: /^Asked$/ }),
  ).toHaveCount(0);
});

test(
  "the Office shows where you are",
  { tag: "@desktop" },
  async ({ page }) => {
    await requestQuoteAsGuest(casey);
    await createStaff(officeStaff);
    await signInAs(page, officeStaff.email);
    await goTo(page, "Quotes");
    await page.getByText("Casey Client").click();
    const crumbs = page.getByLabel("Breadcrumbs");
    const address = "41-12 Austin St, 4B, Forest Hills, 11375";
    // a Quote sits below its home, which sits below its Client
    await expect(crumbs.getByText("Quote", { exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await crumbs.getByRole("link", { name: address }).click();
    await expect(page).toHaveURL(/\/office\/properties\//);
    await expect(crumbs.getByText(address)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await crumbs.getByRole("link", { name: "Casey Client" }).click();
    await expect(page).toHaveURL(/\/office\/clients\//);

    await expect(crumbs.getByText("Casey Client")).toHaveAttribute(
      "aria-current",
      "page",
    );
    // however a Client is reached, they belong to Clients
    await expectCurrentSection(page, "Clients");
    await expectCurrentSection(page, "Quotes", false);

    await crumbs.getByRole("link", { name: "Clients" }).click();
    await expect(page).toHaveURL("/office/clients");
  },
);

eachTheme(() => {
  test("the portal's screens have no accessibility violations", async ({
    page,
  }) => {
    await requestQuoteAsGuest(casey);
    await signInAs(page, casey.email);

    for (const path of [
      "/portal",
      "/portal/cleans",
      "/portal/payments",
      "/portal/request",
      "/portal/details",
    ]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectAccessible(page);
    }

    // a Quote they asked for, not yet Sent
    await page.goto("/portal");
    await page.getByRole("link", { name: "See what you asked for" }).click();
    await expect(page.getByText("What you asked for")).toBeVisible();
    await expectAccessible(page);
  });

  test("the Office's screens have no accessibility violations", async ({
    page,
  }) => {
    await requestQuoteAsGuest(casey);
    await createStaff(officeStaff);
    await signInAs(page, officeStaff.email);

    await page.goto("/office/quotes");
    await expect(page.getByText("Casey Client")).toBeVisible();
    await expectAccessible(page);

    await page.getByText("Casey Client").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Quote for Casey Client",
    );
    await expectAccessible(page);

    await page.goto("/office/clients?tab=quoting");
    await expect(page.getByText("Casey Client")).toBeVisible();
    await expectAccessible(page);
  });

  test("the welcome page's form has no accessibility violations", async ({
    page,
  }) => {
    await signInAs(page, "new@example.com");
    await expect(
      page.getByRole("radio", { name: /^Standard Clean/ }),
    ).toBeVisible();
    await expectAccessible(page);
    await chooseService(page);
    await expectAccessible(page);
    await describeNewHome(page);
    await nextStep(page);
    await expect(
      page.getByRole("group", { name: "Any extras?" }),
    ).toBeVisible();
    await expectAccessible(page);
    await describeTheHome(page);
    await nextStep(page);
    await expectAccessible(page);
  });
});

// a home's page in the portal, a Record: what it is and how we get in, its
// one action a Button where a page's action sits (#432): the header's end
// from md, a phone's foot
test(
  "a Client's home has a page of its own, with its one action",
  { tag: "@desktop" },
  async ({ page }) => {
    await requestQuoteAsGuest(casey);
    await signInAs(page, casey.email);
    await page.goto("/portal/details");
    await page
      .getByRole("grid", { name: "Your home" })
      .getByRole("row", { name: /41-12 Austin St/ })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "41-12 Austin St",
    );
    await page.reload();
    const details = page.getByRole("region", { name: "Home details" });
    await expect(details).toContainText(
      "41-12 Austin St, 4B, Forest Hills, 11375",
    );
    await expect(
      page.getByRole("button", { name: "Edit how we get in" }),
    ).toBeVisible();
    await expectAccessible(page);
  },
);
