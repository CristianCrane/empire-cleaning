import type { Page } from "@playwright/test";
import {
  acceptedJob,
  billedWeek,
  bookJob,
  bookSiteVisit,
  completedFirstClean,
  createClient,
  createStaff,
  expect,
  offerJob,
  proposeNextMonday,
  saved,
  startOn,
  recordNoAccess,
  requestQuoteAsGuest,
  requestQuoteForPremises,
  requestReschedule,
  sentServicePlanQuote,
  setClock,
  setLanguage,
  signedInAs,
  signUp,
  test,
  draftTheQuote,
  recordFindingsWithoutVisit,
  addCleaner,
  pageAction,
  openTheHome,
  payAndBook,
} from "./harness.ts";

// Every screen, at the widths people actually use, from a small phone to a
// wide desktop. Functional tests read values from the DOM, which is there
// whether or not anyone can see it, so this is what notices text squeezed out
// of sight: an input narrower than what's typed in it, or a page that scrolls
// sideways, or a button or link under a bar fixed over the page (the
// phone's tab bar, #425). And it reads each screen's text for a doubled
// stop: es-US writes "9:00 a.m.", so a sentence ending on a time without
// oneStop or stopAfter shows "a.m.." (docs/ux-words.md, Language).
const widths = [320, 375, 412, 640, 768, 1024, 1280, 1440];

const problemsAt = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const { documentElement: root } = document;
    if (root.scrollWidth > root.clientWidth) {
      // named by the innermost thing past the screen's edge, so a failure
      // says what to fix
      const past = [...document.querySelectorAll("#main *")].find(
        (element) =>
          element.getBoundingClientRect().right > root.clientWidth + 1 &&
          ![...element.children].some(
            (child) =>
              child.getBoundingClientRect().right > root.clientWidth + 1,
          ),
      );
      const named = past
        ? `, past it: <${past.tagName.toLowerCase()}> "${(past.textContent ?? "").trim().slice(0, 60)}"`
        : "";
      problems.push(
        `the page scrolls sideways (${root.scrollWidth}px in ${root.clientWidth}px)${named}`,
      );
    }
    // a bar fixed at the page's foot (an ActionFooter) starts where the side
    // navigation shown ends, the rail's or the sidebar's, or at the screen's
    // edge on a phone: neither over it nor short of it
    const side = [...document.querySelectorAll("aside")].find(
      (aside) => aside.getClientRects().length > 0,
    );
    const sideEnds = side ? side.getBoundingClientRect().right : 0;
    for (const bar of document.querySelectorAll('[role="group"]')) {
      if (getComputedStyle(bar).position !== "fixed") continue;
      if (bar.getClientRects().length === 0) continue;
      const starts = bar.getBoundingClientRect().left;
      if (Math.abs(starts - sideEnds) > 1) {
        problems.push(
          `"${bar.getAttribute("aria-label")}" starts at ${starts}px, the side navigation ends at ${sideEnds}px`,
        );
      }
    }
    for (const input of document.querySelectorAll("input")) {
      if (input.type === "hidden" || input.type === "checkbox") continue;
      if (input.getClientRects().length === 0) continue;
      // an input's scrollWidth grows past its width when its text doesn't fit
      if (input.scrollWidth > input.clientWidth + 1) {
        const label =
          input.labels?.[0]?.textContent ?? input.getAttribute("aria-label");
        problems.push(
          `"${label ?? input.name}" is ${input.clientWidth}px wide but its text needs ${input.scrollWidth}px`,
        );
      }
    }
    // a field's box no wider than a form (42rem, docs/ux.md, Forms): wider,
    // its label sits far from where its answer goes, as Welcome's 1080px
    // Full name did at 1440. Its text box, a box of parts (a number, a
    // day), or a choice's button
    const form = 42 * parseFloat(getComputedStyle(root).fontSize);
    for (const field of document.querySelectorAll(
      'input:not([type="hidden"], [type="checkbox"], [type="radio"]), textarea, [role="group"]:has(> input:not([type="hidden"]), > * > [role="spinbutton"]), button[aria-haspopup="listbox"]',
    )) {
      if (field.getClientRects().length === 0) continue;
      // a number's text box is its box's, measured as the box
      if (field.matches("input") && field.parentElement?.role === "group")
        continue;
      // a choice's button is named by its answer, then its label
      const label = () =>
        field.getAttribute("aria-label") ??
        (field as HTMLInputElement).labels?.[0]?.textContent ??
        document.getElementById(
          field.getAttribute("aria-labelledby")?.split(" ").at(-1) ?? "",
        )?.textContent;
      const { width } = field.getBoundingClientRect();
      if (width > form + 1)
        problems.push(
          `"${label()}" is ${Math.round(width)}px wide, past a form's ${form}px`,
        );
      // a choice sized to a few words holds its answer whole: its value
      // ends in an ellipsis rather than scrolling, so it's measured
      const choice = field.matches("button") && field.firstElementChild;
      if (choice && choice.scrollWidth > choice.clientWidth + 1)
        problems.push(
          `"${label()}" cuts off its answer, "${choice.textContent}"`,
        );
    }
    // a field drawn as a box of parts (a date's segments and calendar
    // button, a number's stepper): squeezed, its parts crowd into its
    // padding and get cut off at the edge, though nothing scrolls
    for (const group of document.querySelectorAll('[role="group"]')) {
      if (group.getClientRects().length === 0) continue;
      const box = group.getBoundingClientRect();
      const style = getComputedStyle(group);
      const left = box.left + parseFloat(style.paddingLeft) - 1;
      const right = box.right - parseFloat(style.paddingRight) + 1;
      for (const part of group.querySelectorAll(
        'button, input:not([type="hidden"]), [role="spinbutton"]',
      )) {
        const rect = part.getBoundingClientRect();
        if (rect.width === 0) continue;
        if (rect.left < left || rect.right > right) {
          const name =
            group.getAttribute("aria-label") ??
            document.getElementById(
              group.getAttribute("aria-labelledby")?.split(" ")[0] ?? "",
            )?.textContent;
          problems.push(
            `"${name}" is too narrow: its ${part.getAttribute("aria-label") ?? part.tagName.toLowerCase()} is cut off at the edge`,
          );
          break;
        }
      }
    }
    // a button or link that can't be pressed for what's drawn over it, such
    // as the phone's tab bar over a bar of the page's own (#425): the element
    // at its centre must be it. One in a fixed or sticky box stays where it
    // is as the page scrolls, so it's checked as the screen opens (only
    // brought into view within its box, as a dialog's list scrolls); one in
    // the page's flow once scrolled to the middle of the screen, which the
    // browser stops short of at the page's ends, so the last one fails only
    // when nothing leaves it room above the bars

    // the outermost fixed or sticky box it sits in, if any
    const barOf = (el: Element) => {
      let bar: Element | null = null;
      for (let at: Element | null = el; at; at = at.parentElement) {
        const { position } = getComputedStyle(at);
        if (position === "fixed" || position === "sticky") bar = at;
      }
      return bar;
    };
    const coverOf = (el: Element) => {
      const box = el.getClientRects()[0];
      if (!box) return null;
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      if (!hit || el.contains(hit)) return null;
      // what it's under: the bar that holds it, when there is one
      return barOf(hit) ?? hit;
    };
    const srOnly = (el: Element) => {
      for (let at: Element | null = el; at; at = at.parentElement) {
        if (getComputedStyle(at).clipPath !== "none") return true;
      }
      return false;
    };
    const nameOf = (el: Element) =>
      (el.getAttribute("aria-label") ?? el.textContent ?? "")
        .trim()
        .slice(0, 60) || el.tagName.toLowerCase();
    const scroll = { x: window.scrollX, y: window.scrollY };
    const controls = [
      ...document.querySelectorAll('button, a[href], [role="button"]'),
    ].filter(
      (el) =>
        // not hidden, nor in a closed <details>
        el.checkVisibility({ visibilityProperty: true }) &&
        // nor kept for screen readers, clipped to nothing: the skip link
        // (sr-only), a dialog's Dismiss for them (React Aria's
        // VisuallyHidden, around it)
        !srOnly(el) &&
        // nor the page behind an open dialog, nor a toast, there a moment
        !el.closest(
          '[aria-hidden="true"], [inert], [data-react-aria-top-layer]',
        ),
    );
    const covered = new Map<Element, Element>();
    for (const el of controls.filter((el) => barOf(el))) {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const cover = coverOf(el);
      if (cover) covered.set(el, cover);
    }
    for (const el of controls.filter((el) => !barOf(el))) {
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const cover = coverOf(el);
      if (cover) covered.set(el, cover);
    }
    window.scrollTo(scroll.x, scroll.y);
    for (const [el, cover] of covered) {
      const label = cover.getAttribute("aria-label");
      const what = `<${cover.tagName.toLowerCase()}${label ? ` aria-label="${label}"` : ` class="${cover.getAttribute("class")}"`}>`;
      problems.push(`"${nameOf(el)}" is under ${what}`);
    }
    return problems;
  });

// what's wrong with what's on screen, at each width, each said with what it
// is (`what`). From the page's top: a page can be scrolled down as the
// checks start (opened again at the URL it was on, the Draft after "Add a
// weekday": 249 px at 320 wide; a form after pressing a choice low on a
// phone), and from md the header that sticks would then be over the page's
// top, as problemsAt scrolls each control into view at once, before the
// header can hide. At a phone's width it never shows, so it's gone long
// before the widths reach md
const problemsAtEveryWidth = async (page: Page, what: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  const problems: string[] = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    // checked as the next frame is drawn, once what the page sizes from the
    // screen's width has caught up: the room ActionFooter leaves below the
    // page is set by a ResizeObserver, which the browser runs before it
    // paints, but after a check sent straight after the resize. On CI the
    // Draft checked at 320px with 1440px's 0px room, so its last control sat
    // under the bar (#593's CI, run 46735336421)
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    for (const problem of await problemsAt(page)) {
      problems.push(`${what} at ${width}px: ${problem}`);
    }
  }
  return problems;
};

const expectFitsEveryWidth = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const problems = await problemsAtEveryWidth(page, path);
  for (const line of (await page.locator("body").innerText()).split("\n")) {
    if (line.includes(".."))
      problems.push(`${path}: a doubled stop in "${line}"`);
  }
  expect.soft(problems).toEqual([]);
};

// the same, then in Spanish (ADR-0025, docs/ux-words.md, Language: Spanish runs 20–30%
// longer), for a Guest's, Client's or Cleaner's screen: the signed-in
// person's Preferred Language, or before sign-in the language of the page that linked
// here (?lang=es). English again after
const expectFitsInBoth = async (page: Page, path: string) => {
  await expectFitsEveryWidth(page, path);
  const me = await page.request.get("/api/me");
  const languages = me.ok() ? (await me.json()).languages : {};
  const client = Object.values(languages).some((lang) => lang !== null);
  if (client) {
    await setLanguage(page, "es");
    await expectFitsEveryWidth(page, path);
    await setLanguage(page, "en");
  } else {
    await expectFitsEveryWidth(
      page,
      `${path}${path.includes("?") ? "&" : "?"}lang=es`,
    );
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await page.evaluate(() => localStorage.removeItem("language"));
  }
};

// the same for a dialog, opened from a page by its button: a dialog keeps its
// own width, whatever the screen's, so its fields can be squeezed on the
// widest screen
const expectDialogFitsEveryWidth = async (
  page: Page,
  path: string,
  button: string,
) => {
  await page.goto(path);
  // on a part of the page, or one of its actions
  await pageAction(page, button);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect.soft(await problemsAtEveryWidth(page, `${button} dialog`)).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
};

const olive = {
  email: "olive@example.com",
  name: "Olive Owner",
  roles: ["office_staff" as const],
};
const casey = { name: "Casey Client", email: "casey@example.com" };

test("the Office's screens fit every width", async ({ page }) => {
  // every screen at every width: near the 30s budget alone, past it while
  // other workers load the machine
  test.slow();
  const cory = await addCleaner("Cory Cleaner", [7.25, 8, 8, 8, 6.5, 0, 0]);
  const job = (await bookJob({
    startsAt: "2027-03-02T14:00:00Z",
    labourHours: 5.25,
  })) as { id: string };
  await offerJob(job.id, cory.id);
  // today's, for the dashboard (the API's clock is at 5 January 2026)
  await bookJob({ startsAt: "2026-01-05T14:00:00Z", labourHours: 5.25 });
  await requestQuoteAsGuest(casey, ["Inside the oven"]);
  await createStaff(olive);
  await signedInAs(page, olive.email);

  await page.goto("/office/quotes");
  await page.getByText("Casey Client").click();
  await expect(page).toHaveURL(/\/office\/quotes\/[0-9a-f-]{36}$/);
  const request = new URL(page.url()).pathname;
  await openTheHome(page);
  await expect(page).toHaveURL(/\/office\/properties\/[0-9a-f-]{36}$/);
  const property = new URL(page.url()).pathname;
  await page
    .getByLabel("Breadcrumbs")
    .getByRole("link", { name: "Casey Client" })
    .click();
  await expect(page).toHaveURL(/\/office\/clients\/[0-9a-f-]{36}$/);
  const client = new URL(page.url()).pathname;
  await page.goto(request);
  await draftTheQuote(page);
  const draft = new URL(page.url()).pathname;

  for (const path of [
    "/office",
    "/office/quotes",
    "/office/clients",
    "/office/quotes/new",
    request,
    client,
    property,
    draft,
    "/office/schedule?from=2027-03-01&to=2027-03-07",
    "/office/schedule?from=2027-03-01&to=2027-03-03",
    "/office/staff",
    `/office/staff/${cory.id}`,
    "/office/price-list",
    "/office/services",
    "/office/services/new",
    // Standard Clean, which every install starts with
    "/office/services/5e7a1c00-0000-4000-8000-000000000001",
    "/office/jobs",
    `/office/jobs/${job.id}`,
  ]) {
    await expectFitsEveryWidth(page, path);
  }
});

test("business premises' screens fit every width, the form included", async ({
  page,
}) => {
  // every screen at every width: near the 30s budget alone, past it while
  // other workers load the machine
  test.slow();
  await requestQuoteForPremises(casey, "Acme Dental Group of Queens");
  await createStaff(olive);
  const visit = await bookSiteVisit({
    street: "200 Park Ave S",
    staffEmail: olive.email,
    date: "2026-01-06",
    time: "10:00",
  });
  await signedInAs(page, olive.email);

  await page.goto("/office/quotes");
  await page.getByText(/Acme Dental Group/).click();
  await expect(page).toHaveURL(/\/office\/quotes\/[0-9a-f-]{36}$/);
  const request = new URL(page.url()).pathname;
  await openTheHome(page);
  await expect(page).toHaveURL(/\/office\/properties\/[0-9a-f-]{36}$/);
  const property = new URL(page.url()).pathname;
  for (const path of [request, property, `/office/site-visits/${visit.id}`]) {
    await expectFitsEveryWidth(page, path);
  }

  // its Site Visit's dialogs, on its page: moving it, and once it's
  // cancelled, booking one from its home
  const sitePage = `/office/site-visits/${visit.id}`;
  await expectDialogFitsEveryWidth(page, sitePage, "Move or change");
  await expectDialogFitsEveryWidth(page, sitePage, "Record findings");
  await pageAction(page, "Cancel visit");
  await page.getByRole("button", { name: "Cancel Site Visit" }).click();
  await expect(page.getByText("Site Visit cancelled")).toBeVisible();
  await expectDialogFitsEveryWidth(page, property, "Book a site visit");

  // once the premises are known, its Draft
  await page.goto(request);
  await recordFindingsWithoutVisit(page);
  await draftTheQuote(page, "one-off");
  await expectFitsEveryWidth(page, new URL(page.url()).pathname);

  // New Quote for business premises, with its days to choose
  await page.goto("/office/quotes/new");
  await page.getByRole("button", { name: "New client" }).click();
  await page
    .locator("form")
    .getByText("Commercial cleaning", { exact: true })
    .click();
  expect
    .soft(await problemsAtEveryWidth(page, "the business form"))
    .toEqual([]);
});

test("the portal's screens fit every width", async ({ page }) => {
  await requestQuoteAsGuest(casey);
  await signedInAs(page, casey.email);

  for (const path of [
    "/portal",
    "/portal/request",
    "/portal/payments",
    "/portal/details",
    "/portal/payment-method",
  ]) {
    await expectFitsInBoth(page, path);
  }
});

test("page not found and something went wrong fit every width, in an area and out", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey);
  await signedInAs(page, casey.email);
  await expectFitsInBoth(page, "/no-such-page");
  await expectFitsInBoth(
    page,
    "/portal/bills/00000000-0000-4000-8000-000000000000",
  );
  await page.route("**/api/clients/me", (route) => route.abort());
  await expectFitsInBoth(page, "/portal/details");
});

test("a Sent Quote fits every width, for the Office and the Client", async ({
  page,
  browser,
}) => {
  await requestQuoteAsGuest(casey, ["Inside the oven"]);
  await createStaff(olive);
  await signedInAs(page, olive.email);
  await page.goto("/office/quotes");
  await page.getByText("Casey Client").click();
  await draftTheQuote(page);
  // the Quote's own page, not its Draft's
  const quote = new URL(page.url()).pathname.replace(/\/draft$/, "");
  await proposeNextMonday(page);
  await page.getByRole("button", { name: "Send to Casey Client" }).click();
  await expect(
    page.getByRole("region", { name: "Current quote" }),
  ).toBeVisible();

  await expectFitsEveryWidth(page, quote);

  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await expectFitsInBoth(
    client,
    quote.replace("/office/quotes/", "/portal/quotes/"),
  );
});

// the picker's longest words: a line saying the Service offered beside it
// has no room, and the nearest time that has, a tap away. As one button
// they ran past a phone's edge
test("a Draft whose time has no room for the Service beside it fits every width", async ({
  page,
}) => {
  for (const name of ["Cory Cleaner", "Dee Cleaner"]) {
    await addCleaner(name, [4, 4, 4, 4, 4, 0, 0]);
  }
  // Monday half booked: room for the Standard Clean, not the Deep Clean
  await bookJob({ startsAt: "2026-01-12T19:00:00Z", labourHours: 4 });
  await requestQuoteAsGuest(casey);
  await createStaff(olive);
  await signedInAs(page, olive.email);
  await page.goto("/office/quotes");
  await page.getByText("Casey Client").click();
  await draftTheQuote(page);
  const draft = new URL(page.url()).pathname;
  await proposeNextMonday(page);
  await saved(page);

  await page.goto(draft);
  const proposed = page.getByRole("region", { name: "Proposed time" });
  await expect(proposed).toContainText("can't pick the Deep Clean");
  // the nearest time with room for it is found once the times have loaded
  await expect(
    proposed.getByRole("button", { name: "7:00 AM", exact: true }),
  ).toBeVisible();
  expect.soft(await problemsAtEveryWidth(page, draft)).toEqual([]);
});

test("an Accepted Quote and the Client's upcoming Jobs fit every width", async ({
  page,
  browser,
}) => {
  // two Cleaners, so the Quote's crew of 2 has room
  for (const name of ["Cory Cleaner", "Dee Cleaner"]) await addCleaner(name);
  await requestQuoteAsGuest(casey, ["Inside the oven"]);
  await createStaff(olive);
  await signedInAs(page, olive.email);
  await page.goto("/office/quotes");
  await page.getByText("Casey Client").click();
  await draftTheQuote(page);
  // the Quote's own page, not its Draft's
  const quote = new URL(page.url()).pathname.replace(/\/draft$/, "");
  await proposeNextMonday(page);
  await page.getByRole("button", { name: "Send to Casey Client" }).click();
  await expect(
    page.getByRole("region", { name: "Current quote" }),
  ).toBeVisible();

  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  const own = quote.replace("/office/quotes/", "/portal/quotes/");
  await client.goto(own);
  await payAndBook(client).accept.click();
  await expect(client.getByText(/^You're booked: a Deep Clean/)).toBeVisible();

  await expectFitsEveryWidth(page, quote);
  await expectFitsInBoth(client, own);
  await expectFitsInBoth(client, "/portal");
});

test("a Service Plan Quote fits every width, Draft and Sent, for the Office and the Client", async ({
  page,
  browser,
}) => {
  // 16-18 s alone, as the Office's screens are: past the 30 s budget while
  // other workers load the machine
  test.slow();
  await createStaff(olive);
  await signedInAs(page, olive.email);
  const { job } = await completedFirstClean(olive.email);
  const firstClean = `/office/jobs/${job.id}`;
  await page.goto(firstClean);
  await page.getByRole("button", { name: "Quote a cleaning plan" }).click();
  await expect(page).toHaveURL(/\/office\/quotes\/[0-9a-f-]{36}\/draft$/);
  const quote = new URL(page.url()).pathname.replace(/\/draft$/, "");

  await expectFitsEveryWidth(page, firstClean);
  await expectFitsEveryWidth(page, `${quote}/draft`);

  // its first Job on Monday 19 January 2026 at 9:00 AM
  await startOn(page, page, "01192026", "0900AM");
  await page.getByRole("button", { name: "Send to Casey Client" }).click();
  await expect(
    page.getByRole("region", { name: "Current quote" }),
  ).toBeVisible();
  await expectFitsEveryWidth(page, quote);
  // the home's page, with its history
  await page
    .getByLabel("Breadcrumbs")
    .getByRole("link", { name: /41-12 Austin St/ })
    .click();
  await expect(page).toHaveURL(/\/office\/properties\/[0-9a-f-]{36}$/);
  await expectFitsEveryWidth(page, new URL(page.url()).pathname);

  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await expectFitsInBoth(
    client,
    quote.replace("/office/quotes/", "/portal/quotes/"),
  );
  await expectFitsInBoth(client, "/portal");
});

test("a Service Plan fits every width, for the Office and the Client", async ({
  page,
  browser,
}) => {
  // 16-18 s alone, as the Office's screens are: past the 30 s budget while
  // other workers load the machine
  test.slow();
  await createStaff(olive);
  await signedInAs(page, olive.email);
  const { propertyId } = await completedFirstClean(olive.email);
  const quote = await sentServicePlanQuote({
    officeEmail: olive.email,
    propertyId,
    startsAt: "2026-01-19T14:00:00Z",
  });
  // its third Monday is full, so a visit waits for the Office
  await bookJob({ startsAt: "2026-02-02T14:00:00Z", labourHours: 8 });
  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await client.goto(`/portal/quotes/${quote.id}`);
  await payAndBook(client, "Pay and start your plan").accept.click();
  await client.getByRole("link", { name: "See your cleaning plan" }).click();
  await expect(client).toHaveURL(/\/portal\/plans\/[0-9a-f-]{36}$/);
  const plan = new URL(client.url()).pathname;

  await expectFitsInBoth(client, plan);
  await expectFitsInBoth(client, "/portal");
  await expectFitsEveryWidth(
    page,
    plan.replace("/portal/plans/", "/office/service-plans/"),
  );
  await expectFitsEveryWidth(page, `/office/properties/${propertyId}`);
  await expectFitsEveryWidth(page, "/office");

  // new terms for it, replacing its booked Jobs from then on
  const change = await sentServicePlanQuote({
    officeEmail: olive.email,
    propertyId,
    startsAt: "2026-01-28T14:00:00Z",
    recurrence: "fortnightly",
  });
  await expectFitsInBoth(client, `/portal/quotes/${change.id}`);
  await expectFitsEveryWidth(page, `/office/quotes/${change.id}`);
});

test("a Service Plan on several weekdays fits every width, Draft, Sent and started", async ({
  page,
  browser,
}) => {
  // 16-18 s alone, as the Office's screens are: past the 30 s budget while
  // other workers load the machine
  test.slow();
  await createStaff(olive);
  await signedInAs(page, olive.email);
  const { job, propertyId } = await completedFirstClean(olive.email);
  // a Draft with two weekdays
  await page.goto(`/office/jobs/${job.id}`);
  await page.getByRole("button", { name: "Quote a cleaning plan" }).click();
  await expect(page).toHaveURL(/\/office\/quotes\/[0-9a-f-]{36}\/draft$/);
  const draft = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Add a weekday" }).click();
  await expect(page.getByRole("region", { name: "Weekday 2" })).toBeVisible();
  await saved(page);
  await expectFitsEveryWidth(page, draft);

  // Sent on Mondays, Wednesdays and Fridays, and started
  const quote = await sentServicePlanQuote({
    officeEmail: olive.email,
    propertyId,
    startsAt: [
      "2026-01-19T14:00:00Z",
      "2026-01-21T14:00:00Z",
      "2026-01-23T14:00:00Z",
    ],
  });
  await expectFitsEveryWidth(page, `/office/quotes/${quote.id}`);
  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await expectFitsInBoth(client, `/portal/quotes/${quote.id}`);
  await client.goto(`/portal/quotes/${quote.id}`);
  await payAndBook(client, "Pay and start your plan").accept.click();
  await client.getByRole("link", { name: "See your cleaning plan" }).click();
  await expect(client).toHaveURL(/\/portal\/plans\/[0-9a-f-]{36}$/);
  const plan = new URL(client.url()).pathname;
  await expectFitsInBoth(client, plan);
  await expectFitsEveryWidth(
    page,
    plan.replace("/portal/plans/", "/office/service-plans/"),
  );
  // each clean the same (the crew of 1 it was quoted for): one length and
  // crew, as a one-weekday plan's
  await expect(
    page
      .getByRole("region", { name: "Cleaning plan" })
      .getByRole("definition")
      .filter({ hasText: /^On site/ }),
  ).toHaveText(["On site, with 1 cleaner"]);
});

test("cancelling, Cancelled and No Access Jobs fit every width", async ({
  page,
  browser,
}) => {
  // 16-18 s alone, as the Office's screens are: past the 30 s budget while
  // other workers load the machine
  test.slow();
  await createStaff(olive);
  await signUp(olive.email);
  const cory = await addCleaner("Cory Cleaner");
  const booked = await acceptedJob({
    startsAt: "2026-01-12T14:00:00Z",
    officeEmail: olive.email,
  });
  await offerJob(booked.id, cory.id, { confirmed: true });
  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await signedInAs(page, olive.email);

  // still to come: cancelling, with what it costs
  await expectFitsInBoth(client, `/portal/jobs/${booked.id}`);
  await expectFitsEveryWidth(page, `/office/jobs/${booked.id}`);

  // No Access, recorded on the day
  await setClock("2026-01-12T14:30:00Z");
  const cleaner = await (await browser.newContext()).newPage();
  await signedInAs(cleaner, "cory@example.com");
  await expectFitsInBoth(cleaner, `/cleaner/jobs/${booked.id}`);
  await recordNoAccess(booked.id, cory.id, "Nobody answered");
  await expectFitsInBoth(cleaner, `/cleaner/jobs/${booked.id}`);
  await expectFitsInBoth(client, `/portal/jobs/${booked.id}`);
  await expectFitsEveryWidth(page, `/office/jobs/${booked.id}`);

  // Cancelled, by Empire Cleaning
  const cancelled = await acceptedJob({
    startsAt: "2026-01-19T14:00:00Z",
    officeEmail: olive.email,
  });
  await page.goto(`/office/jobs/${cancelled.id}`);
  await pageAction(page, "Cancel job");
  await page.getByText("We can't do it", { exact: true }).click();
  await page
    .getByRole("textbox", { name: "Why? (the client sees this)" })
    .fill("Our crew is unwell.");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel job" })
    .click();
  await expect(page.getByText("Cancelled by us")).toBeVisible();
  await expectFitsEveryWidth(page, `/office/jobs/${cancelled.id}`);
  await expectFitsInBoth(client, `/portal/jobs/${cancelled.id}`);
});

test("Reschedule Requests fit every width", async ({ page, browser }) => {
  await createStaff(olive);
  await signUp(olive.email);
  await addCleaner("Cory Cleaner");
  const booked = await acceptedJob({
    startsAt: "2026-01-12T14:00:00Z",
    officeEmail: olive.email,
  });
  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await signedInAs(page, olive.email);

  // what moving costs, before asking
  await expectFitsInBoth(client, `/portal/jobs/${booked.id}`);

  // pending, for the Client, the Office and Needs attention
  await requestReschedule(booked.id, { date: "2026-01-14", time: "10:00" });
  await expectFitsInBoth(client, `/portal/jobs/${booked.id}`);
  await expectFitsEveryWidth(page, `/office/jobs/${booked.id}`);
  await expectFitsEveryWidth(page, "/office");
});

test("signing in, the welcome page and the Cleaner area fit every width", async ({
  page,
}) => {
  await expectFitsInBoth(page, "/sign-in");
  // the pages an emailed link opens, before their button is pressed (#243)
  await expectFitsInBoth(page, "/sign-in/link?token=unused");
  await expectFitsInBoth(page, "/confirm-email?token=unused");
  await createClient({
    name: "Helen Kowalski",
    email: "owner+helen@example.com",
  });
  await expectFitsEveryWidth(page, "/people?as=helen");

  await signedInAs(page, "new@example.com");
  await expectFitsInBoth(page, "/welcome");

  // free that week, so they can be Offered it
  const cory = await addCleaner("Cory Cleaner");
  const job = (await bookJob({
    startsAt: "2026-01-08T14:00:00Z",
    labourHours: 5.25,
  })) as { id: string };
  await offerJob(job.id, cory.id);
  // and a Job open to Cory on Friday
  const open = (await bookJob({
    startsAt: "2026-01-09T14:00:00Z",
    labourHours: 3,
    crewSize: 1,
  })) as { id: string };
  await page.context().clearCookies();
  await signedInAs(page, "cory@example.com");
  await expectFitsInBoth(page, "/cleaner");
  await expectFitsInBoth(page, `/cleaner/jobs/${job.id}`);
  await expectFitsInBoth(page, `/cleaner/open/${open.id}`);
  await expectFitsInBoth(page, "/cleaner/offers");
});

test("weekly Bills fit every width, for the Office and the Client", async ({
  page,
  browser,
}) => {
  await createStaff(olive);
  await signUp(olive.email);
  // Unpaid, with the most to show: its plan On Hold, and paying it
  const { clientId, billId, planId } = await billedWeek({
    officeEmail: olive.email,
    billingEmail: "accounts@acme.example.com",
    plan: true,
    failing: true,
  });
  await signedInAs(page, olive.email);
  for (const path of [
    "/office",
    `/office/clients/${clientId}`,
    `/office/bills/${billId}`,
    `/office/service-plans/${planId}`,
  ]) {
    await expectFitsEveryWidth(page, path);
  }

  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  for (const path of [
    "/portal",
    "/portal/cleans",
    `/portal/bills/${billId}`,
    `/portal/plans/${planId}`,
  ]) {
    await expectFitsInBoth(client, path);
  }
});
