import {
  Link,
  OverlayTriggerStateContext,
  type LinkProps,
} from "react-aria-components";
import { Menu, CircleUserRound, type LucideIcon } from "lucide-react";
import {
  createContext,
  Fragment,
  useContext,
  useId,
  type ReactNode,
} from "react";
import { Button, type ButtonProps } from "../Button.tsx";
import { DialogTrigger } from "../Dialog.tsx";
import { Drawer } from "../Drawer.tsx";
import { Logo } from "../Logo.tsx";
import { Popover } from "../Popover.tsx";
import { staleFade } from "../stale.ts";
import { ThemeToggle } from "../theme.tsx";
import { useUiWords } from "../language.ts";
import { focusRing } from "../utils.ts";
import { LoadingBar, useLoadingShown } from "./LoadingBar.tsx";

// set inside AppLayout, which already gives a page its frame: a layout in
// it (MessagePage) leaves out a frame of its own. `sectionTabbed`: the
// section the phone's top bar names has a tab on its tab bar too, so a
// trail's first crumb, that section, only repeats it there (Breadcrumbs)
export const InAppLayout = createContext<{ sectionTabbed: boolean } | null>(
  null,
);

export type NavItem = {
  // whatever link type the app's router declares (see RouterProvider)
  href: NonNullable<LinkProps["href"]>;
  label: string;
  icon: LucideIcon;
  isCurrent?: boolean;
  // on a phone, not a shortcut in the tab bar, only in the ☰ menu (which
  // lists every section): for an area with more sections than the bar holds
  inMenu?: boolean;
  // the heading over related sections, e.g. "People" over Clients and Staff:
  // items next to each other with the same group sit under one heading. The
  // sidebar and the ☰ menu show it, the rail draws a rule between groups;
  // the tab bar doesn't
  group?: string;
};

// where the account's parts are drawn: "list", every part, at the foot of
// the sidebar and of the ☰ menu; from md to lg, "rail", only what must stay
// one press away (the other language), on the rail itself, and "popover",
// the rest, behind the rail's Account
export type FootPlace = "list" | "rail" | "popover";

export type AppLayoutProps = {
  // which part of the app this is, e.g. "Office" or "Cleaner"
  area: string;
  nav: NavItem[];
  // who is signed in and what they can do (switch area, sign out), one
  // plain item each, at the foot of the sidebar and of a phone's ☰ menu,
  // under a divider, the theme after it; on the rail, by `place`. Given
  // `close` to close the ☰ menu or the rail's Account it's in (the
  // sidebar's does nothing)
  foot: (opts: { close: () => void; place: FootPlace }) => ReactNode;
  // something pressed in the account's parts is under way (switching area):
  // the ☰ menu or the rail's Account holding it stays open
  menuBusy?: boolean;
  // the next page is loading, after a press that leaves this one: this page
  // can't be pressed from then until the next one shows, so a press meant
  // for the next page never lands on this one. Once it has gone on a
  // moment, a bar runs across the top and this page fades; a screen reader
  // hears "Loading…" once (#454)
  loading?: boolean;
  children: ReactNode;
};

// the frame around every screen. On a phone: a top bar holding only a ☰
// and the section's name, a bottom tab bar within thumb reach of five
// shortcuts at most (the items not inMenu), and the drawer the ☰ opens,
// the full menu: every section as the sidebar lists them, then the
// account's parts and the theme at its foot (#200, #305). From lg (1024)
// a sidebar, with the same foot. Between them, from md (768), the sidebar
// folds to a rail, each section's icon with its name small under it, so a
// narrow laptop window keeps a laptop's ways and its room for the page,
// and a touch tablet, which never hovers, still reads each name: the
// current one highlighted, and at its foot the other language, named in
// its own words, and an Account holding the rest of the foot (#493).
//
// The logo is never shrunk to fit: the phone's top bar is too short for it,
// so the bar names the section you're in and the logo heads the ☰ menu
// instead; the sidebar has room for it, and the rail has none (UX pass,
// #96)
export function AppLayout({
  area,
  nav,
  foot,
  menuBusy = false,
  loading = false,
  children,
}: AppLayoutProps) {
  const section = nav.find((item) => item.isCurrent)?.label ?? area;
  const tabs = nav.filter((item) => !item.inMenu);
  const words = useUiWords();
  const shown = useLoadingShown(loading);
  return (
    <div className="min-h-dvh md:flex">
      <LoadingBar shown={shown} />
      {/* said once as a load shows, and emptied, silently, as it ends */}
      <div role="status" className="sr-only">
        {shown ? words.loading : ""}
      </div>
      <a
        href="#main"
        className="sr-only z-50 rounded-md print:hidden bg-primary px-4 py-2 font-semibold text-primary-fg focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      <aside className="hidden w-side print:hidden shrink-0 flex-col items-center gap-4 overflow-y-auto border-r border-border bg-surface px-1 py-4 md:sticky md:top-0 md:flex md:h-dvh lg:hidden">
        <nav
          aria-label={area}
          className="flex w-full flex-col items-center gap-1"
        >
          <RailGroups items={nav} />
        </nav>
        <div className="mt-auto flex w-full flex-col items-center gap-1">
          <RailRule className="mb-2" />
          {foot({ close: () => {}, place: "rail" })}
          <RailAccount foot={foot} isBusy={menuBusy} />
        </div>
      </aside>

      <aside className="hidden w-side print:hidden shrink-0 flex-col gap-6 overflow-y-auto border-r border-border bg-surface p-4 lg:sticky lg:top-0 lg:flex lg:h-dvh">
        <Head area={area} className="pt-2" />
        <nav aria-label={area} className="flex flex-1 flex-col gap-4">
          <NavGroups items={nav} />
        </nav>
        <Foot>{foot({ close: () => {}, place: "list" })}</Foot>
      </aside>

      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2 md:hidden print:hidden">
        <div className="flex min-w-0 items-center gap-1">
          <DialogTrigger>
            <Button
              variant="quiet"
              size="icon"
              aria-label={words.menu}
              className="-ml-2 shrink-0"
            >
              <Menu aria-hidden size={22} />
            </Button>
            <Drawer aria-label={words.menu} isBusy={menuBusy}>
              {({ close }) => (
                <>
                  <Head area={area} className="pt-8" />
                  <nav aria-label={area} className="flex flex-col gap-4">
                    <NavGroups items={nav} onPress={close} />
                  </nav>
                  <Foot>{foot({ close, place: "list" })}</Foot>
                </>
              )}
            </Drawer>
          </DialogTrigger>
          <span className="truncate font-display text-xl font-bold tracking-wide uppercase">
            {section}
          </span>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="page-column min-w-0 flex-1 pt-4 pb-28 outline-none md:py-8 print:max-w-none print:p-0"
      >
        {/* the page on show, until the next one is ready; the navigation
            stays live, so another section can still be pressed. Out of
            reach at once, faded only after the hold */}
        <div aria-busy={shown} inert={loading} className={staleFade(shown)}>
          <InAppLayout value={{ sectionTabbed: tabs.some((t) => t.isCurrent) }}>
            {children}
          </InAppLayout>
        </div>
      </main>

      <nav
        aria-label={area}
        className="fixed inset-x-0 bottom-0 z-40 flex h-[calc(var(--spacing-tab-bar)+env(safe-area-inset-bottom))] border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      >
        {tabs.map((item) => (
          <TabLink key={item.label} item={item} />
        ))}
      </nav>
    </div>
  );
}

// the logo and the area, at the head of the sidebar or the ☰ menu
function Head({ area, className }: { area: string; className: string }) {
  return (
    <div className={`flex flex-col items-center gap-3 px-2 ${className}`}>
      <Logo className="w-44" />
      <span className="text-sm text-fg-muted">{area}</span>
    </div>
  );
}

// the account's parts and the theme, at the foot of the sidebar or the ☰
// menu, and in the rail's Account
function Foot({
  children,
  ruled = true,
}: {
  children: ReactNode;
  // under a rule at the foot of a list; the rail's Account holds nothing
  // else
  ruled?: boolean;
}) {
  return (
    <div
      className={`flex flex-col gap-3 ${ruled ? "mt-auto border-t border-border pt-4" : ""}`}
    >
      {children}
      <ThemeToggle />
    </div>
  );
}

// each run of items next to each other with the same group (NavItem.group),
// in order; items with none make a run with no name
const runs = (items: NavItem[]) => {
  const groups: { name?: string; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.name === item.group) last.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }
  return groups;
};

// the rail's links, a rule between runs of groups, each named run a group
// for a screen reader, as the sidebar's are
function RailGroups({ items }: { items: NavItem[] }) {
  return runs(items).map((group, i) => (
    <Fragment key={group.items[0]!.label}>
      {i > 0 && <RailRule />}
      <div
        role={group.name ? "group" : undefined}
        aria-label={group.name}
        className="flex w-full flex-col items-center gap-1"
      >
        {group.items.map((item) => (
          <RailLink key={item.label} item={item} />
        ))}
      </div>
    </Fragment>
  ));
}

// the rail's one rule: between its groups, and over its foot
function RailRule({ className = "" }: { className?: string }) {
  return <hr aria-hidden className={`w-8 border-border ${className}`} />;
}

// a section on the rail: its icon, its name small under it, always shown,
// as a touch tablet never hovers and an icon alone doesn't say what it is
// (#493)
function RailLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={item.isCurrent ? "page" : undefined}
      className={(renderProps) =>
        `${focusRing(renderProps)} ${railItem} rounded-md text-fg-muted no-underline hover:bg-surface-sunken hover:text-fg current:bg-success-subtle current:text-success-strong`
      }
    >
      <Icon aria-hidden size={20} />
      {item.label}
    </Link>
  );
}

// a rail item's shape, its name under its icon: a section's, and a
// RailButton's at the foot (the Account, the other language)
const railItem =
  "flex w-full min-h-touch flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-center text-xs leading-tight font-semibold";

// the account's parts the rail has no room for, behind one Account at its
// foot, as they're seldom used (signing out, tips, the theme): the person,
// then the sidebar's foot. No logo: the account isn't where the brand
// lives. It opens beside the rail, toward the page, and stays open while
// a switch of area is under way. The popover is the dialog itself, named
// by Account: a Dialog inside it leaves the popover named, outside every
// landmark (axe's region rule)
function RailAccount({
  foot,
  isBusy,
}: {
  foot: AppLayoutProps["foot"];
  isBusy: boolean;
}) {
  const words = useUiWords();
  return (
    <DialogTrigger>
      <RailButton icon={CircleUserRound}>{words.account}</RailButton>
      <Popover
        placement="end bottom"
        offset={8}
        isKeyboardDismissDisabled={isBusy}
        shouldCloseOnInteractOutside={() => !isBusy}
        className="w-72 max-w-[calc(100vw-6rem)] p-4"
      >
        <RailAccountParts foot={foot} />
      </Popover>
    </DialogTrigger>
  );
}

// a button on the rail, its name under its icon as a section's is: the
// Account, and the app's own (the other language)
export function RailButton({
  icon: Icon,
  children,
  ...props
}: Omit<ButtonProps, "variant" | "size" | "className" | "children"> & {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <Button variant="quiet" className={`${railItem} h-auto`} {...props}>
      {/* Button lays its children out in a row of its own */}
      <span className="flex flex-col items-center gap-0.5">
        <Icon aria-hidden size={20} />
        {children}
      </span>
    </Button>
  );
}

// the account's parts in the rail's Account, which closes it once one is
// done
function RailAccountParts({ foot }: { foot: AppLayoutProps["foot"] }) {
  const state = useContext(OverlayTriggerStateContext);
  return (
    <Foot ruled={false}>
      {foot({ close: () => state?.close(), place: "popover" })}
    </Foot>
  );
}

// the sidebar's or the menu's links, each run of items with the same group
// under its heading; items with none sit under the logo without one
function NavGroups({
  items,
  onPress,
}: {
  items: NavItem[];
  onPress?: () => void;
}) {
  return runs(items).map((group) => (
    <NavGroup key={group.items[0]!.label} name={group.name}>
      {group.items.map((item) => (
        <SidebarLink key={item.label} item={item} onPress={onPress} />
      ))}
    </NavGroup>
  ));
}

function NavGroup({ name, children }: { name?: string; children: ReactNode }) {
  const headingId = useId();
  if (!name) return <div className="flex flex-col gap-1">{children}</div>;
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="flex flex-col gap-1"
    >
      <span
        id={headingId}
        className="px-3 pt-1 text-xs font-semibold tracking-wide text-fg-muted uppercase"
      >
        {name}
      </span>
      {children}
    </div>
  );
}

function SidebarLink({
  item,
  onPress,
}: {
  item: NavItem;
  // e.g. closing the menu it sits in
  onPress?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={item.isCurrent ? "page" : undefined}
      onPress={onPress}
      className={(renderProps) =>
        `${focusRing(renderProps)} flex min-h-touch items-center gap-3 rounded-md px-3 font-semibold text-fg-muted no-underline hover:bg-surface-sunken hover:text-fg current:bg-success-subtle current:text-success-strong`
      }
    >
      <Icon aria-hidden size={20} />
      {item.label}
    </Link>
  );
}

function TabLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={item.isCurrent ? "page" : undefined}
      className={(renderProps) =>
        `${focusRing(renderProps)} flex flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-fg-muted no-underline -outline-offset-2 current:text-primary`
      }
    >
      <Icon aria-hidden size={22} />
      {item.label}
    </Link>
  );
}
