import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Breadcrumbs, useCrumbsOnAPhone, type Crumb } from "../Breadcrumbs.tsx";
import { Heading } from "../Heading.tsx";
import { useWide } from "../wide.ts";
import { FrameColumn } from "./PageFrame.tsx";
import {
  ActionButton,
  footAction,
  RareActions,
  SplitButton,
  type NextAction,
  type PageAction,
  type PageActions,
} from "./PageActions.tsx";

// The page header every screen type that has one shares (docs/ux.md,
// Screen types): the breadcrumbs from the area's nav section down to this
// page, every step read out, drawn down to the page above, as the title
// names this one (Breadcrumbs), or none on a nav section's own page (a
// List); the title and its status; a subtitle only when it says what
// nothing else on the page does, never the title or a crumb again; and the
// page's actions: its next step as a split button, the rest behind its
// arrow; with nothing next, the rest as RareActions; or a List's one
// primary (New …). The actions never take a row of their own: on a phone
// under crumbs they sit at the end of the crumbs' line, a phone's place for
// a page's menu, so the title has the whole width below; from md, or with
// no crumbs drawn (a phone may draw none: Breadcrumbs), at the end of the
// title's line, the title wrapping beside them.
// On a phone a layout that pins a page's action at the foot (`pinned`: a
// Record, a Home) has it there, read after the facts, whether it's a next
// step or the one action when nothing's next (PhoneFoot); the header holds
// a ⋯ alone.
// Short of room, the badge drops under the title first (#580's UX review
// U3). One control placed by the grid, so turning a tablet across md never
// draws it again (a dialog it opened stays). Beside the actions, a
// line read out as it changes (`note`: whether a Draft's saved). From md,
// once the window's top reaches the title row's actions, a slim header
// sticks at the top with the title, the badge, what the next step rests on
// (`summary`: a Draft's price), the note and the same actions (docs/ux.md,
// Page structure); on a phone the layout pins the next step at the foot
// (RecordPage, FormPage), so the header's is hidden there. Printed, it's
// the title alone. A layout places it, never a screen (ADR-0031)
export function PageHeader({
  trail,
  title,
  inBar = false,
  pinned = false,
  status,
  subtitle,
  actions = [],
  next,
  primary,
  summary,
  note,
}: {
  // from the area's nav section to this page, which is last; none on the
  // section's own page
  trail?: Crumb[];
  title: string;
  // a nav section's own page, which a phone's top bar already names: the
  // title hidden there (Heading's inBar)
  inBar?: boolean;
  // on a phone the layout pins the page's one action at the foot when
  // nothing's next, as it does a next step (RecordPage, HomePage): not
  // drawn here there
  pinned?: boolean;
  // its StatusBadge, or two
  status?: ReactNode;
  subtitle?: ReactNode;
  // what the next step rests on (a Draft's price), in the header that
  // sticks, beside its actions: a picture of what the page says, so it's
  // not read out again
  summary?: ReactNode;
  // a line beside the actions, read out as it changes (whether a Draft's
  // saved): with them at the header's end and in the one that sticks, so
  // one copy is there at a time
  note?: ReactNode;
} & (
  | {
      // what the page can do besides its next step
      actions?: PageActions;
      // the page's next step, its primary
      next?: NextAction;
      primary?: never;
    }
  | {
      actions?: never;
      next?: never;
      // a List's one primary, filled: making a new one
      primary?: PageAction;
    }
)) {
  const [row, scrolledAway] = useScrolledAway();
  // the header that sticks is a wider screen's: on a phone the header's
  // stays where it is, the next step at the foot
  const wide = useWide();
  const away = scrolledAway && wide;
  const more = actions.filter((a) => !!a);
  // the page's action control: its next step and the rest, or the rest
  // alone; drawn at the header's end, and in the one that sticks once the
  // window's top reaches that (a List's primary stays on its row)
  const control = next ? (
    <SplitButton next={next} more={more} opens="menu" />
  ) : !primary && more.length > 0 ? (
    <RareActions actions={more} />
  ) : null;
  // a phone's bar already says the title, and it's all there is: the header
  // is hidden there with it, so it takes no room of its own, not even the
  // gap its layout leaves between parts (the Schedule, Offers, Your details)
  const titleAlone =
    inBar &&
    !trail &&
    !status &&
    !subtitle &&
    !primary &&
    !next &&
    more.length === 0;
  // on a phone the foot holds it, not the header: a next step, or a
  // pinning layout's one action
  const footed = !primary && !!footAction(next, more, pinned);
  // where the crumbs are drawn: at every width; from md alone, where a
  // phone leaves out all but the page's own, read out still; or nowhere
  const crumbsOnAPhone = useCrumbsOnAPhone(trail) > 0;
  const crumbsFrom = !trail ? "none" : crumbsOnAPhone ? "all" : "md";
  // where the actions sit: under crumbs, the crumbs' line on a phone;
  // otherwise the title's. The title takes the row's width where they don't
  // sit beside it: on a phone under crumbs, and on a phone whose foot holds
  // them
  const actionsAt = {
    all: "col-start-2 row-start-1 self-center md:row-start-2 md:self-start",
    md: "col-start-2 row-start-1 md:row-start-2 md:self-start",
    none: "col-start-2 row-start-1",
  }[crumbsFrom];
  const titleAt = `${
    {
      all: "row-start-2",
      md: "row-start-1 md:row-start-2",
      none: "row-start-1",
    }[crumbsFrom]
  } ${
    !primary && !control
      ? "col-span-2"
      : crumbsFrom === "all" || footed
        ? "max-md:col-span-2"
        : ""
  }`;
  return (
    <header
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-4 ${titleAlone ? "max-md:sr-only" : ""}`}
    >
      {trail && (
        <div
          className={`col-start-1 row-start-1 self-center print:hidden ${crumbsFrom === "md" ? "max-md:sr-only" : ""}`}
        >
          <Breadcrumbs trail={trail} />
        </div>
      )}
      <div className={`col-start-1 flex flex-col gap-1 ${titleAt}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* the title's line as tall as a button, so one at its end (from
              md, or with no crumbs drawn) sits on it */}
          <Heading
            level={1}
            inBar={inBar}
            className="flex min-h-touch min-w-0 items-center"
          >
            {title}
          </Heading>
          {status}
        </div>
        {subtitle && <p className="text-lg text-fg-muted">{subtitle}</p>}
      </div>
      {primary && (
        <div className={`print:hidden ${actionsAt}`}>
          <ActionButton action={primary} variant="primary" />
        </div>
      )}
      {control && (
        // once the window's top reaches it, the header that sticks holds
        // it, and on a phone the layout's foot holds a next step: one
        // copy at a time is there to press, and of its note to read out
        <div
          ref={row}
          inert={away}
          aria-hidden={away}
          className={`flex items-center gap-4 print:hidden ${actionsAt} ${footed ? "max-md:hidden" : ""}`}
        >
          {note && <Note>{note}</Note>}
          {control}
        </div>
      )}
      {control && (
        <StickyHeader shown={away} title={title} status={status}>
          {(summary || note) && (
            <div className="flex flex-col items-end">
              {summary && <div aria-hidden>{summary}</div>}
              {note && <Note>{note}</Note>}
            </div>
          )}
          {control}
        </StickyHeader>
      )}
    </header>
  );
}

// a line read out as it changes, beside a page's actions: a save's longest
// state wraps to a few short lines there, rather than squeezing the title
function Note({ children }: { children: ReactNode }) {
  return (
    <span
      role="status"
      className="max-w-48 text-right text-sm text-balance text-fg-muted xl:max-w-72"
    >
      {children}
    </span>
  );
}

// From md, the slim header that slides in at the top once the window's top
// reaches the title row's actions, lined up with the page's column: the
// title, its badge, and at its end what's given (the same actions, and what
// they rest on).
// Out of sight it's out of reach too, so one copy of the button is there to
// press at a time; and its title and badge go once it has slid out, so the
// page says them once (its actions stay, as a dialog they opened is theirs)
function StickyHeader({
  shown,
  title,
  status,
  children,
}: {
  shown: boolean;
  title: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  const [leaving, setLeaving] = useState(false);
  const [wasShown, setWasShown] = useState(shown);
  if (wasShown !== shown) {
    setWasShown(shown);
    setLeaving(!shown);
  }
  // the page's frame's column, when it's narrower than the content's
  const column = useContext(FrameColumn);
  const named = shown || leaving;
  // its height (none below md, where it isn't drawn) is
  // `--sticky-header-height` on the page, for what sticks under it (a Form
  // page's aside), as ActionFooter's is for what floats above it
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const { style } = document.documentElement;
    const observer = new ResizeObserver(() =>
      style.setProperty("--sticky-header-height", `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      style.removeProperty("--sticky-header-height");
    };
  }, []);
  return (
    <div
      ref={bar}
      inert={!shown}
      aria-hidden={!shown}
      // its own slide, not a button's colour inside it
      onTransitionEnd={(event) =>
        event.target === event.currentTarget && setLeaving(false)
      }
      className={`pointer-events-none fixed inset-x-0 top-0 z-30 hidden transition-[translate,opacity,visibility] duration-200 left-side md:block print:hidden ${
        shown
          ? "translate-y-0 opacity-100"
          : "invisible -translate-y-full opacity-0"
      }`}
    >
      <div className="page-column">
        <div
          className={`pointer-events-auto flex items-center gap-3 rounded-b-lg border-x border-b border-border bg-surface px-4 py-2 shadow-raised ${column}`}
        >
          {named && (
            <>
              <p className="min-w-0 truncate font-display text-xl font-bold tracking-wide uppercase">
                {title}
              </p>
              {status}
            </>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-4">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

// whether the element has scrolled up past the window's top, even in part
// (so the reader never meets half a button), and not merely hidden, as a
// next step at the header's end is on a phone. Given by its ref, so it watches
// the element from whenever it's drawn
function useScrolledAway() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!element) return setAway(false);
    // a busy browser can hand over several reports at once, oldest first:
    // the newest is where the element is now (#539)
    const watch = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        setAway(
          !!entry &&
            entry.intersectionRatio < 1 &&
            entry.boundingClientRect.height > 0 &&
            entry.boundingClientRect.top < 0,
        );
      },
      { threshold: 1 },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, [element]);
  return [setElement, away] as const;
}
