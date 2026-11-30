import {
  Breadcrumb,
  Breadcrumbs as AriaBreadcrumbs,
  Link as AriaLink,
  type LinkProps,
} from "react-aria-components";
import { ChevronRight } from "lucide-react";
import { useContext } from "react";
import { InAppLayout } from "./layouts/AppLayout.tsx";
import { focusRing, tv } from "./utils.ts";

export type Crumb = {
  label: string;
  // where it goes (the app's router link type); the last crumb is the current
  // page, read out but not drawn, and needs none
  href?: LinkProps["href"];
};

const crumb = tv({
  extend: focusRing,
  base: "rounded-sm text-fg-muted underline-offset-2 hover:text-fg hover:underline current:font-semibold current:text-fg current:no-underline",
});

// whether a phone leaves out the trail's first crumb, its page's section:
// where the top bar names that section and its tab is on the tab bar too
// (the Client portal's, the Cleaner's), so the crumb would only repeat them,
// and the tab is the way back up (the user's ruling on #580's design review
// U3, 2026-11-30). The Office's sections wait in the ☰ menu, so its first
// crumb stays, the one tap back up; from md there's no tab bar
const useFirstOffAPhone = () => useContext(InAppLayout)?.sectionTabbed ?? false;

// how many of a trail's crumbs a phone draws, so the header places its
// actions on the crumbs' line only where there is one
export const useCrumbsOnAPhone = (trail: Crumb[] = []) =>
  Math.max(0, trail.length - 1 - (useFirstOffAPhone() ? 1 : 0));

// where you are in the app: the pages above this one, then this page. Put it
// above the title of any page more than one step from its area's navigation.
// This page's crumb is read out, marked current, but not drawn, nor the
// chevron leading to it: the title just below names the page, so it's seen
// once, and the crumbs on screen end at the way back up. On a phone the
// section's crumb goes the same way where the tab bar holds it
export function Breadcrumbs({ trail }: { trail: Crumb[] }) {
  const here = trail.length - 1;
  const firstOff = useFirstOffAPhone();
  return (
    <AriaBreadcrumbs className="flex flex-wrap items-center gap-1 text-sm">
      {trail.map(({ label, href }, i) => (
        <Breadcrumb
          key={label}
          className={
            i === here
              ? "sr-only"
              : `flex items-center gap-1 ${i === 0 && firstOff ? "max-md:sr-only" : ""}`
          }
        >
          <AriaLink href={href} className={(renderProps) => crumb(renderProps)}>
            {label}
          </AriaLink>
          {i < here - 1 && (
            <ChevronRight aria-hidden size={14} className="text-fg-muted" />
          )}
        </Breadcrumb>
      ))}
    </AriaBreadcrumbs>
  );
}
