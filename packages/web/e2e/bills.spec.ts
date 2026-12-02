import type { Page } from "@playwright/test";
import {
  clientPayingBill,
  paymentNotDone,
  type BillView,
} from "@empire-cleaning/models";
import {
  billedWeek,
  chaseBills,
  createStaff,
  emailsTo,
  expect,
  failCharges,
  failLastRefund,
  failRefunds,
  requestQuoteAsGuest,
  requestQuoteForPremises,
  signUp,
  signedInAs,
  test,
  linkIn,
  pageAction,
  expectNextStep,
  expectNoPageAction,
  expectNothingNext,
  expectGreyedPageActions,
  openTile,
  listRows,
  payThisBill,
  requireApproval,
  returnToTab,
  savedCardsAsk,
  setClock,
  settleOpenPayments,
  titleBadge,
  goTo,
} from "./harness.ts";

// Weekly Bills for commercial Clients (ADR-0016), in the Office and the
// portal

const olive = {
  email: "olive@example.com",
  name: "Olive Owner",
  roles: ["office_staff" as const],
};
const casey = { name: "Casey Client", email: "casey@example.com" };

// Olive, signed up, with a week billed for Casey
const billed = async (
  week: Omit<Parameters<typeof billedWeek>[0], "officeEmail"> = {},
) => {
  await createStaff(olive);
  await signUp(olive.email);
  return billedWeek({ officeEmail: olive.email, ...week });
};

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test(
  "Office Staff switch a business to weekly Bills paid on their page, with a billing email",
  { tag: "@smoke" },
  async ({ page }) => {
    await requestQuoteForPremises(casey, "Acme Dental");
    await createStaff(olive);
    await signedInAs(page, olive.email);
    await page.goto("/office/clients?tab=quoting");
    await page.getByText("Acme Dental").click();

    const billing = page.getByRole("region", { name: "Billing" });
    await expect(billing).toContainText("Per job, when each is done");
    await billing.getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: "Billing" });
    await dialog.getByText("Bill weekly").click();
    await dialog.getByText("On the Bill's page").click();
    await dialog.getByRole("textbox", { name: "Days to pay" }).fill("7");
    await dialog
      .getByRole("textbox", { name: "Billing email (optional)" })
      .fill("accounts@acme.example.com");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(dialog).toBeHidden();
    await expect(billing).toContainText("Weekly, from the week of Mon, Jan 5");
    await expect(billing).toContainText("Within 7 days");
    await expect(billing).toContainText("On each bill's page");
    await expect(billing).toContainText("accounts@acme.example.com");
  },
);

test("switching weekly billing off shows what it charged per Job", async ({
  page,
}) => {
  const { clientId } = await billed({ unbilled: true });
  await signedInAs(page, olive.email);
  await page.goto(`/office/clients/${clientId}`);

  const billing = page.getByRole("region", { name: "Billing" });
  await billing.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Billing" });
  await dialog.getByText("Bill weekly").click();
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toContainText("We've emailed the client what we did");
  await expect(dialog).toContainText(/Deep Clean at 41-12 Austin St/);
  await expect(dialog).toContainText(/Charged \$\d/);
  expect((await emailsTo(casey.email)).at(-1)!.subject).toBe(
    "You're now charged per clean",
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(billing).toContainText("Per job, when each is done");
});

test("a Client with only a home has no weekly billing to set", async ({
  page,
}) => {
  await requestQuoteAsGuest(casey);
  await createStaff(olive);
  await signedInAs(page, olive.email);
  await page.goto("/office/clients?tab=quoting");
  await page.getByText("Casey Client").click();
  await expect(heading(page)).toHaveText("Casey Client");
  await expect(page.getByRole("region", { name: "Billing" })).toBeHidden();
});

test(
  "Office Staff see a Client's Bills and record a payment made another way",
  { tag: "@desktop" },
  async ({ page }) => {
    const { clientId } = await billed({ payment: "on_page" });
    await signedInAs(page, olive.email);
    await page.goto(`/office/clients/${clientId}`);

    const bills = page.getByRole("grid", { name: "Casey Client's Bills" });
    await expect(bills.getByRole("row")).toHaveCount(1);
    await expect(bills).toContainText("EC-000001");
    await expect(bills).toContainText("Week of Mon, Jan 5");
    await expect(bills).toContainText("due by Mon, Jan 26");
    await expect(bills).toContainText("Due");
    await bills.getByRole("row").first().click();

    await expect(heading(page)).toHaveText("Bill EC-000001");
    // the Client pays it on its page: nothing is next for the Office
    await expect(
      page.getByRole("region", { name: "Bill details" }),
    ).toContainText("To pay by Mon, Jan 26");
    await expectNothingNext(page);
    const lines = page.getByRole("region", { name: "Bill details" });
    // the Office reads where, once, as all its cleans were at one home, and
    // the lines say what and when (#534's review F16, UX review U8)
    await expect(lines).toContainText(
      "41-12 Austin St, 4B, Forest Hills, 11375",
    );
    await expect(
      lines.getByRole("link", { name: /^Deep Clean, Wed, Jan 7, / }),
    ).toBeVisible();
    await expect(lines).toContainText("Tax included");
    await expect(lines).toContainText("Total");

    await pageAction(page, "Record a payment");
    const dialog = page.getByRole("dialog", { name: "Record a payment" });
    await dialog
      .getByRole("textbox", { name: "How it was paid" })
      .fill("Cheque 1042");
    await dialog.getByRole("button", { name: "Record payment" }).click();

    await expect(dialog).toBeHidden();
    await expect(titleBadge(page, "Paid")).toBeVisible();
    // when under its total, how as its How it's paid fact (U5)
    const details = page.getByRole("region", { name: "Bill details" });
    await expect(details).toContainText(/Paid \w{3}, \w{3} \d+/);
    await expect(details).toContainText("Cheque 1042");
    await expectNoPageAction(page, "Record a payment");
    expect((await emailsTo(casey.email)).at(-1)!.subject).toBe(
      "Your receipt for bill EC-000001",
    );
  },
);

test("Office Staff void a Bill that shouldn't have gone out", async ({
  page,
}) => {
  const { billId } = await billed({ payment: "on_page" });
  await signedInAs(page, olive.email);
  await page.goto(`/office/bills/${billId}`);

  await pageAction(page, "Cancel bill");
  const dialog = page.getByRole("alertdialog", {
    name: "Cancel bill EC-000001?",
  });
  // a reason is needed
  await dialog.getByRole("button", { name: "Cancel bill" }).click();
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Why it's cancelled" })
    .fill("Sent before the Adjustment was agreed");
  await dialog.getByRole("button", { name: "Cancel bill" }).click();

  await expect(dialog).toBeHidden();
  await expect(titleBadge(page, "Cancelled")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Bill details" }),
  ).toContainText("Sent before the Adjustment was agreed");
  expect((await emailsTo(casey.email)).at(-1)!.subject).toBe(
    "Bill EC-000001 is cancelled",
  );
});

test(
  "the Client opens their Bill from its email and pays it on its page",
  { tag: "@smoke" },
  async ({ page }) => {
    await billed({ payment: "on_page" });
    await signedInAs(page, casey.email);

    // their Home leads with it
    const owed = page.getByRole("region", { name: "To pay" });
    await expect(owed).toContainText("Bill EC-000001 is due by Mon, Jan 26");
    await expect(
      owed.getByRole("link", { name: "Pay the bill" }),
    ).toBeVisible();
    // and so do their Payments, which lead to it
    await page.getByRole("link", { name: "Payments" }).click();
    await expect(page.getByText("To pay")).toBeVisible();
    await expect(
      page.getByText("Bill EC-000001 is due by Mon, Jan 26"),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Pay the bill" }),
    ).toBeVisible();

    await page.goto(
      await linkIn(casey.email, "Your bill EC-000001 from Empire Cleaning"),
    );
    await expect(heading(page)).toHaveText("Bill EC-000001");
    // paying it is the page's next step
    const details = page.getByRole("region", { name: "Bill details" });
    await expect(details).toContainText("To pay by Mon, Jan 26");
    // Casey has her home and her premises, so it says where, once, as its
    // cleans were all at one; with one property it wouldn't (#534's UX
    // review U8; bills.test.ts)
    await expect(details).toContainText(
      "41-12 Austin St, 4B, Forest Hills, 11375",
    );
    await expect(
      details.getByRole("link", {
        name: "Deep Clean, Wed, Jan 7, 9:00 AM",
        exact: true,
      }),
    ).toBeVisible();
    await expectNextStep(page, "Pay this bill");
    // the fake's form, in the part a card goes in
    const { form, pay } = await payThisBill(page);
    await expect(form).toContainText(
      "Test payments: no card is needed. Paying uses a test card ending 4242.",
    );
    await pay.click();

    await expect(page.getByText("Thank you, your bill is paid")).toBeVisible();
    await expect(titleBadge(page, "Paid")).toBeVisible();
    // when, under its total; where, as how it's paid, no longer "by card"
    const paid = page.getByRole("region", { name: "Bill details" });
    await expect(paid).toContainText("Paid Mon, Jan 12");
    await expect(paid.getByText("On this page", { exact: true })).toBeVisible();
    await expectNoPageAction(page, "Pay this bill");

    // their Payments show it paid, and owe nothing
    await goTo(page, "Payments");
    await expect(page.getByText("Nothing", { exact: true })).toBeVisible();
    await openTile(page, "All payments");
    await expect(listRows(page, "All payments")).toContainText([
      /Bill EC-000001/,
    ]);
  },
);

// the one rule: nothing else moves its money while our Charge may still
// take it (#534, ADR-0022). Its page says so before she tries (the test
// "a Bill we try again ourselves…"), and a page opened before our Charge
// started is turned down when pressed:
// the dialog says why once the page has caught up, its button greyed and
// what she typed kept, and stops saying it once the payment is done
test("a Bill's dialog opened before its card payment started says why it can't be done once pressed", async ({
  page,
}) => {
  const { billId } = await billed({ failing: "processing" });
  await signedInAs(page, olive.email);
  // the Bill as its page loaded it before our Charge started, until it's
  // pressed; then once its payment is done, unpaid (the page also loads it
  // again when its tab is shown)
  let before = true;
  let done = false;
  await page.route(`**/api/bills/${billId}`, async (route) => {
    if (!before && !done) return route.fallback();
    const response = await route.fetch();
    const bill = (await response.json()) as BillView;
    await route.fulfill({
      response,
      json: before
        ? { ...bill, unpaid: null, canCancelOrRecord: true }
        : { ...bill, canCancelOrRecord: true },
    });
  });

  await page.goto(`/office/bills/${billId}`);
  await pageAction(page, "Record a payment");
  const record = page.getByRole("dialog", { name: "Record a payment" });
  const how = record.getByRole("textbox", { name: "How it was paid" });
  await how.fill("Cheque 1042");
  before = false;
  await record.getByRole("button", { name: "Record payment" }).click();
  // info, as it waits on us: a status, not a danger alert
  await expect(record.getByRole("status")).toHaveText(paymentNotDone.record);
  await expect(record.getByRole("alert")).toHaveCount(0);
  await expect(
    record.getByRole("button", { name: "Record payment" }),
  ).toBeDisabled();
  await expect(how).toHaveValue("Cheque 1042");
  await record.getByRole("button", { name: "Cancel" }).click();
  await expect(record).toBeHidden();

  before = true;
  await page.reload();
  await pageAction(page, "Cancel bill");
  const cancel = page.getByRole("alertdialog", {
    name: "Cancel bill EC-000001?",
  });
  await cancel
    .getByRole("textbox", { name: "Why it's cancelled" })
    .fill("Sent in error");
  before = false;
  await cancel.getByRole("button", { name: "Cancel bill" }).click();
  await expect(cancel.getByRole("status")).toHaveText(paymentNotDone.cancel);
  await expect(cancel.getByRole("alert")).toHaveCount(0);
  await expect(
    cancel.getByRole("button", { name: "Cancel bill" }),
  ).toBeDisabled();
  await expect(
    cancel.getByRole("textbox", { name: "Why it's cancelled" }),
  ).toHaveValue("Sent in error");

  // left open while the payment ends unpaid: once she's back on the tab,
  // the button is back on and nothing says it's still going through
  done = true;
  await returnToTab(page);
  await expect(
    cancel.getByRole("button", { name: "Cancel bill" }),
  ).toBeEnabled();
  await expect(cancel.getByText(paymentNotDone.cancel)).toBeHidden();
  await expect(
    cancel.getByRole("textbox", { name: "Why it's cancelled" }),
  ).toHaveValue("Sent in error");
});

// a payment on a Bill's page that took nothing, seen in the dialog (#534):
// the dialog says why and what to do; once it's closed, the Bill's page
// says it too, before its due date, as do their Payments and the Office's
// page, so when they call, Olive sees what they saw
test("a Client's payment on a Bill's page that didn't go through says why, there, on Payments and to the Office", async ({
  page,
  browser,
}) => {
  const { billId } = await billed({ payment: "on_page" });
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await failCharges("insufficient_funds");
  const { form, pay } = await payThisBill(page);
  await pay.click();
  await expect(
    form.getByText(
      "Your payment didn't go through (there wasn't enough money in the account), so nothing was taken. Please try again, or use another card.",
      { exact: true },
    ),
  ).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();

  await expect(titleBadge(page, "Unpaid")).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByText(
        "Your payment didn't go through (there wasn't enough money in the account). Please try again, or use another card.",
        { exact: true },
      ),
  ).toBeVisible();
  // its due date still ahead
  await expect(
    page.getByRole("region", { name: "Bill details" }),
  ).toContainText("To pay by Mon, Jan 26");
  await expectNextStep(page, "Pay this bill");

  await goTo(page, "Payments");
  await expect(page.getByRole("main").getByRole("alert").first()).toHaveText(
    "Your payment didn't go through (there wasn't enough money in the account).",
  );
  await expect(page.getByRole("region", { name: "To pay" })).toContainText(
    "Bill EC-000001 is due by Mon, Jan 26",
  );

  const office = await (await browser.newContext()).newPage();
  await signedInAs(office, olive.email);
  await office.goto(`/office/bills/${billId}`);
  await expect(titleBadge(office, "Unpaid")).toBeVisible();
  await expect(
    office
      .getByRole("main")
      .getByText(
        "The client's payment didn't go through on Jan 12 (there wasn't enough money in the account). They can try again on their bill's page.",
        { exact: true },
      ),
  ).toBeVisible();
  await expectNextStep(office, "Record a payment");

  // paid at the next try
  await failCharges(null);
  await page.goto(`/portal/bills/${billId}`);
  await (await payThisBill(page)).pay.click();
  await expect(titleBadge(page, "Paid")).toBeVisible();
});

// the Client's bank asking them to approve their payment (#534): refused,
// nothing was taken, and the page says so once the dialog's closed (#534's
// UX review U12); left waiting, both pages say so and the Office can't
// cancel or record a payment meanwhile; called off by the Clock once its
// wait is up, both pages say it wasn't approved (UX review U18); then paid
// (paying again while one waits calls it off: bills.test.ts)
test("a Client's payment their bank asks them to approve: refused, left waiting until it's called off, then paid", async ({
  page,
  browser,
}) => {
  const { billId } = await billed({ payment: "on_page" });
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);

  await requireApproval("refused");
  const { form, pay } = await payThisBill(page);
  await pay.click();
  await expect(
    form.getByText(
      "Your payment wasn't approved, so nothing was taken. Please try again, or use another card.",
      { exact: true },
    ),
  ).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  // never approved, nothing failed: Due, and what became of it
  await expect(titleBadge(page, "Due")).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByText(
        "Your payment wasn't approved, so nothing was taken. Please try again, or use another card.",
        { exact: true },
      ),
  ).toBeVisible();

  await requireApproval("pending");
  await (await payThisBill(page)).pay.click();
  await expect(page.getByText("Your payment is pending")).toBeVisible();
  await expect(titleBadge(page, "Due")).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByText(
        "Your bank hasn't approved your payment yet. Approve it in your bank's app, or press Pay this bill to start over: the first payment is called off, so you're only charged once.",
        { exact: true },
      ),
  ).toBeVisible();
  await expectNextStep(page, "Pay this bill");

  const office = await (await browser.newContext()).newPage();
  await signedInAs(office, olive.email);
  await office.goto(`/office/bills/${billId}`);
  await expect(
    office
      .getByRole("main")
      .getByText(
        /^Casey Client is paying this bill online, waiting on their bank to approve it\. If it isn't approved by \d+:\d\d\s[AP]M, it's called off and you can cancel the bill or record a payment\.$/,
      ),
  ).toBeVisible();
  await expectGreyedPageActions(
    office,
    ["Record a payment", "Cancel bill"],
    clientPayingBill.item("Casey"),
  );

  // the next day, the Clock has called it off
  await setClock("2026-01-13T14:00:00Z");
  await settleOpenPayments();
  await page.reload();
  await expect(titleBadge(page, "Due")).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByText(
        "Your payment wasn't approved, so nothing was taken. Please try again, or use another card.",
        { exact: true },
      ),
  ).toBeVisible();
  await office.reload();
  await expect(
    office
      .getByRole("main")
      .getByText(
        "The client's payment on Jan 12 wasn't approved, so nothing was taken. They can try again on their bill's page.",
        { exact: true },
      ),
  ).toBeVisible();

  await requireApproval("approved");
  await (await payThisBill(page)).pay.click();
  await expect(page.getByText("Thank you, your bill is paid")).toBeVisible();
  await expect(titleBadge(page, "Paid")).toBeVisible();
  await office.reload();
  await expect(titleBadge(office, "Paid")).toBeVisible();
});

// #534 Q7: Casey's card is one whose bank asks them to approve each
// payment, so the Bill's automatic Charge was stopped, for them to approve
// on its page; meanwhile their plan is paused, as for any Bill unpaid
const billedOnACardThatAsks = async () => {
  const billed_ = await billed({
    plan: true,
    failing: "authentication_required",
  });
  await failCharges(null);
  await savedCardsAsk();
  return billed_;
};

test("a Bill's payment the Client's bank wants them to approve is theirs to approve on its page, and turned down takes nothing", async ({
  page,
}) => {
  const { billId } = await billedOnACardThatAsks();
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await expect(titleBadge(page, "Needs approval")).toBeVisible();
  await expect(
    page.getByText(
      /^Your bank wants you to approve this payment\. None of it has been taken from your card yet\. Until it's paid, we won't book more cleans on your plan\.$/,
    ),
  ).toBeVisible();
  await expectNextStep(page, "Approve payment");

  await requireApproval("refused");
  await pageAction(page, "Approve payment");
  await expect(
    page.getByText(
      /^The payment wasn't approved\. None of it was taken\. Please try again\. Until it's paid, we won't book more cleans on your plan\.$/,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Use a different card" }),
  ).toBeVisible();
  // nothing waits on their bank now: it's Unpaid, and the press is a fresh
  // payment (#534's UX review U1)
  await expect(titleBadge(page, "Unpaid")).toBeVisible();
  await expectNextStep(page, "Try again");
  // as when they come back to it
  await page.reload();
  await expect(titleBadge(page, "Unpaid")).toBeVisible();
  await expect(
    page.getByText(/^The payment wasn't approved\. None of it was taken\./),
  ).toBeVisible();
  await expectNextStep(page, "Try again");
});

// #534's UX review U20: the Office's Bill read a payment turned down at the
// Client's bank in words of its own, amber; it reads as the Office's Job
// does, red, the day it happened, nothing of the Office's to do, and Today
// says so too, not "Collect the bill" (the user's call, 2026-11-26)
test("Office Staff see a Bill's payment the Client turned down at their bank as Unpaid, theirs to try again", async ({
  page,
}) => {
  const { billId } = await billedOnACardThatAsks();
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await requireApproval("refused");
  await pageAction(page, "Approve payment");
  await expect(titleBadge(page, "Unpaid")).toBeVisible();

  await signedInAs(page, olive.email);
  const attention = await openTile(page, "Money");
  const row = attention
    .getByRole("row")
    .filter({ hasText: "Bill EC-000001 ·" });
  await expect(row).toContainText("Client to try again");
  await row.click();
  await expect(page).toHaveURL(`/office/bills/${billId}`);

  await expect(titleBadge(page, "Unpaid")).toBeVisible();
  await expect(
    page
      .getByRole("alert")
      .getByText(
        /^Casey's payment for this bill wasn't approved at their bank on Jan 12\. None of it was taken\. They can try again on their bill's page, or use another card\. Until it's paid, Casey's cleaning plan at this home is paused\.$/,
      ),
  ).toBeVisible();
  await expect(page.getByText(/wants them to approve/)).toBeHidden();
  await expectNothingNext(page);
});

test("Office Staff see a Bill's payment is the Client's to approve, emailed so, its plan paused", async ({
  page,
}) => {
  const { billId } = await billedOnACardThatAsks();
  await signedInAs(page, olive.email);
  const attention = await openTile(page, "Money");
  const row = attention
    .getByRole("row")
    .filter({ hasText: "Bill EC-000001 ·" });
  await expect(row).toContainText("Client to approve");
  await row.click();
  await expect(page).toHaveURL(`/office/bills/${billId}`);

  await expect(titleBadge(page, "Client to approve")).toBeVisible();
  await expect(
    page.getByText(
      /^Casey's bank wants them to approve this bill's payment\. None of it was taken\. We've emailed them to approve it on their bill's page\. Until it's paid, Casey's cleaning plan at this home is paused\.$/,
    ),
  ).toBeVisible();
  // it's Casey's to do, as on the Office's Job: a payment made another way
  // is still hers to record, from the ⋯ (#534's UX review U2)
  await expectNothingNext(page);
  await pageAction(page, "Record a payment");
  await expect(
    page.getByRole("dialog", { name: "Record a payment" }),
  ).toBeVisible();
});

test("only the Client can open their Bill", async ({ page }) => {
  const { billId } = await billed({ payment: "on_page" });
  // signed out, they're asked to sign in and brought back
  await page.goto(`/portal/bills/${billId}`);
  await expect(page).toHaveURL(/\/sign-in\?next=/);

  // anyone else's Bill doesn't exist for them
  await requestQuoteForPremises(
    { name: "Dana Dentist", email: "dana@example.com" },
    "Dana Dental",
  );
  await signedInAs(page, "dana@example.com");
  await page.goto(`/portal/bills/${billId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Page not found" }),
  ).toBeVisible();
  await expect(page.getByText("Bill EC-000001")).toBeHidden();
});

test("a Bill whose Charge failed is under Needs attention, holds the plan, and paying it lifts the hold", async ({
  page,
  browser,
}) => {
  const { billId, planId } = await billed({ plan: true, failing: true });
  await signedInAs(page, olive.email);

  const attention = await openTile(page, "Money");
  const unpaidBill = attention
    .getByRole("row")
    .filter({ hasText: "Bill EC-000001 ·" });
  await expect(unpaidBill).toContainText("Collect the bill");
  const onHold = attention
    .getByRole("row")
    .filter({ hasText: "Collect what's owed to resume the plan" });
  await expect(onHold).toContainText("bill EC-000001 unpaid");
  await unpaidBill.click();
  await expect(page).toHaveURL(`/office/bills/${billId}`);
  // and which of the client's plans it pauses, by its home
  await expect(
    page.getByText(
      /^Its payment didn't go through( \(.+\))?\. We've emailed the client to update their card\. Once they do, we try the payment again\. Until it's paid, the client's cleaning plan at this home is paused\.$/,
    ),
  ).toBeVisible();
  // recording one made another way is the Office's next step; and the
  // card it was to be charged to, never charged (#499)
  await expectNextStep(page, "Record a payment");
  await expect(
    page.getByRole("region", { name: "Bill details" }),
  ).not.toContainText(/Paid \w{3}, /);

  await page.goto(`/office/service-plans/${planId}`);
  const hold = page.getByRole("status").filter({ hasText: "Paused." });
  await expect(hold).toContainText("bill EC-000001");
  await expectNextStep(page, "See bill EC-000001");

  // the Client's Payments say what the pause means under what's owed
  await failCharges(null);
  const client = await (await browser.newContext()).newPage();
  await signedInAs(client, casey.email);
  await client.goto("/portal/payments");
  await expect(client.getByRole("region", { name: "To pay" })).toContainText(
    "Until it's paid, we won't book more cleans on your plan.",
  );

  // and they pay it from their plan's page
  await client.goto(`/portal/plans/${planId}`);
  await expect(
    client
      .getByRole("status")
      .filter({ hasText: "Your cleaning plan is paused" }),
  ).toContainText("bill EC-000001");
  await pageAction(client, "Pay bill EC-000001");
  // which says the plan is paused till it's paid
  await expect(
    client.getByText(
      /^We couldn't take \$[\d.,]+ for this bill.* Until it's paid, we won't book more cleans on your plan\.$/,
    ),
  ).toBeVisible();
  // it was never charged to their card, as it would have been (#499)
  const details = client.getByRole("region", { name: "Bill details" });
  await expect(details).toContainText("From your card, automatically");
  await expect(details).not.toContainText("Charged to your card");
  await expectNextStep(client, "Pay this bill");
  await (await payThisBill(client)).pay.click();
  await expect(titleBadge(client, "Paid")).toBeVisible();

  await client.goto(`/portal/plans/${planId}`);
  await expect(client.getByText("Active", { exact: true })).toBeVisible();
  // its cleans go on Bills, not charged one by one
  await expect(
    client.getByText(
      /^Each week's cleans go on one bill, made the following Monday and charged to your card\./,
    ),
  ).toBeVisible();
  await expect(client.getByText("Your cleaning plan is paused")).toBeHidden();
});

// a declined Bill's Your card, saying what for and why, with Try this card
// again pressed once the card `then` takes it, declines it again, or the
// provider leaves it processing; the alert, for what the test reads next
const triedOnYourCard = async (
  page: Page,
  then: "takes" | "declines" | "processing",
) => {
  const { billId } = await billed({ failing: "insufficient_funds" });
  if (then !== "declines") {
    await failCharges(then === "takes" ? null : "processing");
  }
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await page.getByRole("link", { name: "Update your card" }).click();

  const needed = page.getByRole("alert").filter({ hasText: "Payment needed" });
  await expect(needed).toContainText(
    /^Payment needed\. We couldn't take \$[\d.,]+ for bill EC-000001 from your Test card ending 4242 \(there wasn't enough money in the account\)\. Try it again, or save a different card below\./,
  );
  await needed.getByRole("button", { name: "Try this card again" }).click();
  return { billId, needed };
};

// a Bill its card failed is one Your card tries again, as it does a clean,
// and then says it's taken, in place of the alert, as saving a card says
// it (#499, #508's review F26)
test("Your card tries a declined Bill again, and says it's taken", async ({
  page,
}) => {
  const { needed } = await triedOnYourCard(page, "takes");
  await expect(needed).toHaveCount(0);
  await expect(
    page.getByText(
      /^Paid\. We took \$[\d.,]+ for bill EC-000001 from your Test card ending 4242\.$/,
    ),
  ).toBeVisible();
});

test("a Bill Your card's retry paid reads charged to the card", async ({
  page,
}) => {
  const { billId } = await triedOnYourCard(page, "takes");
  await expect(page.getByText(/^Paid\. We took /)).toBeVisible();
  await page.goto(`/portal/bills/${billId}`);
  await expect(titleBadge(page, "Paid")).toBeVisible();
  // when, under the total, and from their card, not "on this page"
  // (#508's UX review U16)
  await expect(page.getByText(/^Paid \w{3}, \w{3} \d+$/)).toBeVisible();
  await expect(page.getByText("From your card, automatically")).toBeVisible();
  await expect(page.getByText("On this page")).toHaveCount(0);
});

// one that fails again keeps the alert, which says it was tried and why,
// in this page's words, with no toast offering another fix (#499, #508's
// review F27, UX review U17, U18)
test("Your card's retry that fails again says why, and keeps the way out", async ({
  page,
}) => {
  const { needed } = await triedOnYourCard(page, "declines");
  await expect(needed).toContainText(
    "Payment needed. We tried it again. We couldn't take $269.47 for bill EC-000001 from your Test card ending 4242 (there wasn't enough money in the account). Try it again, or save a different card below.",
  );
  await expect(page.getByText(/still didn't go through/)).toHaveCount(0);
  await expect(
    needed.getByRole("button", { name: "Try this card again" }),
  ).toBeVisible();
});

// an expired card can't be taken however often it's tried: Your card asks
// for a new one, with no retry to press (#499's UX review U1)
test("Your card asks for a new card in place of an expired one, with no retry", async ({
  page,
}) => {
  const { billId } = await billed({ failing: "expired_card" });
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  // the Bill's own page still offers paying it there (review F12)
  await expect(
    page
      .getByRole("main")
      .getByText(
        "We couldn't take $269.47 for this bill (the card has expired). Please pay it, or save a new card and we'll try again straight away.",
        { exact: true },
      ),
  ).toBeVisible();
  await page.getByRole("link", { name: "Update your card" }).click();

  const needed = page.getByRole("alert").filter({ hasText: "Payment needed" });
  await expect(needed).toContainText(
    "We couldn't take $269.47 for bill EC-000001 from your Test card ending 4242 (the card has expired). Save a new card below and we'll try again straight away.",
  );
  await expect(needed.getByRole("button")).toHaveCount(0);
});

// the provider leaves the retried charge processing: it may yet be taken
// or declined, so Your card says it's pending, never that it's paid, and
// the Bill says so too (critical diff review C7, #508's review F26)
test("Your card's retry still going through says so, not that it's paid", async ({
  page,
}) => {
  const { billId, needed } = await triedOnYourCard(page, "processing");
  // in the app's words for a payment on its way (#499's UX review U7)
  await expect(
    page.getByText(
      /^Payment pending\. Still going through: \$[\d.,]+ for bill EC-000001\. Nothing you need to do\.$/,
    ),
  ).toBeVisible();
  await expect(page.getByText(/^Paid\./)).toHaveCount(0);
  await expect(needed).toHaveCount(0);
  await page.goto(`/portal/bills/${billId}`);
  await expect(titleBadge(page, "Payment pending")).toBeVisible();
});

// a press on a page loaded before the Bill's payment started going through
// elsewhere (its own page, another tab) isn't the card's answer: the
// server's refusal says why, not "We tried it again" (critical review C19,
// #508's review F31; one test for every 409 that isn't the card's own)
test("Your card's press on a Bill already going through says it's pending", async ({
  page,
}) => {
  const { billId } = await billed({ failing: "insufficient_funds" });
  await signedInAs(page, casey.email);
  await page.goto("/portal/payment-method");
  const needed = page.getByRole("alert").filter({ hasText: "Payment needed" });
  await expect(
    needed.getByRole("button", { name: "Try this card again" }),
  ).toBeVisible();

  // meanwhile, on the Bill's page in another tab, their saved card is
  // tried and the provider leaves it processing
  await failCharges("processing");
  const other = await page.request.post(`/api/bills/mine/${billId}/payment`, {
    data: {},
  });
  expect(other.status()).toBe(200);

  await needed.getByRole("button", { name: "Try this card again" }).click();
  await expect(
    page.getByText("This bill's payment is pending. Nothing you need to do.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/We tried it again/)).toHaveCount(0);
});

// a clean done and not yet billed: Payments says what Monday's Bill holds
// so far, not "all paid up" (#508)
test("Payments says what's on the next Bill so far", async ({ page }) => {
  await billed({ unbilled: true });
  await signedInAs(page, casey.email);
  await page.goto("/portal/payments");
  const next = page.getByRole("region", { name: "Next bill" });
  await expect(next).toContainText("$269.47");
  await expect(next).toContainText(
    "So far. We'll charge your card on Mon, Jan 12",
  );
});

// a Bill's payment we try again ourselves waits on us: its badge and its
// alert say so alike, the Office's and the Client's (#493 PR 14), and that
// its plan is paused, the Office's naming the plan's home and why; and the
// Client is offered no second payment, as ours may still take it (#533).
// Their Payments say it calmly: the next test
test("a Bill we try again ourselves reads as payment pending, not failed, says its plan is paused, and offers no Pay", async ({
  page,
  browser,
}) => {
  const { billId } = await billed({ plan: true, failing: "processing" });

  // the Office's says what it can't do yet and why, and which plan, with
  // both greyed: nothing else moves its money while our Charge may still
  // take it (#534, ADR-0022)
  const office = await (await browser.newContext()).newPage();
  await signedInAs(office, olive.email);
  await office.goto(`/office/bills/${billId}`);
  await expect(titleBadge(office, "Payment pending")).toBeVisible();
  await expect(office.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(
    office.getByText(
      `${paymentNotDone.page} Until it's paid, the client's cleaning plan at this home is paused.`,
      { exact: true },
    ),
  ).toBeVisible();
  await expectGreyedPageActions(
    office,
    ["Record a payment", "Cancel bill"],
    paymentNotDone.item,
  );

  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await expect(titleBadge(page, "Payment pending")).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(
    page
      .getByRole("main")
      .getByRole("status")
      .filter({ hasText: "Nothing you need to do." }),
  ).toHaveText(
    "Nothing you need to do. Until it goes through, we won't book more cleans on your plan.",
  );
  await expectNoPageAction(page, "Pay this bill");
});

// nothing to pay while it's ours, so their Payments' card asks nothing:
// not "To pay" but Payment pending, info as the Bill is, one short line,
// the Bill a link to see, not the page's primary (#493); its plan's pause
// in its fewest words, what's booked left to its Bill, the test above (#536)
test("Payments says a Bill we try again ourselves needs nothing from them", async ({
  page,
}) => {
  const { billId } = await billed({ plan: true, failing: "processing" });
  await signedInAs(page, casey.email);
  await page.goto("/portal/payments");

  const card = page.getByRole("region", { name: "Payment pending" });
  for (const line of [
    "Bill EC-000001 · Nothing you need to do.",
    "Until it goes through, we won't book more cleans on your plan.",
  ])
    await expect(card.getByText(line, { exact: true })).toBeVisible();
  await expect(card).not.toContainText("paused");
  await expect(page.getByRole("region", { name: "To pay" })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  // nothing next: the link is outlined, and no Pay anywhere on the page
  const see = card.getByRole("link", { name: "See the bill" });
  await expect(see).toHaveAttribute("href", `/portal/bills/${billId}`);
  await expect(see).toHaveClass(/(^|\s)border-primary(\s|$)/);
  await expect(see).not.toHaveClass(/(^|\s)bg-primary(\s|$)/);
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Pay / }),
  ).toHaveCount(0);
});

test("a late Bill with no cleaning plan on it says no plan is paused, to the Client or the Office", async ({
  page,
  browser,
}) => {
  const { billId } = await billed({ payment: "on_page" });
  // the day after it was due by, after 8am New York
  await setClock("2026-01-27T14:00:00Z");
  await chaseBills();

  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await expect(
    page.getByText("This bill wasn't paid by its due date.", {
      exact: true,
    }),
  ).toBeVisible();

  const office = await (await browser.newContext()).newPage();
  await signedInAs(office, olive.email);
  await office.goto(`/office/bills/${billId}`);
  await expect(
    office.getByText(
      "It wasn't paid by its due date. We remind the client each week until it's paid.",
      { exact: true },
    ),
  ).toBeVisible();
});

test(
  "a Bill's page prints as the Bill alone",
  { tag: "@desktop" },
  async ({ page }) => {
    const { billId } = await billed({ payment: "on_page" });
    await signedInAs(page, casey.email);
    await page.goto(`/portal/bills/${billId}`);
    await expect(heading(page)).toHaveText("Bill EC-000001");

    await page.emulateMedia({ media: "print" });
    await expect(heading(page)).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Bill details" }),
    ).toBeVisible();
    // Empire Cleaning's logo heads it, and nothing around it to press
    await expect(
      page
        .getByRole("img", { name: "Empire Cleaning & Pro Services" })
        .filter({ visible: true }),
    ).toHaveCount(1);
    for (const nav of await page.getByRole("navigation").all()) {
      await expect(nav).toBeHidden();
    }
    await expect(
      page
        .getByRole("button", { name: /^(Pay this bill|Print)$/ })
        .filter({ visible: true }),
    ).toHaveCount(0);
    // on paper, whom it bills, and where it's paid: "this page" is the
    // sheet in hand, given as its page by its number, not its own long
    // address (#562's UX review U1, U2, U6)
    await expect(page.getByText(/^Billed to .*Casey Client/)).toBeVisible();
    const details = page.getByRole("region", { name: "Bill details" });
    await expect(details.getByText("Pay online, by card")).toBeVisible();
    await expect(
      details.getByText(/^\S+\/portal\/bills\/EC-000001$/),
    ).toBeVisible();
    await expect(details.getByText("On this page, by card")).toBeHidden();

    // and that address, typed as it's read, leads to the Bill's page
    await page.goto("/portal/bills/ec-000001");
    await expect(page).toHaveURL(`/portal/bills/${billId}`);
    await expect(heading(page)).toHaveText("Bill EC-000001");
  },
);

// a clean's receipt says where the rest of its money went: the Bill, by its
// number and where it stands, a link to it, and no "Paid" total that is
// only the Deposit (#493 PR 4's UX review, U2 and U15)
test("a weekly-billed clean's receipt names its Bill and where it stands", async ({
  page,
}) => {
  const { jobId, billId } = await billed();
  await signedInAs(page, casey.email);
  await page.goto(`/portal/jobs/${jobId}`);

  // done, how long it was to take goes: the receipt says when it was
  await expect(page.getByRole("region", { name: "Details" })).not.toContainText(
    "How long",
  );
  const receipt = page.getByRole("region", { name: "Your receipt" });
  const bill = receipt.getByRole("link", { name: "Bill EC-000001" });
  await expect(bill.locator("..")).toHaveText("Bill EC-000001Paid");
  await expect(receipt.getByText("Paid", { exact: true })).toHaveCount(1);
  // ending on the receipt, for its picture (pr:shots)
  await expect(bill).toHaveAttribute("href", `/portal/bills/${billId}`);
});

// the Office giving back all or part of a paid Bill to its card (ADR-0038,
// #534): it opens the Refund dialog, at what's left
const refundDialog = async (page: Page) => {
  await pageAction(page, "Refund this bill");
  return page.getByRole("dialog", { name: "Refund bill EC-000001" });
};
const amount = (dialog: ReturnType<Page["getByRole"]>) =>
  dialog.getByRole("textbox", { name: "Amount" });
const details = (page: Page) =>
  page.getByRole("region", { name: "Bill details" });

test("Office Staff refund part of a paid Bill, then the rest, and the Client reads each", async ({
  page,
}) => {
  const { billId } = await billed();
  await signedInAs(page, olive.email);
  await page.goto(`/office/bills/${billId}`);
  await expect(titleBadge(page, "Paid")).toBeVisible();

  let dialog = await refundDialog(page);
  await expect(dialog).toContainText(
    "It goes back to the Test card ending 4242 it was paid with, and we email Casey.",
  );
  // it starts at the whole of it; more than that can't be pressed
  const whole = await amount(dialog).inputValue();
  await amount(dialog).fill("100000");
  await expect(dialog.getByText(/^Enter an amount up to \$/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Refund", exact: true }),
  ).toBeDisabled();
  await amount(dialog).fill("20");
  await dialog.getByRole("button", { name: "Refund $20.00" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Refund made")).toBeVisible();
  // part back: still Paid, with a row saying where it went
  await expect(titleBadge(page, "Paid")).toBeVisible();
  await expect(details(page)).toContainText(
    /Refunded [^,]+, [^,]+, to Test card ending 4242/,
  );
  expect((await emailsTo(casey.email)).at(-1)!.subject).toBe(
    "We've refunded $20.00 of bill EC-000001",
  );

  // the rest: the dialog says what's back and starts at what's left
  dialog = await refundDialog(page);
  await expect(dialog).toContainText("$20.00 of it has gone back already.");
  await expect(amount(dialog)).not.toHaveValue(whole);
  await dialog.getByRole("button", { name: /^Refund \$/ }).click();
  await expect(dialog).toBeHidden();
  await expect(titleBadge(page, "Refunded")).toBeVisible();
  await expectNoPageAction(page, "Refund this bill");

  // the Client reads both, where they went said once under them, and
  // the bill Refunded (#534's UX review U10)
  await signedInAs(page, casey.email);
  await page.goto(`/portal/bills/${billId}`);
  await expect(titleBadge(page, "Refunded")).toBeVisible();
  await expect(
    details(page).getByText(/^Refunded [A-Z][a-z]{2}, /),
  ).toHaveCount(2);
  await expect(details(page)).toContainText(
    "Each went back to your Test card ending 4242.",
  );
});

// ends on the dialog, for its picture (pr:shots)
test("a refund the provider turns down says why and what to do, and the dialog says what's back already", async ({
  page,
}) => {
  const { billId } = await billed();
  await signedInAs(page, olive.email);
  await page.goto(`/office/bills/${billId}`);
  let dialog = await refundDialog(page);
  await amount(dialog).fill("20");
  await dialog.getByRole("button", { name: "Refund $20.00" }).click();
  await expect(dialog).toBeHidden();

  await failRefunds("charge_disputed");
  dialog = await refundDialog(page);
  await expect(dialog).toContainText("$20.00 of it has gone back already.");
  await expect(dialog).toContainText(/Up to \$/);
  await amount(dialog).fill("50");
  await dialog.getByRole("button", { name: "Refund $50.00" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Stripe turned this refund down: Casey had disputed the payment with their bank. Stripe holds what Casey disputed until the bank decides. To give all of it back, accept the dispute in Stripe. To give back less, answer the dispute there and say so.",
  );
  // no amount goes while it's disputed: pressing again can't work
  await expect(
    dialog.getByRole("button", { name: "Refund $50.00" }),
  ).toBeDisabled();
});

test("a refund that fails after it's made asks the Office to give it back another way, and one turned down stays on the Bill", async ({
  page,
}) => {
  const { billId } = await billed();
  await signedInAs(page, olive.email);
  await page.goto(`/office/bills/${billId}`);
  // turned down: nothing moved, said once on the Bill
  await failRefunds("charge_disputed");
  let dialog = await refundDialog(page);
  await amount(dialog).fill("50");
  await dialog.getByRole("button", { name: "Refund $50.00" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await failRefunds(null);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(details(page)).toContainText(
    "turned down by Stripe: Casey had disputed the payment with their bank",
  );

  dialog = await refundDialog(page);
  await amount(dialog).fill("20");
  await dialog.getByRole("button", { name: "Refund $20.00" }).click();
  await expect(dialog).toBeHidden();

  await failLastRefund();
  await page.reload();
  await expect(
    page.getByRole("alert").or(page.getByRole("status")).filter({
      hasText: "Refunding $20.00 to Casey failed. Give it back another way.",
    }),
  ).toBeVisible();
  await expect(details(page)).toContainText(/Refund .* failed\$20\.00/);
  // the badge says what waits on her, not Paid's all-clear
  await expect(titleBadge(page, "Refund failed")).toBeVisible();
  await expectGreyedPageActions(
    page,
    ["Refund this bill"],
    "A refund to this card failed.",
  );
});

// C3: a Bill's refund names no clean, so undoing a clean's completion after
// it warns that all of what its Bills charged still comes off the next Bill
// (the user's call, C3)
test("undoing a clean's completion after its Bill was refunded warns the money goes back twice", async ({
  page,
}) => {
  const { billId, jobId, clientId } = await billed();
  await signedInAs(page, olive.email);
  await page.goto(`/office/bills/${billId}`);
  const dialog = await refundDialog(page);
  const total = (
    await dialog.getByRole("button", { name: /^Refund \$/ }).innerText()
  ).replace("Refund ", "");
  await dialog.getByRole("button", { name: /^Refund \$/ }).click();
  await expect(titleBadge(page, "Refunded")).toBeVisible();

  // the Client's receipt for the clean: its share came back with the rest
  await signedInAs(page, casey.email);
  await page.goto(`/portal/jobs/${jobId}`);
  const receipt = page.getByRole("region", { name: "Your receipt" });
  const bill = receipt.getByRole("link", { name: "Bill EC-000001" });
  await expect(bill.locator("..")).toHaveText("Bill EC-000001Refunded");
  await expect(receipt).toContainText("$0.00");

  await signedInAs(page, olive.email);
  await page.goto(`/office/jobs/${jobId}`);
  // the Office's Money says so too, with what the clean put on the Bill,
  // not $0.00
  await expect(
    page.getByRole("link", { name: "On bill EC-000001" }).locator(".."),
  ).toHaveText("On bill EC-000001Refunded");
  await expect(page.getByRole("main")).toContainText(
    `${total}On bill EC-000001Refunded`,
  );
  await pageAction(page, "Mark not done");
  const undo = page.getByRole("alertdialog");
  await expect(undo).toContainText(
    `Bill EC-000001 already gave back ${total} for this clean, so what this takes off their next bill is on top of it.`,
  );
  await undo.getByRole("button", { name: "Keep it" }).click();

  // billed per clean now, the undo refunds what's left of what they paid,
  // which is the deposit, and says so (#534's critical review C11, C15,
  // UX review U16)
  await page.goto(`/office/clients/${clientId}`);
  const billing = page.getByRole("region", { name: "Billing" });
  await billing.getByRole("button", { name: "Edit" }).click();
  const switching = page.getByRole("dialog", { name: "Billing" });
  await switching.getByText("Bill weekly").click();
  await switching.getByRole("button", { name: "Save" }).click();
  await expect(billing).toContainText("Per job, when each is done");
  await page.goto(`/office/jobs/${jobId}`);
  await pageAction(page, "Mark not done");
  await expect(undo).toContainText(
    `Bill EC-000001 already gave back ${total} for this clean, so this refund is on top of it.`,
  );
  await expect(undo).toContainText(
    "It goes back to booked and $89.82 is refunded from the deposit.",
  );
});
