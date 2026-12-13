import {
  CalendarDays,
  CalendarSync,
  CalendarX,
  CircleCheck,
  ClipboardCheck,
  LayoutDashboard,
  Printer,
} from "lucide-react";
import { afterEach, expect, onTestFinished, test } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { Card } from "../Card.tsx";
import { Dialog } from "../Dialog.tsx";
import { Section } from "../Section.tsx";
import { Timeline, TimelineItem } from "../Timeline.tsx";
import { AppLayout } from "./AppLayout.tsx";
import type { PageAction } from "./PageActions.tsx";
import { HomePage } from "./HomePage.tsx";
import { DetailsCard, RecordPage } from "./RecordPage.tsx";

const box = (element: Element) => element.getBoundingClientRect();
const region = (name: string) => page.getByRole("region", { name }).element();
const button = (name: string) => page.getByRole("button", { name }).element();

afterEach(() => page.viewport(414, 896));

// one column at every width, History last: beside the parts, it competed
// with the page (#493). With nothing beside it, the details card runs to
// the header's button, not 22rem short of it (#493 G4.4)
test("a Record on a wide screen is one column, its History last, lined up with its header", async () => {
  await page.viewport(1440, 900);
  await render(
    <RecordPage
      trail={[{ label: "Bills", href: "#" }, { label: "EC-000123" }]}
      title="Bill EC-000123"
      actions={[{ label: "Print", icon: Printer, onAction: () => {} }]}
      details={<DetailsCard label="Details" title="$1,240.00" />}
      history={
        <Timeline aria-label="History, newest first">
          <TimelineItem icon={CircleCheck} title="Paid" when="Nov 12" />
        </Timeline>
      }
    >
      <Section title="Money">
        <Card>$1,240.00</Card>
      </Section>
    </RecordPage>,
  );

  expect(box(region("History")).top).toBeGreaterThan(
    box(region("Money")).bottom,
  );
  expect(box(region("History")).right).toBe(box(region("Details")).right);
  expect(box(region("Details")).right).toBe(box(button("Print")).right);
});

const visitWith = (next?: PageAction) => (
  <AppLayout
    area="Office area"
    nav={[
      { href: "#", label: "Schedule", icon: LayoutDashboard, isCurrent: true },
    ]}
    foot={() => null}
  >
    <RecordPage
      trail={[{ label: "Schedule", href: "#" }, { label: "Site visit" }]}
      title="Site visit"
      next={next}
      actions={[
        {
          label: "Move or change",
          icon: CalendarSync,
          dialog: (state) => (
            <Dialog title="Move this visit" {...state}>
              When it's for
            </Dialog>
          ),
        },
        { label: "Cancel visit", icon: CalendarX, danger: true, onAction() {} },
      ]}
      details={<DetailsCard label="Details" title="Mon, Nov 9, 9:00 AM" />}
    >
      <Section title="Notes">
        <Card>
          <div className="h-[200vh]">Long notes</div>
        </Card>
      </Section>
    </RecordPage>
  </AppLayout>
);
const visit = visitWith({
  label: "Record findings",
  icon: ClipboardCheck,
  onAction() {},
});

// the one copy of the next step there to press: the title row's, at its
// end and lined up with the content; once the window's top reaches it, the header that sticks
// at the top, lined up with it too (#493)
test("a Record's next step on a wide screen is at the title row's end, then sticks at the top", async () => {
  await page.viewport(1024, 768);
  await render(visit);
  const press = page.getByRole("button", { name: "Record findings" });
  const more = page.getByRole("button", { name: "More actions" });

  await expect.element(press).toBeVisible();
  expect(box(more.element()).right).toBe(box(region("Details")).right);
  // named as a phone's foot is, the one copy there to press
  expect(
    page
      .getByRole("group", { name: "What to do" })
      .getByRole("button", { name: "Record findings" })
      .all(),
  ).toHaveLength(1);

  // scrolled until the button is cut by the window's top: never half a
  // button, the header that sticks is there already. In view at the top,
  // its bar's edge the content's, its button inside the bar's padding
  window.scrollTo(0, box(press.element()).top + 10);
  await expect.poll(() => box(press.element()).top).toBeGreaterThan(0);
  expect(box(press.element()).bottom).toBeLessThan(80);
  expect(box(more.element()).right).toBeGreaterThan(
    box(region("Details")).right - 24,
  );
  expect(box(more.element()).right).toBeLessThan(box(region("Details")).right);

  window.scrollTo(0, 600);
  await expect.element(press).toBeVisible();
  expect(box(press.element()).bottom).toBeLessThan(80);
});

// with nothing next, the ⋯ sticks the same way from md; on a phone it
// stays at the header's end, scrolled with it, and still there to press
test("a Record's ⋯ sticks at the top on a wide screen, and stays on its row on a phone", async () => {
  await page.viewport(1024, 768);
  const { unmount } = await render(visitWith());
  const more = page.getByRole("button", { name: "More actions" });
  await expect.element(more).toBeVisible();
  window.scrollTo(0, 600);
  await expect.poll(() => box(more.element()).top).toBeGreaterThan(0);
  expect(box(more.element()).bottom).toBeLessThan(80);
  await unmount();

  window.scrollTo(0, 0);
  await page.viewport(390, 844);
  await render(visitWith());
  window.scrollTo(0, 600);
  await expect.poll(() => box(more.element()).top).toBeLessThan(0);
  // once the scroll has been watched (two frames), the row's ⋯ is still
  // one to press, not taken out of reach for a header a phone doesn't have
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
  expect(more.all()).toHaveLength(1);
});

// a busy browser can hand the watcher of the title row two reports in one
// call, oldest first: the row in full, then scrolled away. The newest is
// the row now, so the header still comes (#539). The first report is held
// back here and handed over with the next, as Chromium did under load
test("a Record's ⋯ sticks at the top when its row's reports come two at once", async () => {
  const Real = window.IntersectionObserver;
  let held: IntersectionObserverEntry[] | undefined;
  window.IntersectionObserver = class extends Real {
    constructor(
      report: IntersectionObserverCallback,
      options?: IntersectionObserverInit,
    ) {
      super((entries, watch) => {
        if (!held) return void (held = entries);
        report([...held.splice(0), ...entries], watch);
      }, options);
    }
  };
  onTestFinished(() => {
    window.IntersectionObserver = Real;
  });
  await page.viewport(1024, 768);
  await render(visitWith());
  const more = page.getByRole("button", { name: "More actions" });
  await expect.poll(() => held?.length).toBe(1);

  window.scrollTo(0, 600);
  await expect.poll(() => box(more.element()).top).toBeGreaterThan(0);
  expect(box(more.element()).bottom).toBeLessThan(80);
});

// on a phone, read after the facts: pinned at the foot, above the tab bar;
// the rest in a sheet rising from it, the destructive last
test("a Record's next step on a phone is pinned at the foot, the rest in a sheet", async () => {
  await page.viewport(390, 844);
  await render(visit);
  const foot = page.getByRole("group", { name: "What to do" });

  await expect
    .element(foot.getByRole("button", { name: "Record findings" }))
    .toBeVisible();
  expect(
    page.getByRole("button", { name: "Record findings" }).all(),
  ).toHaveLength(1);
  await foot.getByRole("button", { name: "More actions" }).click();
  const sheet = page.getByRole("dialog", { name: "More actions" });
  await expect
    .element(sheet.getByRole("menuitem").last())
    .toHaveTextContent("Cancel visit");
  await expect.poll(() => box(sheet.element()).bottom).toBe(window.innerHeight);

  // a choice's dialog outlives the sheet it closed, and gives focus back
  // to the arrow that opened it
  await sheet.getByRole("menuitem", { name: "Move or change" }).click();
  const move = page.getByRole("dialog", { name: "Move this visit" });
  await expect.element(move).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(move).not.toBeInTheDocument();
  await expect
    .element(foot.getByRole("button", { name: "More actions" }))
    .toHaveFocus();
});

// greyed, its why is on the line above it, as the alert saying it may have
// scrolled away (#534); live, there's no line
test("a Record's greyed next step on a phone says why above it", async () => {
  await page.viewport(390, 844);
  const record = (isDisabled: boolean) => (
    <RecordPage
      trail={[{ label: "Quotes", href: "#" }, { label: "Quote" }]}
      title="Quote"
      next={{
        label: "Record acceptance",
        icon: CircleCheck,
        isDisabled,
        why: "Not while Casey is paying the deposit",
        onAction: () => {},
      }}
    />
  );
  const screen = await render(record(true));
  const foot = page.getByRole("group", { name: "What to do" });
  const why = foot.getByText("Not while Casey is paying the deposit");

  await expect.element(why).toBeVisible();
  await expect
    .element(foot.getByRole("button", { name: "Record acceptance" }))
    .toBeDisabled();
  expect(box(why.element()).bottom).toBeLessThanOrEqual(
    box(button("Record acceptance")).top,
  );
  await screen.rerender(record(false));
  await expect.element(why).not.toBeInTheDocument();
});

// the page's name once (#580's UX review U2): its crumb read out as the
// current page but not drawn, the title naming it, so the crumbs on screen
// end at the way back up. Its actions never take a row of their own (U3):
// on a phone the ⋯ ends the crumbs' line, and the title has the whole width
const home = (next?: PageAction) => (
  <RecordPage
    trail={[
      { label: "Clients", href: "#clients" },
      { label: "Casey Client", href: "#casey" },
      { label: "41-12 Austin Street, Apt 4B, Forest Hills, 11375" },
    ]}
    title="41-12 Austin Street, Apt 4B, Forest Hills, 11375"
    next={next}
    actions={[
      { label: "Correct details", icon: Printer, onAction() {} },
      {
        label: "Remove home",
        icon: CalendarX,
        danger: true,
        onAction() {},
      },
    ]}
  />
);

test("a Record's header on a phone names the page once, its ⋯ at the crumbs' line's end", async () => {
  await page.viewport(390, 844);
  await render(home());
  const crumbs = page.getByLabelText("Breadcrumbs");
  const title = page.getByRole("heading", { level: 1 }).element();
  const more = button("More actions");

  // read out as this page, the way up still a link, the page itself unseen
  const here = crumbs.getByText(
    "41-12 Austin Street, Apt 4B, Forest Hills, 11375",
  );
  await expect.element(here).toHaveAttribute("aria-current", "page");
  expect(box(here.element().closest("li")!).width).toBeLessThanOrEqual(1);
  await expect
    .element(crumbs.getByRole("link", { name: "Casey Client" }))
    .not.toHaveAttribute("aria-disabled");

  // the ⋯ on the crumbs' line, the title below it running past it
  const up = box(crumbs.getByText("Casey Client").element());
  expect(box(more).top).toBeLessThan(up.bottom);
  expect(box(more).bottom).toBeGreaterThan(up.top);
  expect(box(title).top).toBeGreaterThanOrEqual(box(more).bottom);
  expect(box(title).right).toBeGreaterThan(box(more).left);
  // its dots, not its tap area, end at the column's edge, where the title's
  // line does (#580's design review U4): the glyph sits 14 px in from its box
  expect(box(more).right).toBe(box(title).right + 14);
});

// on a phone the trail's first crumb, its section, is read out but not
// drawn where that section has a tab: the top bar names it and the tab is
// the way back, so the crumb would only repeat them (the user's ruling on
// #580's design review U3). With none left, the title tops the header, its
// ⋯ at the title's line's end. A section in the ☰ menu keeps its crumb
test.each([
  ["on the tab bar", false, 0],
  ["in the ☰ menu", true, 1],
])(
  "a Record's section crumb on a phone, its section %s",
  async (_, inMenu, drawn) => {
    await page.viewport(390, 844);
    await render(
      <AppLayout
        area="Client portal"
        nav={[
          { href: "#", label: "Your details", icon: LayoutDashboard },
          { href: "#", label: "Payments", icon: Printer },
          {
            href: "#up",
            label: "Homes",
            icon: CalendarDays,
            isCurrent: true,
            inMenu,
          },
        ]}
        foot={() => null}
      >
        <RecordPage
          trail={[
            { label: "Homes", href: "#up" },
            { label: "41-12 Austin St" },
          ]}
          title="41-12 Austin St"
          actions={[
            { label: "Correct details", icon: Printer, onAction() {} },
            {
              label: "Remove home",
              icon: CalendarX,
              danger: true,
              onAction() {},
            },
          ]}
        />
      </AppLayout>,
    );
    const crumbs = page.getByLabelText("Breadcrumbs");
    const up = crumbs.getByRole("link", { name: "Homes" });
    const title = box(page.getByRole("heading", { level: 1 }).element());
    const more = box(button("More actions"));

    // read out at any width, so the trail still says where the page sits
    await expect.element(up).toHaveAttribute("href", "#up");
    // its step, not its link, is what's drawn or left out
    const step = up.element().closest("li")!;
    expect(box(step).width > 1 ? 1 : 0).toBe(drawn);
    // the ⋯ ends the crumbs' line where one is drawn, else the title's
    if (drawn) expect(more.bottom).toBeLessThanOrEqual(title.top);
    else {
      expect(more.top).toBeLessThan(title.bottom);
      expect(more.bottom).toBeGreaterThan(title.top);
    }
  },
);

// with nothing next, its one action is the page's: on a phone pinned at the
// foot, read after the facts as a next step is, on a Record or a Home alike
// (#580's design review U1, U6); from md at the header's end, one copy
// there to press at a time
const lone = { label: "Edit how we get in", icon: Printer, onAction() {} };
test.each([
  [
    "Record",
    () => (
      <RecordPage
        trail={[
          { label: "Your details", href: "#" },
          { label: "41-12 Austin St" },
        ]}
        title="41-12 Austin St"
        actions={[lone]}
      />
    ),
  ],
  [
    "Home",
    () => (
      <HomePage
        greet="Casey"
        actions={[lone]}
        answer={<Card>Your next clean</Card>}
        tilesLabel="Shortcuts"
        tiles={[]}
      />
    ),
  ],
])(
  "a %s's one action with nothing next is pinned at a phone's foot",
  async (_, draw) => {
    await page.viewport(390, 844);
    const { unmount } = await render(draw());
    const foot = page.getByRole("group", { name: "Actions" });
    const edit = page.getByRole("button", { name: "Edit how we get in" });
    const title = () => box(page.getByRole("heading", { level: 1 }).element());

    await expect
      .element(foot.getByRole("button", { name: "Edit how we get in" }))
      .toBeVisible();
    expect(edit.all()).toHaveLength(1);
    expect(box(edit.element()).top).toBeGreaterThan(title().bottom);
    await unmount();

    await page.viewport(1024, 768);
    await render(draw());
    await expect.element(edit).toBeVisible();
    expect(foot.all()).toHaveLength(0);
    expect(box(edit.element()).top).toBeLessThan(title().bottom);
  },
);

// from md the actions stay on the title's line, the title wrapping beside
// them, never dropping under it to leave an empty band (#580's U3)
test("a Record's long title on a tablet wraps beside its next step", async () => {
  await page.viewport(768, 1024);
  await render(
    home({ label: "Book a site visit", icon: CalendarSync, onAction() {} }),
  );
  const title = box(page.getByRole("heading", { level: 1 }).element());
  const press = box(button("Book a site visit"));

  expect(title.height).toBeGreaterThan(press.height * 1.5);
  expect(press.top).toBeLessThan(title.top + 8);
  expect(title.right).toBeLessThanOrEqual(press.left);
});
