// Shared domain types live here; see GLOSSARY.md for the vocabulary.

import { clockTime } from "./days.ts";
import { catalog, type Language } from "./language.ts";

// the roles a Staff member can hold; one person may hold both
export type StaffRole = "cleaner" | "office_staff";

// what a signed-in Account may do, from what it's connected to (ADR-0006):
// "client" when connected to a Client, plus the roles of an active Staff
// member. An Account connected to nothing has none.
export type AccountRole = "client" | StaffRole;

// the signed-in caller: who they are, and what their connections let them do
export type SignedInAccount = {
  id: string;
  email: string;
  name: string;
  roles: AccountRole[];
};

// the signed-in caller as GET /api/me returns it, with the first-time help
// tours they've seen (by the web app's name for each), which don't show again,
// and their Preferred Language: their Client's, null while their Account is
// connected to no Client (ADR-0025)
export type Me = SignedInAccount & {
  seenTours: string[];
  // each area's language that follows the person (ADR-0025): the portal
  // their Client's Preferred Language, the Cleaner area their Staff
  // member's; null while the Account is connected to none
  languages: { portal: Language | null; cleaner: Language | null };
};

// which site the API is, as GET /api/site returns it: "test" is the test
// site (ADR-0020)
export type Site = { mode: "dev" | "test" | "prod" };

// someone from the demo the test site is seeded with, to sign in as, as GET
// /api/demo-people returns them: the email their sign-in link goes to, the
// role they sign in with, and what being them shows
export type DemoPerson = {
  name: string;
  email: string;
  role: AccountRole;
  shows: string;
};

// ---- Asking for a Quote (#3) ----

export type PropertyType = "house" | "apartment" | "townhouse";

// a home's rooms, which price the Services priced from them. Known all
// together or not at all: a home asked about only for a Service priced
// otherwise (Painting) needn't give them.
export type HomeRooms = {
  bedrooms: number;
  // half-baths allowed, e.g. 1.5
  bathrooms: number;
  storeys: number;
  pets: boolean;
};

// a Property is a home, described by its rooms, or business premises,
// described by their Premises Type and floor area (#72)
export type PropertyKind = "residential" | "commercial";

// how dirty a Property is: stated by the Client, correctable by Staff
export type Condition = "light" | "moderate" | "heavy";

// the days of the week, Monday first: 0 is Monday, 6 is Sunday
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

type NewAddress = {
  street: string;
  unit?: string | null;
  city: string;
  postcode: string;
  accessInstructions?: string | null;
};

// a home, as the "Request a Quote" form describes it: its rooms where the
// Service asked for is priced from them, and otherwise if the Client likes
// (all four rooms, or none)
export type NewHome = NewAddress &
  Partial<HomeRooms> & {
    kind: "residential";
    type: PropertyType;
    floorArea?: number | null;
  };

// business premises, as the "Request a Quote" form describes them; the floor
// area is optional, as the Client may not know it (a Site Visit finds it)
export type NewPremises = NewAddress & {
  kind: "commercial";
  // a Premises Type on the Price List, by key
  premisesType: string;
  floorArea?: number | null;
};

export type NewProperty = NewHome | NewPremises;

export type ContactDetails = { name: string; email: string; phone: string };

// a Client's contact details as the Office sees them: the Office may enter a
// caller without an email, who can't sign in or be sent a Quote until one is
// added (#34). A business's are those of the person dealt with there; its
// own name is `businessName` (#72).
export type OfficeContactDetails = Omit<ContactDetails, "email"> & {
  email: string | null;
  businessName: string | null;
};

// what the "Request a Quote" form sends to POST /api/quotes/ask. Guests send
// their contact details; a signed-in Account not yet connected to a Client
// sends its name and phone (its proven email is used); a Client sends neither.
//
// A home's ask states its Condition and may choose Add-ons. A business's
// gives its business name instead, and which weekdays it wants cleaned and
// when, or none for a one-off; a Site Visit finds its Condition (#72).
export type QuoteAsk = {
  contact?: ContactDetails | Omit<ContactDetails, "email">;
  businessName?: string | null;
  // an existing home without its rooms gives them when the Service asked for
  // is priced from them
  property: { new: NewProperty } | { existing: string; rooms?: HomeRooms };
  // the Service asked for, by key (see ServiceOffer)
  serviceKey: string;
  // a home's, where the Service says Condition applies
  condition?: Condition;
  wantsRegularService: boolean;
  // the Add-ons chosen, by their key (see AddOnChoice)
  addOns?: string[];
  // business premises wanting regular cleaning: the weekdays, and a
  // preferred start time ("08:00")
  weekdays?: Weekday[];
  preferredTime?: string | null;
  // for a Service priced by area, a rough area in sq ft
  area?: number | null;
  notes?: string | null;
  // a Guest's from the landing site: where they asked from (#185)
  source?: QuoteSource;
  // a Guest's: the field people never see. Filled, a bot filled it (#32)
  website?: string;
};

// Where a Guest asked from on the landing site (#185): the page's path
// ("/queens/"), and the campaign tags of the link they arrived by, if any
// (utm_source and so on). For the Office, to see which pages and links bring
// Quote Requests.
export type QuoteSource = {
  page: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
};

// a Quote open at a Property, as the "Request a Quote" form needs it to tell
// whether that Property can be asked about for a Service (ADR-0018): its
// Service, and whether it's one-off or for a Service Plan, or null while
// Requested
export type OpenQuote = {
  propertyId: string;
  serviceKey: string;
  kind: QuoteKind | null;
};

// the reply: the Requested Quote, and where it will be emailed
export type QuoteAskReceipt = { id: string; emailedTo: string };

// what POST /api/quotes/caller returns: the one-off Quote Office Staff
// started for a caller, a Draft holding what they asked (#34, ADR-0017)
export type CallerQuoteEntry = { quoteId: string };

// What a Quote was asked for, never changed (ADR-0017): as the Client stated
// it, or as Office Staff recorded a caller's ask
export type QuoteAsked = {
  // the Service asked for, by its name then
  service: ServiceChoice;
  // a home's Condition; none on a business's
  condition: Condition | null;
  // a home's rooms, where the ask gave them; a Guest's never change a
  // Property, so the Office sees them here (#243)
  rooms: HomeRooms | null;
  wantsRegularService: boolean;
  // business premises asking for regular cleaning: the weekdays and
  // preferred start time; empty and null otherwise
  weekdays: Weekday[];
  preferredTime: string | null;
  // for a Service priced by area, a rough area in sq ft, if one was given
  area: number | null;
  notes: string | null;
  addOns: AddOnChoice[];
};

type PropertyBase = {
  id: string;
  street: string;
  unit: string | null;
  // none on a place saved before cities were asked, until the Office adds one
  city: string | null;
  postcode: string;
  floorArea: number | null;
  // the latest known; none for business premises until a Site Visit (or
  // Office Staff) records it, and priced as moderate until then
  condition: Condition | null;
  accessInstructions: string | null;
};

// its rooms are all null while they aren't known
export type HomeView = PropertyBase & {
  [K in keyof HomeRooms]: HomeRooms[K] | null;
} & {
  kind: "residential";
  type: PropertyType;
};

export type PremisesView = PropertyBase & {
  kind: "commercial";
  // retired Premises Types keep their names
  premisesType: PremisesTypeChoice;
};

export type PropertyView = HomeView | PremisesView;

// the parts of a Property's address, as each view that shows it carries them
// (written out whole by addressOf)
export type AddressParts = "street" | "unit" | "city" | "postcode";
export type Address = Pick<PropertyView, AddressParts>;

// Where a Quote stands for a Site Visit while no Revision of it has been
// Sent and its Property has no findings: business premises need one before
// they're quoted (ADR-0014), and a home may have one booked. Null otherwise.
export type SiteVisitStage = "needed" | "booked" | null;

// a Client as the Office names them: a business by its business name, with
// the person dealt with there (#72)
export type ClientName = {
  id: string;
  name: string;
  businessName: string | null;
};

export type ClientView = ContactDetails & {
  id: string;
  businessName: string | null;
  // a new email they gave, theirs once they open the link sent to it (#243)
  pendingEmail: string | null;
  // the language their screens and messages are in (ADR-0025)
  preferredLanguage: Language;
  properties: PropertyView[];
  // their Quotes as they see them, newest first (see GET /api/quotes/mine)
  quotes: QuoteSummary[];
};

// where a home stands, as one line on its Client's screen: the most pressing
// of a Quote waiting on the Office (asked for, no Revision Sent yet), a Sent
// Quote open (a plan's first), the next booked Job, a Completed First Clean,
// or none of these
export type PropertyStatus =
  | { kind: "quote_requested" }
  | { kind: "quote_sent"; quoteKind: QuoteKind }
  | { kind: "job_booked"; startsAt: string }
  | { kind: "first_clean_done" }
  | { kind: "nothing_booked" };

// where a Client stands with Empire Cleaning now, for the Office's list:
// Active with a Service Plan (active or On Hold) or a Job coming up or in the
// last 90 days; otherwise Quoting while a Quote is open; otherwise Past
export type ClientStanding = "active" | "quoting" | "past";

// a Client in the Office's list of Clients
export type ClientListItem = OfficeContactDetails & {
  id: string;
  // their Google profile picture, once they've signed up and signed in
  // with Google
  imageUrl: string | null;
  standing: ClientStanding;
};

// a page of the Office's list of Clients, and how many match the search
// in each standing, for the list's Tabs
export type ClientList = {
  clients: ClientListItem[];
  counts: Record<ClientStanding | "all", number>;
};

// a Client for the Office: their contact details and their homes, each with
// where it stands. A home's history is on its own page (ADR-0011).
export type OfficeClientView = OfficeContactDetails & {
  id: string;
  // the language of their screens and messages, which the Office sets and
  // phones them in (ADR-0025)
  preferredLanguage: Language;
  // each with its open Quotes, so a caller's ask can tell which Services
  // it can be asked about for
  properties: (PropertyView & {
    status: PropertyStatus;
    openQuotes: OpenQuote[];
  })[];
  // how they're billed (ADR-0016)
  billing: ClientBilling;
  // when they were asked for a Google review, the day after their first
  // Completed Job (#175); null until then
  reviewRequestedAt: string | null;
};

// a Property for the Office, with its whole history: every Quote and every
// Job, newest first
export type OfficePropertyView = PropertyView & {
  client: ClientName;
  // whether its First Clean is Completed, so it can be offered a Service Plan
  firstCleanCompleted: boolean;
  // its Service Plan, unless it has none or it has Ended
  servicePlan: ServicePlanSummary | null;
  quotes: QuoteSummary[];
  jobs: ScheduledJob[];
  // its Site Visits, newest first, and whether any has recorded findings,
  // which business premises need before a Quote is Sent (ADR-0014)
  siteVisits: SiteVisitView[];
  findingsRecorded: boolean;
  // the Office's own notes on it, never shown to the Client
  officeNotes: string | null;
};

// ---- Price List and Suggested Price (#4) ----

// an Add-on as a Client picks it: a name only, never a price (prices appear
// on the Quote). The key stays the same across Price List versions.
export type AddOnChoice = { key: string; name: string };

// which kind of Property a Service is offered for (#72)
export type OfferedFor = "homes" | "businesses" | "both";

export type PriceListAddOn = {
  // absent on a new Add-on; the server gives it one
  key?: string;
  name: string;
  // its name in Spanish, which Spanish readers see when it's set (ADR-0025);
  // absent or null: none
  nameEs?: string | null;
  // price-relevant hours, not multiplied by Condition or the Service
  hours: number;
  taxExempt: boolean;
  // the Services it goes with, by key (ADR-0018)
  serviceKeys: string[];
  // a retired Add-on is hidden from the form but still priced for requests
  // that already chose it
  active: boolean;
};

// a Premises Type as the "Request a Quote" form offers it: its name. The key
// stays the same across Price List versions.
export type PremisesTypeChoice = { key: string; name: string };

// a kind of business premises, which makes cleaning its floor area take
// longer or shorter: a multiplier on the hours of a Service priced by area
// that Condition affects (ADR-0018). Retired rather than deleted, so
// Properties of that type still price
export type PriceListPremisesType = {
  // absent on a new Premises Type; the server gives it one
  key?: string;
  name: string;
  // its name in Spanish, which Spanish readers see when it's set (ADR-0025);
  // absent or null: none
  nameEs?: string | null;
  multiplier: number;
  active: boolean;
};

// what Office Staff edit. Money is in cents, before tax; percentages are
// whole numbers except tax rates, which may have decimals (8.875).
// Each Service's own hours, rate, Minimum Charge and tax are on the
// Service.
export type PriceListInput = {
  conditionLight: number;
  conditionModerate: number;
  conditionHeavy: number;
  depositPercent: number;
  planDiscountPercent: number;
  quoteValidityDays: number;
  defaultCrewSize: number;
  // Late Cancellation and No Access fees
  taxFeePercent: number;
  addOns: PriceListAddOn[];
  premisesTypes: PriceListPremisesType[];
};

// a save of something kept in versions (the Price List, a Service): what's
// saved, and the version it was made from, which the server refuses once
// someone has saved a newer one (#447)
export type SavedFrom<T> = T & { version: number };

// a saved version of the Price List; every save is a new version
export type PriceList = Omit<PriceListInput, "addOns" | "premisesTypes"> & {
  id: string;
  version: number;
  // the starting figures, until Office Staff save their own
  placeholder: boolean;
  // when this version was saved, on the server's Clock
  createdAt: string;
  createdByName: string | null;
  addOns: (PriceListAddOn & { key: string })[];
  premisesTypes: (PriceListPremisesType & { key: string })[];
};

export type PriceBreakdown = {
  // the Service priced (ADR-0018), by its name then
  serviceName: string;
  // what was priced: a home by its rooms, or business premises by floor
  // area. Absent on breakdowns saved before #72, which are all homes.
  propertyKind?: PropertyKind;
  // for a Service priced by area, the area priced on in sq ft; null when
  // none was known, or the Service is priced from a home's rooms. Absent on
  // breakdowns saved before the area was on the Revision.
  area?: number | null;
  // the Property's hours before Condition, by part
  homeHours: { label: string; hours: number }[];
  conditionMultiplier: number;
  // a Deep Clean's multiplier on a home's hours, on breakdowns saved before
  // each Service had its own hours (ADR-0018)
  cleanTypeMultiplier?: number;
  addOns: { key: string; name: string; hours: number; taxExempt: boolean }[];
  labourHours: number;
  hourlyRateCents: number;
  // Labour Hours x rate, to the whole dollar, before the Minimum Charge
  workedOutCents: number;
  minimumChargeCents: number;
  minimumApplied: boolean;
  // the Suggested Price, before tax
  priceCents: number;
  taxPercent: number;
  taxCents: number;
  // what the Client sees: tax included
  totalCents: number;
};

export type SuggestedPrices = {
  priceListVersion: number;
  // the Quote's Service, after the Service recommended in its place for a
  // first visit where that's offered too
  prices: (PriceBreakdown & { serviceKey: string; recommended: boolean })[];
};

// ---- Services (ADR-0018) ----

// how a Service is priced: from a home's rooms, at so many hours each, or by
// area, at so many hours per 1,000 sq ft
export type PricingMethod = "rooms" | "area";

// how long a Service takes in a home, part by part
export type RoomHours = {
  // kitchen, living areas and entry, for every home
  baseHours: number;
  bedroomHours: number;
  bathroomHours: number;
  // each floor above the first
  extraStoreyHours: number;
  // once, if there are pets
  petHours: number;
};

// what Office Staff edit on a Service. Money is in cents, before tax.
export type ServiceInput = {
  // the name and description Clients see, and in Spanish, which Spanish
  // readers see when it's set (ADR-0025); absent or null: none
  name: string;
  description: string;
  nameEs?: string | null;
  descriptionEs?: string | null;
  offeredFor: OfferedFor;
  method: PricingMethod;
  // only for "rooms"
  roomHours: RoomHours | null;
  // only for "area"
  hoursPerThousandSqFt: number | null;
  hourlyRateCents: number;
  minimumChargeCents: number;
  taxOneOffPercent: number;
  // only for a Service that can be on a Service Plan
  taxPlanPercent: number | null;
  // whether Condition (and, for business premises, the Premises Type)
  // changes its hours
  conditionApplies: boolean;
  canRecur: boolean;
  needsSiteVisit: boolean;
  // the Service to recommend in its place at a Property with no Completed
  // Job, by key
  firstVisitServiceKey: string | null;
  // a retired Service is offered for nothing new, but whatever used it
  // still prices
  active: boolean;
};

// the picture a Service is shown with on the "Request a Quote" form, as the
// landing page's "What we clean" shows the same kind of work; "custom" for
// one the Office added
export type ServiceIcon =
  "sparkles" | "house" | "truck" | "building" | "paint-roller" | "custom";

// a Service as the "Request a Quote" form offers it: what the Client sees,
// and what decides the questions asked about it. Open to Guests.
export type ServiceOffer = Pick<
  ServiceInput,
  | "name"
  | "description"
  | "offeredFor"
  | "method"
  | "conditionApplies"
  | "canRecur"
> & { key: string; icon: ServiceIcon };

// a Service as a Quote names it, by key, with how it's priced
export type ServiceChoice = {
  key: string;
  name: string;
  method: PricingMethod;
};

// the current version of a Service; every save is a new version with the
// same key
export type Service = ServiceInput & {
  key: string;
  // this version's id, which a Revision records
  id: string;
  version: number;
  // when this version was saved, on the server's Clock
  createdAt: string;
  createdByName: string | null;
};

// ---- Staff, availability and the Schedule (#7) ----

// Days are Empire Cleaning's own days, in New York: "2026-11-03"
export type IsoDate = string;

// what Office Staff send to invite someone (POST /api/staff)
export type StaffInvitation = {
  name: string;
  email: string;
  roles: StaffRole[];
  // English when not given (ADR-0025)
  preferredLanguage?: Language;
};

export type StaffMember = {
  id: string;
  name: string;
  email: string;
  roles: StaffRole[];
  // a deactivated Staff member has no Staff access; their Account is untouched
  active: boolean;
  // whether someone has signed up with this email yet (ADR-0006)
  signedUp: boolean;
  // their Google profile picture, once they've signed in with Google
  imageUrl: string | null;
  // the language of the Cleaner area and their emails (ADR-0025)
  preferredLanguage: Language;
};

// a day that differs from a Staff member's usual week, e.g. a holiday (0 h)
export type AvailabilityException = {
  date: IsoDate;
  hours: number;
  note: string | null;
};

export type StaffAvailability = {
  // the hours usually available each weekday, Monday first (7 numbers)
  usualWeek: number[];
  // from today on, soonest first
  exceptions: AvailabilityException[];
};

// Something a Staff member holds from now on: an Assignment to a booked Job
// to come, Offered or Confirmed, or a booked Site Visit they're making.
// Deactivating them, or a day of theirs going to 0 hours, frees their
// Assignments there; a Site Visit has to go to someone else first (#242).
export type StaffHolding = {
  kind: "job" | "site_visit";
  // the Job's, or the Site Visit's
  id: string;
  startsAt: string;
  // the Job's Service, or "Site Visit"
  what: string;
  // the Property's street address
  where: string;
};

export type StaffDetail = StaffMember & {
  availability: StaffAvailability;
  // soonest first
  holding: StaffHolding[];
};

// booked, then Completed by its assigned Staff (#10), Cancelled, or No
// Access when they couldn't get in (#11)
export type JobStatus = "booked" | "completed" | "cancelled" | "no_access";

// a Job as the Schedule shows it to Office Staff
export type ScheduledJob = {
  id: string;
  startsAt: string;
  // the Service it's of, by the name it was booked with
  serviceName: string;
  status: JobStatus;
  labourHours: number;
  crewSize: number;
  // Labour Hours divided by Crew Size
  hoursOnSite: number;
  client: ClientName;
  property: Pick<PropertyView, "id" | AddressParts>;
  // whether its whole crew is Confirmed (#9)
  assignment: AssignmentStatus;
  // who is on its crew, Offered or Confirmed, by name
  crew: { id: string; name: string }[];
  // whether Office Staff can move it: booked and not yet started (#52)
  movable: boolean;
};

// some start times on a day, "09:30", New York time
export type DayTimes = { date: IsoDate; times: string[] };

// A day of a Draft quote's picker: its open starts, and when it has none,
// why: it's gone, it's all too soon to send (Late Cancellation's 24 hours),
// no Cleaner works it, or no start in the window has room for the clean.
// `everyOption`: those of its starts every option offered has room at, a
// one-off's Service recommended for a first visit with its own (a plan
// weekday's, all of them)
export type OpenDay = DayTimes & {
  everyOption: string[];
  closed: "past" | "soon" | "off" | "full" | null;
};

// a start is picked from the Schedule to the half hour, then fine-tuned in
// the time field
export const PICK_MINUTES = 30;

// every start a picker offers on a day, from midnight: "00:00", "00:30", …
export const PICK_TIMES = Array.from(
  { length: (24 * 60) / PICK_MINUTES },
  (_, i) => clockTime(i * PICK_MINUTES),
);

// one day of the Schedule. Only Cleaners' hours count towards it.
export type ScheduleDay = {
  date: IsoDate;
  staffHours: number;
  bookedHours: number;
  // held for pending Reschedule Requests moving Jobs onto this day (#20)
  heldHours: number;
  // staffHours less bookedHours and heldHours; negative when the day is
  // overbooked
  freeHours: number;
  available: { id: string; name: string; hours: number }[];
  jobs: ScheduledJob[];
  // the new times pending Reschedule Requests hold on this day, a move
  // within the day included: each holds a crew there until it's answered
  held: HeldTime[];
  // its booked and Done Site Visits, earliest first (#73); bookedHours
  // counts those that take room
  siteVisits: ScheduledSiteVisit[];
};

// ---- Site Visits (#73) ----

// booked, then Done once its findings are recorded, or Cancelled
export type SiteVisitStatus = "booked" | "done" | "cancelled";

// A Site Visit as the Office sees it (ADR-0015): a free visit by one Staff
// member to see a Property for a Quote, before it's quoted. Findings
// recorded without a visit, for premises the Office knew, are a Done one
// with no time, visitor or Quote.
export type SiteVisitView = {
  id: string;
  quoteId: string | null;
  status: SiteVisitStatus;
  startsAt: string | null;
  // how long it's booked for: 30 minutes unless set otherwise
  minutes: number;
  // who makes it, and their roles, as the Schedule's rule for it asks
  // (whyVisitCantGo)
  visitor: { id: string; name: string; roles: StaffRole[] } | null;
  client: ClientName;
  property: Pick<PropertyView, "id" | AddressParts | "kind">;
  bookedAt: string;
  doneAt: string | null;
  cancelledAt: string | null;
};

// a Site Visit on a day of the Schedule. One by a Cleaner with Available
// Hours that day takes room like a Job with a Crew Size of one, its length
// as its Labour Hours; one by Office Staff alone takes none. One booked can
// be moved (movable), even once its time has passed, unlike a Job: the
// Office moves a missed one to a time to come.
export type ScheduledSiteVisit = SiteVisitView & {
  startsAt: string;
  takesRoom: boolean;
  movable: boolean;
};

// a Site Visit in full, for the Office: the Property's details, which its
// findings update, and the Office's own notes on it
export type OfficeSiteVisit = Omit<SiteVisitView, "property"> & {
  property: PropertyView;
  officeNotes: string | null;
};

// what Office Staff send to book a Site Visit for a Quote, or to move one
// (no quoteId): when, who visits, and for how long
export type SiteVisitBooking = LocalDateTime & {
  staffId: string;
  minutes: number;
};

export type BookSiteVisitInput = SiteVisitBooking & { quoteId: string };

// What a Site Visit found, recorded on the Property: its price-affecting
// details and Condition, and the Office's notes. For business premises, the
// Premises Type and floor area; for a home, its rooms.
export type PremisesFindings = {
  premisesType: string;
  floorArea: number;
  condition: Condition;
  officeNotes?: string | null;
};

export type HomeFindings = HomeRooms & {
  type: PropertyType;
  floorArea?: number | null;
  condition: Condition;
  officeNotes?: string | null;
};

export type SiteVisitFindings = PremisesFindings | HomeFindings;

// a booked Site Visit as its Client sees it in the portal
export type ClientSiteVisit = {
  id: string;
  startsAt: string;
  minutes: number;
  property: Pick<PropertyView, "id" | AddressParts>;
  // who's coming, by first name
  visitorName: string;
};

// a booked Site Visit as the Cleaner making it sees it
export type CleanerSiteVisit = {
  id: string;
  startsAt: string;
  minutes: number;
  client: ClientName & { phone: string };
  property: Pick<PropertyView, "id" | AddressParts | "accessInstructions">;
};

export type CleanerSiteVisits = {
  today: CleanerSiteVisit[];
  upcoming: CleanerSiteVisit[];
};

// a new time held for a pending Reschedule Request, with its Job's crew
export type HeldTime = {
  jobId: string;
  startsAt: string;
  labourHours: number;
  crewSize: number;
};

// whether a clean has room at a time: its day has the Labour Hours free, and
// enough Cleaners for its crew alongside the crews at work then (#62)
export type DayCapacity = {
  date: IsoDate;
  startsAt: string;
  labourHours: number;
  crewSize: number;
  staffHours: number;
  bookedHours: number;
  heldHours: number;
  freeHours: number;
  hasHours: boolean;
  // the Cleaners with Available Hours that day
  cleaners: number;
  // the most crews at work at once during the clean's time on site
  crewsBusy: number;
  hasCrew: boolean;
  // cleans end by midnight, so each is on one day (#242)
  endsByMidnight: boolean;
  // all three: in time, the hours and a crew
  hasRoom: boolean;
};

// ---- Office dashboard (#18) ----

// One thing waiting on the Office, of a kind told by `kind`. Later tickets add
// their kinds to this union.
export type NeedsAttentionItem =
  | {
      // a Quote someone asked for with no Revision Sent yet: Requested, or
      // a Draft still being written
      kind: "quote_requested";
      // when it started needing attention: when it was asked for
      since: string;
      quote: QuoteSummary;
    }
  | {
      // a Sent Quote within 48 hours of Expiring
      kind: "quote_expiring";
      since: string;
      quote: OfferedQuoteSummary;
    }
  | {
      // a Sent Quote whose proposed day no longer has room for either Clean
      // Type, so its Client can't accept it: it needs another time
      kind: "quote_no_room";
      since: string;
      quote: OfferedQuoteSummary;
    }
  | {
      // a booked Job starting within 48 hours whose crew isn't all
      // Confirmed
      kind: "job_unassigned";
      since: string;
      job: ScheduledJob;
    }
  | {
      // a Completed Job whose Balance, or part of it, couldn't be charged;
      // `unpaid` why, as the row says (one the Client's bank wants them to
      // approve is theirs to do, #534 Q7)
      kind: "job_unpaid";
      since: string;
      job: ScheduledJob;
      unpaid: UnpaidKind;
      owedCents: number;
    }
  | {
      // increases Staff reported at completion, waiting on the Office to
      // propose them to the Client or dismiss them
      kind: "adjustments_reported";
      since: string;
      job: ScheduledJob;
      count: number;
    }
  | {
      // a pending Reschedule Request, waiting on the Office to confirm or
      // turn it down
      kind: "reschedule_requested";
      since: string;
      job: ScheduledJob;
      request: RescheduleRequestView;
    }
  | {
      // a Property whose First Clean is Completed, on a request that wanted
      // regular visits, with no Service Plan Quote open, Accepted or
      // Declined: the Office should offer one. `job` is the First Clean.
      kind: "service_plan_due";
      since: string;
      job: ScheduledJob;
    }
  | {
      // a date a Service Plan came round with no room on the Schedule, so
      // nothing was booked: the Office books it at another time or skips it
      kind: "plan_visit_unplaced";
      since: string;
      plan: ServicePlanSummary & { client: ClientName };
      visit: UnplacedVisit;
    }
  | {
      // a Service Plan On Hold, booking no new Jobs, while its Unpaid Jobs
      // owe `owedCents` between them, or Unpaid Bills (`bills`, by number)
      // have its Jobs on them; `since` the first became Unpaid
      kind: "plan_on_hold";
      since: string;
      plan: ServicePlanSummary & { client: ClientName };
      owedCents: number;
      bills: string[];
    }
  | {
      // a weekly Bill whose automatic Charge failed, or not paid on its page
      // by its due date (ADR-0016)
      kind: "bill_unpaid";
      since: string;
      bill: BillSummary;
    };

export type NeedsAttentionKind = NeedsAttentionItem["kind"];

// what's owed on the items needing attention, for the Dashboard's money
// tile: each unpaid Job's Balance still owed, and each unpaid Bill's total
export const owedOf = (items: NeedsAttentionItem[]) =>
  items.reduce(
    (sum, item) =>
      sum +
      (item.kind === "job_unpaid"
        ? item.owedCents
        : item.kind === "bill_unpaid"
          ? item.bill.totalCents
          : 0),
    0,
  );

// A Job is Unassigned until its whole crew is Confirmed
export type AssignmentStatus = "unassigned" | "assigned";

// how a Job turned out on the day
export type JobOutcome = "completed" | "no_access";

// ---- First Clean Quotes (#5) ----

// Where a Quote stands (ADR-0017). Requested: asked for by a Client, no
// Revision yet. Draft: its first Revision being written by Staff, never
// shown to the Client. Sent: its latest Sent Revision is the offer, while a
// newer Revision may be being drafted. Expired is worked out from the Clock
// (the offer's validity end or proposed time, whichever is first); Office
// Staff may revive it by sending a new Revision. Accepted means the Deposit
// was taken and the Job booked. Accepted, Declined and Turned Down are
// final.
export type QuoteStatus =
  | "requested"
  | "draft"
  | "sent"
  | "accepted"
  | "declined"
  | "expired"
  | "turned_down";

// how a Quote started: a Client's (or Guest's) own ask; Office Staff
// entering a caller's; or Office Staff offering a Service Plan unprompted
export type QuoteOrigin = "client" | "caller" | "office";

// why Office Staff Turned Down a Quote
export type TurnDownReason = "out_of_area" | "out_of_scope" | "no_capacity";

// POST /api/quotes/:id/turn-down: only before any Revision is Sent
export type TurnDownQuoteInput = { reason: TurnDownReason };

// a day and a wall-clock time in New York: { date: "2026-11-03", time: "09:00" }
export type LocalDateTime = { date: IsoDate; time: string };

// ---- Service Plan Quotes (#13) ----

// what a Quote offers (ADR-0011), set by its first Revision: one Job; or a
// Service Plan, which a home can only be offered once its First Clean is
// Completed, asked for or offered unprompted
export type QuoteKind = "one_off" | "service_plan";

// how often a Service Plan's Job comes round, always on the same weekday:
// every week, every 2 weeks or every 4 weeks
export type Recurrence = "weekly" | "fortnightly" | "four_weekly";

// how many days apart a Service Plan's cleans are
export const recurrenceDays: Record<Recurrence, number> = {
  weekly: 7,
  fortnightly: 14,
  four_weekly: 28,
};

// One weekday of a Service Plan Quote (ADR-0013), with its own visit: its
// Service priced as a one-off Job (its Suggested Price or the override),
// with one-off tax, against the plan clean's price, which is that less the
// Plan Discount, with Service Plan tax. The Quote's option at the same place
// in its list holds that price.
export type PlanDayTerms = {
  // its first clean, which every later one on this weekday repeats; null on
  // a Draft until it's chosen
  startsAt: string | null;
  // the plan's Service, the same on every day
  serviceKey: string;
  serviceName: string;
  crewSize: number;
  // before tax
  oneOffPriceCents: number;
  oneOffTaxCents: number;
  oneOffTotalCents: number;
  // the Plan Discount off the one-off price, before tax
  discountCents: number;
  // what each clean saves, tax included: the one-off total less the plan
  // clean's total
  savingCents: number;
};

// A Service Plan Quote's terms: how often, the Plan Discount, and its
// weekdays, earliest first (as entered, on a Draft not yet timed). A plan on
// one weekday repeats every 1, 2 or 4 weeks; one on several, every week. The
// Client accepts them whole.
export type ServicePlanTerms = {
  recurrence: Recurrence;
  discountPercent: number;
  days: PlanDayTerms[];
  // one round: a clean on each of its weekdays, tax included
  roundTotalCents: number;
  // the Deposit percentage of one clean on each of its weekdays, held for
  // the plan's life
  depositCents: number;
};

// one weekday Office Staff set on a Service Plan Quote, with its own visit
export type PlanDayInput = {
  // its first clean, New York; the weekday is that day's
  start: LocalDateTime | null;
  crewSize: number;
  // its one-off price before tax replacing the Suggested Price, with a
  // reason; null keeps the Suggested Price. The Plan Discount comes off it.
  override: { priceCents: number; reason: string } | null;
};

// what Office Staff set on a Service Plan Quote, beyond what every Quote has
export type ServicePlanInput = {
  // the one Service every day is of: one that can recur, by key (ADR-0018)
  serviceKey: string;
  // every week when it has several weekdays
  recurrence: Recurrence;
  discountPercent: number;
  // the Condition it's priced for: moderate unless they say otherwise
  condition: Condition;
  // at least one, each on a different weekday, all within one week
  days: PlanDayInput[];
};

// one Service's offer on a Quote, as the Client sees it: tax included
export type QuoteOption = {
  serviceKey: string;
  // by its name when it was priced
  serviceName: string;
  // the Service recommended for a first visit in place of the one asked for
  recommended: boolean;
  labourHours: number;
  // Labour Hours divided by Crew Size
  hoursOnSite: number;
  // before tax
  priceCents: number;
  taxCents: number;
  totalCents: number;
  // the Deposit percentage of the total
  depositCents: number;
  // the Add-ons priced into it: those its Service goes with
  addOns: QuoteAddOn[];
};

// an Add-on on a Quote option, with what it adds to that option's price,
// tax included: nothing at the Minimum Charge, less any Plan Discount, and
// its share of an override
export type QuoteAddOn = { key: string; name: string; totalCents: number };

// A Quote as its Client sees it: its latest Sent Revision, the offer, never
// the Revisions before it (ADR-0017). One with no Revision Sent yet is an
// AskedQuoteView.
export type QuoteView = {
  id: string;
  // the offer's Revision, which accepting names, so an acceptance from a
  // page showing an older one is refused
  revisionId: string;
  kind: QuoteKind;
  status: QuoteStatus;
  property: Pick<PropertyView, "id" | AddressParts>;
  // a one-off Quote's: its Service, after the one recommended in its place
  // for a first visit where that's offered. A Service Plan Quote's: one for
  // each weekday, in the order its plan's days list them, at the plan
  // clean's price.
  options: QuoteOption[];
  // a Service Plan Quote's terms and saving; null on a one-off Quote
  plan: ServicePlanTerms | null;
  // a one-off Quote's; on a Service Plan Quote, its first weekday's (each
  // has its own)
  crewSize: number;
  depositPercent: number;
  // a one-off Quote's Job; a Service Plan Quote's first clean
  proposedStartsAt: string;
  sentAt: string;
  // when the offer replaced an earlier Sent Revision: its sentAt. Null on
  // the first.
  updatedAt: string | null;
  expiresAt: string;
  declinedAt: string | null;
  // once Accepted: when, and the Service chosen, by key
  acceptedAt: string | null;
  acceptedServiceKey: string | null;
  // the Service Plan it started or changed, once Accepted; null on a one-off
  // Quote
  servicePlanId: string | null;
  // once Accepted, whether it changed its home's plan rather than starting it
  changedPlan: boolean;
  // on a Service Plan Quote for a home that has a plan, while it's open:
  // what accepting it does to that plan. Null otherwise.
  changesPlan: PlanChange | null;
  // how the Client pays for the clean: on a weekly Bill, charged or paid on
  // its page (ADR-0016), or null when it's charged when it's done
  weeklyBill: BillPayment | null;
  // the Services that can still be booked, by key: those the proposed day
  // has room for now, while the Quote is Sent; none once it's closed. A
  // Service Plan Quote's are its days' while the first clean on each of them
  // has room, and none otherwise.
  bookable: string[];
  // where their latest Deposit payment on it stands (#534)
  paying: DepositPaying | null;
};

// A Quote its Client asked for, with nothing Sent yet: what they asked, and
// whether the Office Turned it Down. A Draft is still being written, so to
// its Client it's Requested.
export type AskedQuoteView = {
  id: string;
  status: "requested" | "turned_down";
  property: Pick<PropertyView, "id" | AddressParts>;
  asked: QuoteAsked;
  // when it was asked, on the server's Clock
  createdAt: string;
  sentAt: null;
  // the Site Visit booked to see the premises before they're quoted
  siteVisit: ClientSiteVisit | null;
  turnedDownAt: string | null;
  turnDownReason: TurnDownReason | null;
};

// GET /api/quotes/mine/:id: the offer, or, with nothing Sent, what was asked
export type ClientQuoteView = QuoteView | AskedQuoteView;

// Accepting a Service Plan Quote for a home that has a plan changes that
// plan's terms from the Quote's proposed time on: its booked Jobs from then
// are cancelled free, and those before go ahead as they were. The plan's
// Deposit carries over, so none is taken.
export type PlanChange = {
  servicePlanId: string;
  // the Deposit the plan holds, which carries over
  depositCents: number;
  // when its booked Jobs that the new terms replace start, soonest first
  replaces: string[];
};

// one Service's offer for the Office: the Suggested Price worked out, and
// the override that replaced it, if any
export type OfficeQuoteOption = QuoteOption & {
  suggested: PriceBreakdown;
  overrideCents: number | null;
  overrideReason: string | null;
  // on a Draft, once the option has a start (a weekday's own, or the
  // proposed time): its room then, as of now, by the rule accepting asks
  // (the Jobs a plan change replaces counted as gone). Null on a Sent
  // Revision's, whose room is the Quote's bookable, and before a start.
  room: DayCapacity | null;
};

// One Revision of a Quote in full, for the Office: unsent ("draft"), priced
// afresh on every save, or Sent, never changed again.
export type OfficeRevision = {
  id: string;
  // 1 for the first, counting up
  number: number;
  status: "draft" | "sent";
  // its Service: a one-off Revision's options are for it (and the one
  // recommended for a first visit); a Service Plan Revision's every day is
  serviceKey: string;
  // for a Service priced by area, the area Office Staff typed; unsent and
  // null, it follows areaFrom. A Sent one's is the area it was priced on.
  area: number | null;
  options: OfficeQuoteOption[];
  // a Service Plan Quote's, with the Condition it's priced for
  plan: (ServicePlanTerms & { condition: Condition }) | null;
  // the Add-ons chosen, which its own Service's option is priced with
  addOns: AddOnChoice[];
  crewSize: number;
  depositPercent: number;
  validityDays: number;
  priceListVersion: number;
  proposedStart: LocalDateTime | null;
  proposedStartsAt: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  // what keeps a Draft from being Sent, each clean's time that Send refuses
  // (a plan's weekday, counting from 0, or null for a one-off's), in the
  // server's words; none on a Sent one
  untimely: Untimely[];
};

// a clean's time that a Draft can't be Sent with: none yet, too soon (less
// than a Late Cancellation's 24 hours away), or running past midnight
export type Untimely = {
  weekday: number | null;
  reason: "no_time" | "too_soon" | "past_midnight";
  message: string;
};

// a Sent Revision in a Quote's history
export type RevisionSummary = {
  id: string;
  number: number;
  // what it led with, tax included: a Service Plan Quote's round, or a
  // one-off's option for its own Service, the one it was sent for
  headlineTotalCents: number;
  // that Service, or the one a Service Plan Quote's cleans are all of
  headlineServiceName: string;
  // a Service Plan Quote's weekdays, how many, so its round reads "a clean"
  // or "a week"; null for a one-off
  planDays: number | null;
  proposedStartsAt: string;
  sentAt: string;
  expiresAt: string;
  // what it changed of the Revision sent before it, in the order the Office
  // reads them; empty when it was sent again as it was, null on the first
  changed: RevisionChange[] | null;
  // a one-off Quote's other Service, offered beside its own, whose price
  // changed: "Deep Clean price changed"; null otherwise
  offeredServiceName: string | null;
  // the crew it was sent with, which with its price and time decides
  // whether the clean fits: a one-off's, at its time, or a Service Plan
  // Quote's on each weekday, by its first clean, in the order they come
  crew: { startsAt: string; crewSize: number }[];
};

// what a Sent Revision can change of the one before it: its terms, as the
// Draft names them, and "price", its headline's (a Service Plan Quote's, any
// weekday's), and "offeredPrice", a one-off Quote's other Service's, as when
// the Price List moved between the two sends
export const REVISION_CHANGES = [
  "service",
  "price",
  "offeredPrice",
  "time",
  "weekdays",
  "cleaners",
  "extras",
  "area",
  "condition",
  "deposit",
  "planDiscount",
  "recurrence",
  "validity",
] as const;
export type RevisionChange = (typeof REVISION_CHANGES)[number];

// A Quote in full, for the Office (ADR-0017): what was asked, the Revision
// being drafted, the offer, and every Sent Revision before it
export type OfficeQuote = {
  id: string;
  // set by its first Revision; null while Requested
  kind: QuoteKind | null;
  status: QuoteStatus;
  origin: QuoteOrigin;
  // null on a Quote the Office offered unprompted
  asked: QuoteAsked | null;
  // where a Guest asked from on the landing site; null on any other
  source: QuoteSource | null;
  // when it was asked or started, on the server's Clock
  createdAt: string;
  // no email until the Office adds one: then it can't be Sent (#34)
  client: OfficeContactDetails & { id: string };
  // what the Property is now: its rooms, or its Premises Type and floor area
  property: PropertyView;
  // the Service being worked on: the Draft's, else the offer's, else the
  // Quote's, as asked unless Office Staff changed it. A Draft's new Service
  // becomes the Quote's once it's sent.
  service: ServiceChoice;
  // the Services a Draft can be changed to: those on offer for its kind of
  // Property (that can recur, for a Service Plan Quote), and its own
  serviceChoices: ServiceChoice[];
  // the area a Draft for a Service priced by area is priced on until Office
  // Staff type one: the Property's floor area, else the Client's rough one
  areaFrom: { sqFt: number; source: "property" | "asked" } | null;
  // the Suggested Price for that Service, worked out now from the current
  // Services and Price List, the Property's current details and Condition,
  // and the Add-ons asked for
  suggested: SuggestedPrices;
  // a Service that needs a Site Visit and no findings recorded yet: no
  // Revision can be Sent until they are (ADR-0018)
  needsSiteVisit: boolean;
  siteVisit: SiteVisitStage;
  // its booked Site Visit, if any
  bookedSiteVisit: SiteVisitView | null;
  // whether its Property has Site Visit findings recorded (ADR-0014)
  findingsRecorded: boolean;
  // whether its Property's First Clean is Completed, so it can be a Service
  // Plan Quote
  firstCleanCompleted: boolean;
  // its home's Service Plan, unless it has none or it has Ended: a Service
  // Plan Quote changes that plan
  homePlanId: string | null;
  // on a Service Plan Quote, what the Property's First Clean found, to price
  // the plan by; null otherwise
  firstClean: FirstCleanFindings | null;
  // the Add-ons that can be put on a Revision: those on offer, and any asked
  // for that have since been retired
  addOnChoices: AddOnChoice[];
  // the Revision being written, if any, and the latest Sent one, the offer
  draft: OfficeRevision | null;
  offer: OfficeRevision | null;
  // every Sent Revision, newest first, the offer included
  revisions: RevisionSummary[];
  declinedAt: string | null;
  acceptedAt: string | null;
  acceptedServiceKey: string | null;
  // the Service Plan it started or changed, once Accepted
  servicePlanId: string | null;
  changedPlan: boolean;
  changesPlan: PlanChange | null;
  bookable: string[];
  turnedDownAt: string | null;
  turnDownReason: TurnDownReason | null;
  // the Client's saved Payment Method, which recording acceptance on their
  // behalf charges; null until they add one
  paymentMethod: PaymentMethodView | null;
  // the Deposit the Client is paying online while their bank asks them to
  // approve it (#534): what it's for (its Service, null on a cleaning plan,
  // which it starts or, `changing`, changes), and until when it holds the
  // Quote, as nothing else that moves money on it starts meanwhile
  // (ADR-0022), or that it's past then and their bank is finishing it,
  // holding it till it's done (`finishing`); null when there's none. A
  // `depositCents` of 0 is a card entered to accept, with nothing charged.
  // `serviceKey`, the offer's option it's for, which the page then leads
  // with, as the Client picked it (#534's UX review U2); null on a plan
  paying: {
    until: string;
    // when their payment started
    since: string;
    finishing: boolean;
    serviceKey: string | null;
    serviceName: string | null;
    changing: boolean;
    depositCents: number;
  } | null;
  // the Client's latest Deposit payment online, when it didn't go through
  // or they never approved it, while the offer it was for is open and
  // nothing newer was pressed (#534's UX review U12): what the Office's
  // Bill says of the same endings
  paymentEnded: Extract<
    DepositPaying,
    { status: "failed" | "notApproved" }
  > | null;
  // what the Client paid online that couldn't be booked once their bank
  // approved it, and why, oldest first
  unbookedPayments: UnbookedPayment[];
};

// why a Deposit paid online couldn't be booked, once the Client's bank
// approved it: its time filled, the quote changed or closed, or its home's
// cleaning plan started or changed another way meanwhile
export type DepositRefundedWhy =
  "no_room" | "revised" | "closed" | "has_plan" | "plan_changed";
// a Deposit refunded, or, with amountCents 0, a card saved with nothing
// charged (no Deposit); endedAt is when it was refunded, or ended
export type UnbookedPayment = {
  amountCents: number;
  endedAt: string;
  why: DepositRefundedWhy;
};

// POST /api/quotes: Office Staff offering a Service Plan nobody asked for
export type StartQuoteInput = { propertyId: string; kind: "service_plan" };

// POST /api/quotes/:id/revisions: starts the Draft Revision. A Requested
// Quote's first sets its kind (one-off unless said otherwise); after that
// it's fixed.
export type StartRevisionInput = { kind?: QuoteKind };

// what Office Staff change on a Draft Revision (PATCH
// /api/quotes/:id/draft); prices are worked out again from the current Price
// List on every save. A Service Plan Quote's time, crew and override are
// each weekday's own, so it leaves out crewSize, proposedStart and
// overrides.
export type QuoteDraftInput = {
  // a one-off Draft's Service, by key, which becomes the Quote's once it's
  // sent (at once while nothing is); it stays as it is without one
  serviceKey?: string;
  // for a Service priced by area, the area to price on in sq ft; null (or
  // none) follows the Property's floor area, else the Client's rough one
  area?: number | null;
  addOns: string[];
  // required on a one-off Quote
  crewSize?: number;
  depositPercent: number;
  validityDays: number;
  proposedStart?: LocalDateTime | null;
  // a price before tax replacing the Suggested Price, with a reason; null
  // keeps the Suggested Price
  // keyed by the option's Service
  overrides?: Record<string, { priceCents: number; reason: string } | null>;
  // required on a Service Plan Quote, and only there
  plan?: ServicePlanInput | null;
};

// what a Property's First Clean found, shown beside a Service Plan Quote
export type FirstCleanFindings = {
  job: { id: string; startsAt: string; serviceName: string };
  completedAt: string;
  // the Condition its Cleaner reported
  condition: Condition;
  adjustments: AdjustmentView[];
};

// A Quote in a list, for the Office or its Client: one with an offer, or
// one with nothing Sent yet
export type QuoteSummary = OfferedQuoteSummary | UnsentQuoteSummary;

// the statuses a Quote has once a Revision of it is Sent: Turn Down refuses
// a Sent Quote, and only a Sent one is Accepted, Declined or Expires
type OfferedStatus = "sent" | "accepted" | "declined" | "expired";

// A Quote with an offer, its latest Sent Revision, whose figures it shows.
// Sending writes them all at once, so each is there. One member per status,
// so that `status === "sent"` narrows to the Sent one.
export type OfferedQuoteSummary = {
  [S in OfferedStatus]: QuoteSummaryFields & {
    status: S;
    // the total it leads with, tax included: a Service Plan Quote's round,
    // a clean on each weekday, or a one-off Quote's option: to the Office
    // its Revision's own Service (the one asked for, unless the Office
    // changed it), or once Accepted the one booked; to its Client the
    // first, the recommended one where there is one (ADR-0018), unless
    // they're paying for another (`paying`), so the list, its alert and
    // their bank's request name the same clean (#534's UX review U23). A
    // refunded one leads with the first Service it can still be booked as,
    // what's on offer now, and names the refunded clean only when none can
    // (Time unavailable, or closed: U37)
    headlineTotalCents: number;
    // the Service that one-off option is for, or the one a Service Plan
    // Quote's cleans are all of
    headlineServiceName: string;
    proposedStartsAt: string;
    sentAt: string;
    expiresAt: string;
    // a Service Plan Quote's, each weekday's first clean set (sending
    // refuses a weekday without one); null otherwise
    plan: {
      recurrence: Recurrence;
      days: TimedPlanDay[];
    } | null;
  };
}[OfferedStatus];

// A Quote with nothing Sent yet: Requested, a Draft (to its Client,
// Requested), or Turned Down. To the Office, its Draft Revision's figures,
// as an offer's above, once it has one; to its Client, none.
export type UnsentQuoteSummary = QuoteSummaryFields & {
  status: Exclude<QuoteStatus, OfferedStatus>;
  headlineTotalCents: number | null;
  headlineServiceName: string | null;
  proposedStartsAt: string | null;
  sentAt: null;
  expiresAt: null;
  // a Service Plan Quote's; null otherwise
  plan: { recurrence: Recurrence; days: PlanDaySummary[] } | null;
};

type QuoteSummaryFields = {
  id: string;
  kind: QuoteKind | null;
  origin: QuoteOrigin;
  asked: QuoteAsked | null;
  // the Service it's for now
  service: ServiceChoice;
  client: ClientName;
  property: PropertyView;
  // its home's Service Plan, unless it has none or it has Ended: a Service
  // Plan Quote, or one asked for, may change it
  homePlanId: string | null;
  // for the Office: whether a Revision is being drafted
  drafting: boolean;
  siteVisit: SiteVisitStage;
  // why Office Staff closed it, once Turned Down
  turnDownReason: TurnDownReason | null;
  // when it was asked or started, on the server's Clock
  createdAt: string;
  // where the Client's latest Deposit payment on it stands (#534)
  paying: DepositPaying | null;
  // the Service a one-off Quote's payment is for, by name, as its Client's
  // Home names it: the headline leads with another once that one's
  // refunded and another can still be booked. Null with no payment, and
  // for a Service Plan Quote's, which names the plan
  payingServiceName: string | null;
  // to its Client, the Services a Sent Quote can still be booked as, as
  // its page's (QuoteView's `bookable`): none is Time unavailable, which Home
  // draws as its own card (#534). Null once it isn't Sent, and on the
  // Office's lists, which ask quotesWithoutRoom
  bookable: string[] | null;
};

// ---- Accepting a Quote (#8) ----

// a card as we keep it, without the card itself: its brand as the payment
// provider shows it ("Visa", "American Express") and its last 4 digits,
// worded as it's read (models' payments catalog, `card`)
export type Card = { brand: string; last4: string };

/**
 * The card a refund from these payments goes back to: the one they were
 * all taken from, else null (several, or one not recorded), which a refund
 * line names as "the card you paid with" (the payments catalog's
 * refundTo). The one rule for naming where a refund went (#534 F14).
 */
export const refundedTo = (from: { card: Card | null }[]): Card | null => {
  const [first] = from;
  if (!first?.card) return null;
  const { brand, last4 } = first.card;
  return from.every((c) => c.card?.brand === brand && c.card.last4 === last4)
    ? first.card
    : null;
};

// a Client's saved Payment Method, as far as we can describe it without the
// card itself
export type PaymentMethodView = {
  // in the reply's language, e.g. "Visa ending 4242"
  label: string;
  savedAt: string;
  // when the Client agreed to later Charges to it without them there (the
  // Balance, and late-cancellation or No Access fees)
  consentedAt: string;
};

// what a payment in a Client's history was: a Deposit, a clean's Balance,
// more of it for an increase they approved later (an Adjustment), a plan Job's
// fee, a weekly Bill, or money given back
export type ClientPaymentKind =
  "deposit" | "balance" | "adjustment" | "fee" | "bill" | "refund";

// what a Client's card or weekly Bill takes next, for their Payments page
// while they owe nothing now (GET /api/payments/mine/next), or null
export type NextCharge =
  // a clean charged once it's done: what it will charge then, and its start
  | { kind: "clean"; cents: number; startsAt: string }
  // cleans done, on the next weekly Bill: what it holds so far, its day,
  // and how it's paid
  | { kind: "bill"; cents: number; billOn: IsoDate; payment: BillPayment }
  // a clean booked on a weekly Bill: the earliest that Bill can be made, as
  // what it holds isn't known till then
  | {
      kind: "billedClean";
      startsAt: string;
      billOn: IsoDate;
      payment: BillPayment;
    };

// a payment a Client's card is for, as Your card names it (#499): a clean,
// by its day, or a weekly Bill, by its number
export type CardPayment = { id: string; cents: number } & (
  { kind: "clean"; startsAt: string } | { kind: "bill"; number: string }
);

// what saving a card took, as it tries again each payment the card failed
// to take (PUT /api/payment-methods/mine): what it took of each, and each
// still going through, at what's still owed of it, which it may yet take
// or not
export type CardRetried = { took: CardPayment[]; goingThrough: CardPayment[] };

// money that moved between a Client and us, for their Payments page
// (GET /api/payments/mine). It was for a Job, a Service Plan's
// Deposit, or a Bill; a refund was for what its Charge was for. A Quote's
// Deposit taken but given back, as nothing could be booked, was for its
// Quote, as its refund was.
export type ClientPayment = {
  id: string;
  at: string;
  kind: ClientPaymentKind;
  // below 0 for a refund
  amountCents: number;
  job: {
    id: string;
    serviceName: string;
    startsAt: string;
    status: JobStatus;
  } | null;
  servicePlanId: string | null;
  bill: {
    id: string;
    number: string;
    weekStart: IsoDate;
    weekEnd: IsoDate;
  } | null;
  // the Quote a Deposit given back unbooked, or still going through, was
  // for, and the Service it was to book: null for a Service Plan Quote's,
  // named as the plan's (#534)
  quote: { id: string; serviceName: string | null } | null;
  // a Quote's Deposit on its way but not yet cleared
  clearing: boolean;
  // the one change to the price it was for, by name ("Inside the fridge",
  // "1 more hour, price corrected"), when it was for one
  item: string | null;
};

// what payments come to, refunds below 0, as the Client's Payments page
// totals a month's rows
export const paymentsTotal = (payments: Pick<ClientPayment, "amountCents">[]) =>
  payments.reduce((sum, p) => sum + p.amountCents, 0);

// the payment provider's own payment form, shown in the browser so card
// numbers never reach our server (ADR-0004). "test" is the fake provider's,
// for tests: it needs no card.
export type PaymentForm =
  { form: "stripe"; publishableKey: string } | { form: "test" };

// that form for saving a Payment Method without paying, with the one-time
// secret it needs
export type CardForm = PaymentForm & { secret: string };

// POST /api/quotes/mine/:id/accept. It names the offer the page showed,
// `revisionId` (QuoteView.revisionId), and is refused once a newer one is
// Sent. A Client paying with a card entered just now sends the payment
// form's token, which also saves the card; without one their saved Payment
// Method pays. The Office's /api/quotes/:id/accept takes the offer and the
// Service, by key, and always charges the saved one. A Service Plan Quote is
// accepted whole, so needs no Service.
export type AcceptQuoteInput = {
  revisionId: string;
  serviceKey?: string;
  paymentToken?: string;
};

// the Client's acceptance: done, or waiting on their bank's approval (e.g. 3D
// Secure) in the browser with `secret`, then POST .../accept/finalize
export type AcceptOutcome =
  | { status: "accepted"; quote: QuoteView }
  | { status: "needs_approval"; secret: string }
  // not booked yet, as a payment on it is still out (#534): their bank
  // hasn't approved it yet ("waiting", from .../finalize), which the
  // Quote's page says (DepositPaying), or is finishing it ("processing"),
  // `message` saying what happens next: the page's words for it, or, for a
  // press from a page opened before their bank took the first payment,
  // that nothing more was taken
  | { status: "waiting" }
  | { status: "processing"; message: string };

// POST /api/quotes/:id/accept: the Quote, accepted, and whether it was by
// the Client's own payment online, which their bank approved just before
// (#534), so what they paid for is booked, whatever Office Staff picked
export type RecordedAcceptance = { quote: OfficeQuote; paidOnline: boolean };

// a booked Job as its Client sees it
export type ClientJob = {
  id: string;
  startsAt: string;
  serviceName: string;
  crewSize: number;
  // Labour Hours divided by Crew Size
  hoursOnSite: number;
  property: Pick<PropertyView, "id" | AddressParts>;
  // the Service Plan it was generated for, which cancelling it skips; null
  // for a one-off Job
  servicePlanId: string | null;
};

// one still to come: the time the Client asked to move it to while Office
// Staff haven't answered (null with no Reschedule Request pending)
export type ClientUpcomingJob = ClientJob & {
  movingTo: string | null;
};

// ---- Assignments (#9) ----

// Offered until the Staff member Confirms or Releases it. A Released one is
// kept, so the Office can see who let a Job go, and so is one Office Staff
// took them off (#242).
export type AssignmentState =
  "offered" | "confirmed" | "released" | "taken_off";

// who is on a Job's crew: the one definition, which the server's queries
// and its once-per-crew index are built from too
export const crewStates = [
  "offered",
  "confirmed",
] as const satisfies readonly AssignmentState[];

export type CrewState = (typeof crewStates)[number];

export const isOnCrew = (status: AssignmentState): status is CrewState =>
  (crewStates as readonly AssignmentState[]).includes(status);

export type AssignmentView = {
  id: string;
  // imageUrl: their connected Account's picture, if any
  staff: { id: string; name: string; imageUrl: string | null };
  status: AssignmentState;
  offeredAt: string;
  // when it was Confirmed, Released or taken off
  answeredAt: string | null;
};

// a Job as Office Staff manage it: its Assignments while booked, its
// payment at every status, and once it's over, how it ended
export type OfficeJob = ScheduledJob & {
  // its home, and how we get in there
  property: Pick<PropertyView, "accessInstructions">;
  // when it was booked
  bookedAt: string;
  // whether it's today, in New York, and whether it has started, by the
  // Clock
  today: boolean;
  started: boolean;
  // its price, Deposit and what's been charged, whatever has become of it:
  // once, here, as how it ended doesn't carry it too. Null for a booked Job
  // no Quote prices, which only tests put on the Schedule
  payment: JobPayment | null;
  completion: Omit<JobCompletion, "payment"> | null;
  cancellation: Omit<JobCancellation, "payment"> | null;
  noAccess: Omit<JobNoAccess, "payment"> | null;
  // what cancelling it would cost now, either way; null once it isn't
  // booked
  cancelTerms: Record<CancelledBy, CancellationTerms> | null;
  // what moving it would cost if asked now; null once it can't be moved or
  // while a request is pending
  rescheduleTerms: RescheduleTerms | null;
  // how its Client pays for it: on a weekly Bill, charged or paid on its
  // page (ADR-0016), or null when it's charged when it's done
  weeklyBill: BillPayment | null;
  // its latest Reschedule Request, pending or answered; null if none
  rescheduleRequest: RescheduleRequestView | null;
  addOns: string[];
  // Offered and Confirmed first, then Released; each earliest Offered first
  assignments: AssignmentView[];
  // its Cleaners Needed: Crew Size less those Offered or Confirmed
  cleanersNeeded: number;
  // who its Cleaners Needed are open to (ADR-0019): from when, 7 days before it
  // starts, and whether that has come, by the Clock; how many free Cleaners
  // they are open to now (0 before then, or once its crew is whole); and
  // who said "Not for me"
  openTo: {
    opensAt: string;
    opened: boolean;
    cleaners: number;
    passedBy: { id: string; name: string }[];
  };
  // the Service Plan it was generated for; null for a one-off Job
  servicePlanId: string | null;
  // active Cleaners who could be Offered it, with their Available Hours on
  // the Job's day
  cleaners: { id: string; name: string; hours: number }[];
  // whether it's time to offer its Property a Service Plan from here: it's
  // the First Clean, paid, and a plan is due (servicePlansDue, as Today's)
  canOfferServicePlan: boolean;
};

// which of the Office's Jobs a Tab of the Jobs page holds: Upcoming, still
// booked (soonest first); Past, Completed or No Access; Cancelled, a plan
// Job Skipped too (both newest first)
export type JobsTab = "upcoming" | "past" | "cancelled";

// a page of the Office's Jobs, and how many match the search in each Tab
export type JobList = {
  jobs: ScheduledJob[];
  counts: Record<JobsTab | "all", number>;
};

// what Office Staff send to Offer a Job to a Cleaner
export type AssignmentOffer = { staffId: string };

// A Job as a Cleaner assigned to it sees it: where, what, who with, and the
// Client's first name, never any prices or payment details.
export type CleanerJob = {
  id: string;
  startsAt: string;
  serviceName: string;
  hoursOnSite: number;
  addOns: string[];
  property: Address;
  client: { firstName: string };
  // what's held back until this Cleaner has Confirmed and it's the Job's
  // day (in New York, by the Clock), then given here; null till both hold
  onTheDay: {
    phone: string;
    accessInstructions: PropertyView["accessInstructions"];
  } | null;
  // how many Cleaners the Job takes, and who's on its crew so far, this
  // Cleaner (`you`) included: the rest of its places are open
  crewSize: number;
  crew: { name: string; status: CrewState; you: boolean }[];
  // this Cleaner's own Assignment
  assignment: {
    id: string;
    status: CrewState;
    // false once a Confirmed Assignment is within 48 hours of the Job
    canRelease: boolean;
  };
  outcome: JobOutcome | null;
  // whether its start time has come, by the Clock
  started: boolean;
  // whether this Cleaner can mark it Completed now: their Assignment
  // Confirmed, the whole crew Confirmed, and the Job started
  canComplete: boolean;
  // whether this Cleaner can record No Access now: their Assignment
  // Confirmed and the Job started, though the rest of the crew needn't be
  canRecordNoAccess: boolean;
  // what can be reported at completion, by name: the Quote's Add-ons (as
  // not done) and the Price List's others (as done)
  reportable: { quoted: AddOnChoice[]; others: AddOnChoice[] };
  // once Completed: what was reported, without prices; who, marked as the
  // reader when it was them, as the crew is
  completion: {
    completedAt: string;
    completedBy: { name: string; you: boolean } | null;
    condition: Condition;
    reports: CleanerReport[];
  } | null;
  // once No Access is recorded: when, by whom, and what happened
  noAccess: {
    recordedAt: string;
    recordedBy: { name: string; you: boolean } | null;
    reason: string;
  } | null;
};

// a Cleaner's Jobs: today's (in New York, by the Clock) and those to come
export type CleanerJobs = { today: CleanerJob[]; upcoming: CleanerJob[] };

// ---- Cleaners Needed (#125, ADR-0019) ----

// A Job that needs Cleaners, as a Cleaner it is open to sees it before
// Confirming: what, when, for how long and roughly where, never its street
// address, Access Instructions, Client or prices
export type CleanerNeeded = {
  jobId: string;
  startsAt: string;
  serviceName: string;
  hoursOnSite: number;
  crewSize: number;
  // the Property's city (none until one is known) and postcode, for
  // roughly where (areaOf)
  city: string | null;
  postcode: string;
};

// ---- Completing a Job (#10) ----

// what the assigned Staff can report at completion; Staff never set amounts:
// each is priced from the Price List the Job's Quote used (ADR-0009)
export type AdjustmentKind = "add_on_done" | "add_on_not_done" | "extra_time";

export type CompletionReport =
  | {
      // an Add-on that wasn't on the Quote, done on the day
      kind: "add_on_done";
      addOnKey: string;
      reason: string;
    }
  | {
      // an Add-on on the Quote that couldn't be done
      kind: "add_on_not_done";
      addOnKey: string;
      reason: string;
    }
  | {
      // extra Labour Hours, all the crew's together
      kind: "extra_time";
      hours: number;
      reason: string;
    };

// POST /api/assignments/mine/:jobId/complete
export type CompletionInput = {
  // the Property's Condition as found
  condition: Condition;
  reports: CompletionReport[];
};

// a report as the Cleaner sees it afterwards
export type CleanerReport = {
  kind: AdjustmentKind;
  addOnName: string | null;
  hours: number | null;
  reason: string;
};

// A reduction is applied at once. An increase is reported until Office Staff
// propose it to the Client or dismiss it; a proposed one is approved or
// declined by the Client, or lapses unanswered after 7 days. Only applied
// and approved Adjustments count towards the price.
export type AdjustmentStatus =
  | "applied"
  | "reported"
  | "dismissed"
  | "proposed"
  | "approved"
  | "declined"
  | "lapsed";

export type AdjustmentView = {
  id: string;
  kind: AdjustmentKind;
  addOnName: string | null;
  hours: number | null;
  // the Cleaner's
  reason: string;
  status: AdjustmentStatus;
  // as worked out from the Price List, before tax
  workedOutCents: number;
  // the price, before tax: the worked-out one or the Office's; with tax,
  // what it changes the Job's total by (negative for a reduction)
  priceCents: number;
  taxCents: number;
  totalCents: number;
  // why Office Staff changed the price
  officeReason: string | null;
  reportedAt: string;
  proposedAt: string | null;
  answeredAt: string | null;
  // when the Office dismissed it, if it did
  dismissedAt: string | null;
  // when a proposed one lapses unanswered
  lapsesAt: string | null;
};

// one Charge on a Job, and how much of it has been refunded
export type ChargeView = {
  kind: "deposit" | "balance" | "fee";
  amountCents: number;
  refundedCents: number;
  // what's kept of it: its amount less what's been refunded
  leftCents: number;
  chargedAt: string;
  // each time some of it was given back, oldest first
  refunds: { amountCents: number; refundedAt: string }[];
};

// where a Job's money stands. All amounts tax included.
export type JobPayment = {
  quotedCents: number;
  // what the Adjustments that count add or take off
  adjustmentsCents: number;
  // the price: quoted plus Adjustments, never below 0
  totalCents: number;
  // the Late Cancellation fee a second Late Reschedule made due (ADR-0010),
  // owed on top of the price; 0 if none
  rescheduleFeeCents: number;
  charges: ChargeView[];
  // what its own Charges have refunded, and that with what its Bills gave
  // back of its shares (each Bill's refundedCents)
  chargesRefundedCents: number;
  refundedCents: number;
  // what has been taken, less refunds
  paidCents: number;
  // what weekly Bills have billed for it (ADR-0016), which they now owe
  billedCents: number;
  // those Bills, oldest first, each with what it billed for it and what
  // its Charges gave back for it, and where it stands as its own page says
  bills: (Pick<
    BillSummary,
    | "id"
    | "number"
    | "status"
    | "unpaid"
    | "paying"
    | "totalCents"
    | "billRefundedCents"
    | "refundOwedCents"
  > & {
    // this Job's share of it, and what's back of that share for the Job
    // (its ledger's)
    cents: number;
    refundedCents: number;
    // what's left of that share: cents less refundedCents. shareLeft
    // reads it, as a Bill given back whole leaves none
    leftCents: number;
    // what's back of the Bill that no Job's ledger counts: the Office's
    // "Refund this bill" or the provider's dashboard. A correction to the
    // Job after it gives that back again (#534's critical review C3, C14)
    refundedOutsideCents: number;
  })[];
  // what its Bills gave back outside any Job's ledger (each Bill's
  // refundedOutsideCents, of a Bill with a total), up to this clean's
  // share of each: what a correction gives back again, which the Office's
  // Job page says before it's done (#534's critical review C3, C14; UX
  // review U14)
  outsideCents: number;
  // still to take (positive) or to give back (negative)
  owedCents: number;
  // a done Job: what Mark not done gives back now when no weekly Bill
  // takes it, and how much of that is its Deposit, which an undo keeps
  // unless a Bill's refund left nothing else (#534's critical review C15)
  undo: { backCents: number; depositCents: number } | null;
  // the Client's saved Payment Method, e.g. "Visa ending 4242"
  paymentMethod: string | null;
  // the card its refunds went and go back to (refundedTo over the payments
  // they came from and the ones still to give from, its own and its Bills'),
  // and whether one it's owed couldn't go through (an open Stuck Refund)
  refundTo: Card | null;
  refundStuck: boolean;
  unpaid: Unpaid | null;
};

// why a payment didn't go through, by what puts it right: "declined", a new
// card or another way to pay; "approve", the Client approving it with their
// bank on its page, as it was charged without them there (#534 Q7);
// "refused", the same, once they turned it down at their bank there, so
// it's theirs to try again or pay with another card;
// "waiting", nothing, as we try again ourselves (ADR-0022); "no_card",
// adding one (none is saved, or it's expired); "late", paying the Bill on
// its page
export type UnpaidKind =
  "declined" | "approve" | "refused" | "waiting" | "no_card" | "late";

// what sort of 409 the API answers, where its words alone can't tell a
// screen: "approve", a payment that's the Client's to approve at their
// bank, whether the Office asked for it or they turned it down there
// (#534 Q7); "notTaken", their saved card's own answer, that it took
// nothing and why, as against a payment no longer there to try (#508's
// review F31)
// "changed": what the change was made from changed while the person
// looked, so the page reloads under it and starts its form again
export type ConflictKind = "approve" | "notTaken" | "changed";

// since when it's been Unpaid, and why: a clause for after "didn't go
// through" ("the card has expired"), or null when there's no more to say.
// Once turned down at their bank, when they did (`refusedAt`), as `since`
// stays when it became owed (#534's critical review C13)
export type Unpaid = {
  since: string;
  kind: UnpaidKind;
  why: string | null;
  refusedAt?: string;
};

export type JobCompletion = {
  completedAt: string;
  completedBy: { id: string; name: string } | null;
  condition: Condition;
  adjustments: AdjustmentView[];
  payment: JobPayment;
};

// Office Staff proposing a reported increase to the Client: at its
// worked-out price, or at one they set (before tax) with a reason
export type AdjustmentProposal = {
  priceCents?: number | null;
  reason?: string | null;
};

// Office Staff correcting an Adjustment's price (before tax, as a positive
// amount: a reduction stays a reduction), with a reason
export type AdjustmentCorrection = { priceCents: number; reason: string };

// one of the Client's Jobs that isn't going ahead any more: Completed,
// Cancelled (Skipped, for a Service Plan clean they cancelled) or No Access
export type ClientPastJob = ClientJob & {
  status: "completed" | "cancelled" | "no_access";
  skipped: boolean;
  completedAt: string | null;
  // a Completed one's price; 0 otherwise
  totalCents: number;
  // what a Cancelled or No Access one cost; 0 if nothing
  feeCents: number;
  // why it's Unpaid, if it is
  unpaid: Unpaid | null;
  // what an Unpaid one still owes; 0 otherwise
  owedCents: number;
  // increases proposed to them, waiting on their answer
  waiting: Pick<
    AdjustmentView,
    "id" | "kind" | "addOnName" | "hours" | "totalCents" | "lapsesAt"
  >[];
  // a No Access one's: when, why and what it cost
  noAccess: Pick<JobNoAccess, "recordedAt" | "reason" | "feeCents"> | null;
};

// what the increases waiting on a Client's answer come to, across their
// cleans, as their Home and Job pages ask for them
export const waitingTotal = (jobs: Pick<ClientPastJob, "waiting">[]) =>
  jobs.reduce(
    (sum, job) => sum + job.waiting.reduce((s, c) => s + c.totalCents, 0),
    0,
  );

// one of the Client's Jobs, with its receipt once Completed. They see only
// Adjustments that were applied or proposed to them, never ones still with
// the Office.
export type ClientJobDetail = ClientJob & {
  status: JobStatus;
  // its price, Deposit and what's been charged, whatever has become of it
  payment: JobPayment;
  // the extras it was Quoted with, by name
  addOns: string[];
  completion: Omit<JobCompletion, "completedBy"> | null;
  cancellation: JobCancellation | null;
  noAccess: Omit<JobNoAccess, "recordedBy"> | null;
  // what cancelling it would cost now; null once it can't be cancelled in
  // the portal (it isn't booked, or it has started)
  cancelTerms: CancellationTerms | null;
  // what moving it would cost if asked now; null once it can't be moved in
  // the portal (it isn't booked, it has started, or a request is pending)
  rescheduleTerms: RescheduleTerms | null;
  // how they pay for it: on a weekly Bill, charged or paid on its page
  // (ADR-0016), or null when it's charged when it's done
  weeklyBill: BillPayment | null;
  // its latest Reschedule Request, pending or answered; null if none
  rescheduleRequest: RescheduleRequestView | null;
  // that plan's Plan Discount, which its price has had taken off; null for
  // a one-off Job
  planDiscountPercent: number | null;
};

// ---- Cancellation and No Access (#11) ----

// who a cancellation is down to: the Client (themselves, or Office Staff on
// their behalf), or Empire Cleaning
export type CancelledBy = "client" | "empire";

// What cancelling a booked Job would cost, by the Clock. The Client
// cancelling more than 24 hours before it starts pays nothing and has their
// Deposit refunded; within 24 hours it's a Late Cancellation, and the Deposit
// is kept as the fee. A plan Job has no Deposit of its own: its fee is the
// Deposit percentage of its own price, charged, and the held Deposit is
// untouched (ADR-0013). Empire
// Cleaning cancelling always refunds it in full.
export type CancellationTerms = {
  by: CancelledBy;
  late: boolean;
  // tax included; 0 when it's free
  feeCents: number;
  // what goes back to the Client's card
  refundCents: number;
  // until when the Client can cancel for free
  freeUntil: string;
};

// POST /api/jobs/mine/:id/cancel: the fee the Client was shown, so one that
// has become late since is refused rather than charged
export type CancelInput = { feeCents: number };

// POST /api/jobs/:id/cancel, by Office Staff
export type OfficeCancelInput = {
  by: CancelledBy;
  // the fee they were shown, as for the Client
  feeCents: number;
  // told to the Client when Empire Cleaning cancels, and dropped when it's
  // the Client's own cancellation
  reason?: string | null;
};

// why a plan clean was cancelled with its plan: it changed, or it ended
export type PlanCancelled = "changed" | "ended";

export type JobCancellation = {
  cancelledAt: string;
  by: CancelledBy;
  // cancelled as its plan changed or ended, not skipped on its own: which,
  // for each reader's words to say (#395); null otherwise
  withPlan: PlanCancelled | null;
  late: boolean;
  // why, as Empire Cleaning typed it
  reason: string | null;
  feeCents: number;
  payment: JobPayment;
};

// POST /api/assignments/mine/:jobId/no-access
export type NoAccessInput = { reason: string };

// the assigned Staff couldn't get in: not Completed, and charged like a Late
// Cancellation
export type JobNoAccess = {
  recordedAt: string;
  recordedBy: { id: string; name: string } | null;
  // what happened, from the Cleaner
  reason: string;
  feeCents: number;
  payment: JobPayment;
};

// ---- Reschedule Requests (#20) ----

// What moving a Job costs, judged when the request is made (ADR-0010): free
// 24 hours or more before it; less than that, a Late Reschedule, free the
// first time one is confirmed for the Job and a Late Cancellation after
// that, which charges the Late Cancellation fee while the Job still moves.
export type RescheduleCost = "free" | "free_late" | "late_cancellation";

export type RescheduleTerms = {
  cost: RescheduleCost;
  // the fee if a Late Cancellation is confirmed (the Deposit, or for a plan
  // Job the Deposit percentage of its own price); 0 otherwise, and 0 when an earlier Late
  // Reschedule has made it due already
  feeCents: number;
  // until when moving is free, by the Clock
  freeUntil: string;
};

// pending until Office Staff confirm it or turn it down, or the Client
// withdraws it; closed unanswered if its Job stopped being booked first,
// Cancelled, Completed or No Access (#242)
export type RescheduleRequestStatus =
  "pending" | "confirmed" | "turned_down" | "withdrawn" | "closed";

export type RescheduleRequestView = {
  id: string;
  status: RescheduleRequestStatus;
  // the Job's time when it was asked, and the new time asked for
  fromStartsAt: string;
  startsAt: string;
  // what it costs, as judged when it was made
  cost: RescheduleCost;
  feeCents: number;
  requestedAt: string;
  // whether the Client asked in the portal, rather than the Office for them
  byClient: boolean;
  answeredAt: string | null;
  // why Office Staff turned it down, told to the Client
  reason: string | null;
};

// the times a Job can be moved to: the days from tomorrow with room for its
// Labour Hours (counting what's held for other requests), each with the
// start times on offer that have a crew free (#62). A day without any is
// left out.
export type RescheduleTimes = { days: DayTimes[] };

// POST /api/jobs/mine/:id/reschedule-request (and the Office's
// /api/jobs/:id/reschedule-request): the new time, and the cost the person
// asking was shown, so one that has become late since is refused rather
// than sent
export type RescheduleInput = LocalDateTime & { cost: RescheduleCost };

// POST /api/jobs/:id/reschedule-request/turn-down
export type TurnDownRescheduleInput = { reason?: string | null };

// POST /api/jobs/:id/move: Office Staff move a booked Job straight to a new
// time, New York (#52)
export type MoveJobInput = LocalDateTime;

// ---- Service Plans (#14) ----

// generating Jobs; On Hold, generating none while one of its Jobs is Unpaid;
// or Ended, for good
export type ServicePlanStatus = "active" | "on_hold" | "ended";

// one of a Service Plan's weekdays in a line: its first clean, whose weekday
// and time every later one repeats (null on a Draft until chosen), and its
// Service
export type PlanDaySummary = { startsAt: string | null; serviceName: string };
// a weekday whose first clean has its time: a Sent Quote's (sending refuses
// one without) or a Service Plan's
export type TimedPlanDay = PlanDaySummary & { startsAt: string };

// a Service Plan in a line: on the Property page, and the Client's home screen
export type ServicePlanSummary = {
  id: string;
  status: ServicePlanStatus;
  recurrence: Recurrence;
  // on its current terms, earliest first
  days: TimedPlanDay[];
  property: Pick<PropertyView, "id" | AddressParts>;
  // its next booked Job, if one is on the Schedule
  nextStartsAt: string | null;
};

// one of a Service Plan's weekdays: its visit, and what each clean on it
// costs, Plan Discount off
export type PlanDayView = {
  // its first clean on the plan's current terms
  startsAt: string;
  serviceName: string;
  crewSize: number;
  labourHours: number;
  // Labour Hours divided by Crew Size
  hoursOnSite: number;
  // before and with tax
  priceCents: number;
  taxCents: number;
  totalCents: number;
};

// A Service Plan as its Client sees it: its terms, what each Job costs, the
// Deposit held for its life, and its booked Jobs still to come, soonest first.
// Jobs come round on each of its weekdays at the time of the first there.
export type ServicePlanView = Omit<ServicePlanSummary, "days"> & {
  days: PlanDayView[];
  // the one Service it's for (ADR-0018), by key, which asking to change it
  // asks for again
  serviceKey: string;
  startedAt: string;
  discountPercent: number;
  // one round: a clean on each weekday, tax included
  roundTotalCents: number;
  addOns: string[];
  // taken at acceptance, and applied to its final Job when it Ends
  depositCents: number;
  // the Service Plan Quote it was accepted from
  quoteId: string;
  // its Jobs that are Unpaid, which keep it On Hold, soonest first, each
  // with what puts it right
  unpaid: {
    jobId: string;
    startsAt: string;
    owedCents: number;
    kind: UnpaidKind;
  }[];
  // and its Unpaid Bills: those with any of its Jobs on them, which keep it
  // On Hold too (ADR-0016), oldest first
  unpaidBills: {
    billId: string;
    number: string;
    totalCents: number;
    kind: UnpaidKind;
  }[];
  // how its Client pays the weekly Bill its cleans go on (ADR-0016), or null
  // while each clean is charged when it's done
  weeklyBill: BillPayment | null;
  // what Ending it would do now; null once it has Ended
  endTerms: EndPlanTerms | null;
  endedAt: string | null;
  upcoming: ClientUpcomingJob[];
};

// What Ending a Service Plan does, by the Clock: its booked Jobs more than
// 24 hours out are cancelled free, those within 24 hours go ahead, and its
// Deposit goes towards its final Job, which is the last that goes ahead or
// has happened (a fee counting). Whatever of the Deposit that Job doesn't
// need is refunded.
export type EndPlanTerms = {
  // when each Job cancelled starts
  cancelled: string[];
  goingAhead: string[];
  depositCents: number;
  // it comes off the price of a Job going ahead; goes towards what a Job
  // that has happened owes; or, with nothing owed, is refunded
  deposit: "comes_off" | "goes_towards" | "refunded";
  // with its status as it will be once the plan has Ended
  finalJob: { id: string; startsAt: string; status: JobStatus };
};

// a date the plan came round with no room on the Schedule: nothing was
// booked, and the Office books it at another time or skips it
export type UnplacedVisit = { id: string; dueOn: IsoDate; since: string };

// a Service Plan for the Office: with its Client, every Job it has booked,
// soonest first, and its visits waiting to be booked
export type OfficeServicePlan = Omit<ServicePlanView, "upcoming"> & {
  client: ClientName;
  jobs: ScheduledJob[];
  unplaced: UnplacedVisit[];
};

// POST /api/service-plans/:id/visits/:visitId/book: the time, New York, the
// Office books an unplaced visit at
export type BookVisitInput = LocalDateTime;

// ---- Weekly Bills (#81, ADR-0016) ----

// how a Client billed weekly pays each Bill: charged to their saved Payment
// Method when it's made, or paid by them on its page by its due date
export type BillPayment = "automatic" | "on_page";

// a Client's weekly billing, for the Office. Only a commercial Client can be
// switched to it; how they pay and their terms stay set while it's off.
export type ClientBilling = {
  // the Monday of the week it was switched on, or null while it's off
  weeklyFrom: IsoDate | null;
  canBillWeekly: boolean;
  payment: BillPayment;
  // days from a Bill being made to its due date, when paid on its page
  termsDays: number;
  // where Bills and receipts go instead of the Client's own email
  billingEmail: string | null;
};

// PUT /api/clients/:id/billing
export type ClientBillingInput = {
  weekly: boolean;
  payment: BillPayment;
  termsDays: number;
  billingEmail: string | null;
};

// what settling one Job on its own moved, once weekly billing no longer
// takes it
export type SettledJobView = {
  jobId: string;
  // "Deep Clean at 41-12 Austin St, 4B, Forest Hills, 11375, Wednesday,
  // January 7 at 9:00 AM"
  label: string;
  chargedCents: number;
  refundedCents: number;
  // what its failed Charge left owing: it's Unpaid
  unpaidCents: number | null;
};

// the reply to PUT /api/clients/:id/billing: the Client, and what switching
// weekly billing off charged, refunded or left Unpaid, per Job
export type ClientBillingSaved = {
  client: OfficeClientView;
  settled: SettledJobView[];
};

// due until paid, or voided by Office Staff
export type BillStatus = "due" | "paid" | "void";

// how a paid Bill was paid: its automatic Charge, on its page, a payment
// Office Staff recorded, or nothing to pay
export type BillPaidVia = "charge" | "page" | "outside" | "nothing_due";

// one thing a Bill charges or credits, tax included; a Job's lines link to
// it, an earlier Bill's credit has no Job
export type BillLineView = {
  jobId: string | null;
  label: string;
  amountCents: number;
  taxCents: number;
};

export type BillSummary = {
  id: string;
  // "EC-000123"
  number: string;
  client: ClientName;
  // Monday to Sunday, New York
  weekStart: IsoDate;
  weekEnd: IsoDate;
  madeAt: string;
  payment: BillPayment;
  dueOn: IsoDate;
  status: BillStatus;
  // tax included; below 0 it's a credit on the next Bill
  totalCents: number;
  taxCents: number;
  // why it's Unpaid: its automatic Charge failed, or it's late, and it
  // hasn't been paid since; or, "waiting", a payment going through, from
  // `since`, nothing to do but wait (ADR-0022)
  unpaid: Unpaid | null;
  // the Client paying it on its page, as its pages tell it (#534): their
  // bank asking them to approve it, which holds the Bill `until`
  // (ADR-0022's one rule); or their last payment, which didn't go through
  // `at`, and why (a clause, as Unpaid's, or null), or which they never
  // approved with their bank, so it took nothing; null when none
  paying: BillPaying | null;
  paidAt: string | null;
  paidVia: BillPaidVia | null;
  // what's back of what it took, the Refunds not failed (ADR-0038): of a
  // paid Bill's payment, the Office's, a clean's or Stripe's dashboard's,
  // never another Bill's credit taken from it; of a credit, what was
  // refunded of it. Nothing stores "refunded": refundedAll reads this
  billRefundedCents: number;
  // what's owed back of it again: refunds made, then failed, so the Office
  // gives the money back another way (#534's UX review U1). The Office's
  refundOwedCents: number;
};

// whether all of what a Bill took, or all of its credit, is back, so it
// reads Refunded, not Paid (option A, #534): worked out from its refunds,
// never stored
export const refundedAll = (
  bill: Pick<BillSummary, "status" | "totalCents" | "billRefundedCents">,
) =>
  bill.status !== "void" &&
  bill.billRefundedCents > 0 &&
  bill.billRefundedCents >= Math.abs(bill.totalCents);

// what's left of a clean's share on a Bill, as the Client's receipt shows
// it: none once the Bill is given back whole, which gave back this clean's
// share too (#534's review F29). The Office's Job page shows leftCents as
// it is, beside the Bill's Refunded badge
export const shareLeft = (
  bill: Pick<BillSummary, "status" | "totalCents" | "billRefundedCents"> & {
    leftCents: number;
  },
) => (refundedAll(bill) ? 0 : bill.leftCents);

// why the payment service turned a refund down at once, by its reason, as
// the Office reads it on the Bill's row and in the dialog, with what to do
// about it there (#534's design review U9); none for a reason we don't
// know. `why` is past, as the row keeps it after the reason is gone (#534's
// UX review U4); `again`, whether pressing again can work, so the dialog
// greys its button when it can't (U5); `who`, the Client's first name, as
// the rest of the Bill's page names them (U12). A disputed payment can't be
// refunded while the dispute is open, and Stripe holds what was disputed
// until the bank decides: accepting the dispute gives all of that back,
// and answering it is where giving back less is said
// (https://docs.stripe.com/disputes/how-disputes-work, checked 2026-12-01;
// U6). Office words, English (ADR-0025)
export const refundRefusals: Record<
  string,
  {
    why: (who: string) => string;
    next: (who: string) => string;
    again: boolean;
  }
> = {
  charge_disputed: {
    why: (who) => `${who} had disputed the payment with their bank`,
    next: (who) =>
      `Stripe holds what ${who} disputed until the bank decides. To give all of it back, accept the dispute in Stripe. To give back less, answer the dispute there and say so.`,
    again: false,
  },
  amount_too_large: {
    why: () => "it was more than was left on the payment",
    next: () => "Check the bill's refunds and try a smaller amount.",
    again: true,
  },
  balance_insufficient: {
    why: () => "the Stripe balance was too low",
    next: () => "Add to it in Stripe, then try again.",
    again: true,
  },
};

// money a Bill's page shows going back, oldest first (ADR-0038): from its
// payment ("refund"), another Bill's credit taken from its payment
// ("credit", from bill `creditFrom`), a credit Bill's own credit
// ("credit", `creditFrom` null), or a second payment on it, given back as
// paid twice ("paidAgain", the Office's alone). Made; going through; failed
// after it was made, so owed to the Client again; or turned down at once by
// Stripe, so nothing moved (`reason`, Stripe's code). A Client sees only
// the made ones (ADR-0023). `card`: where it went, null when the payment
// recorded none
export type BillRefund = {
  kind: "refund" | "credit" | "paidAgain";
  cents: number;
  at: string;
  card: Card | null;
  creditFrom: string | null;
  state: "made" | "going" | "failed" | "refused";
  reason: string | null;
  // whether it's owed to the Client again, so the Office gives it back
  // another way: the rule refundOwedCents adds up (#534's review F24, F28)
  owed: boolean;
};

export type BillPaying =
  | { status: "approving"; until: string }
  | { status: "failed"; at: string; why: string | null }
  | { status: "notApproved"; at: string };

// the Client's latest Deposit payment on a Quote, as its pages and the
// Office's tell it (#534), in the words a Bill's payment has where they
// mean the same (BillPaying): going through, which may still take it, so
// nothing is asked of them and nothing else that moves money on the Quote
// starts (ADR-0022); their bank asking them to approve it, till `until`;
// the latest that didn't go through, or that they never approved (past
// its wait too), while the offer it was for is open; or given back, as it
// couldn't be booked (`at`, and why). Which option it's for, by key (a
// one-off Quote's Service, a Service Plan Quote's weekday), and how much.
// Null when there's none, once it's Accepted, or once a newer offer is Sent
// over one that didn't go through.
export type DepositPaying = (
  | { status: "goingThrough" }
  | BillPaying
  | { status: "refunded"; at: string; why: DepositRefundedWhy }
) & { serviceKey: string; depositCents: number };

export type BillView = BillSummary & {
  lines: BillLineView[];
  // where its cleans were, when all at one home and it's worth saying: to
  // the Office, and to a Client with more than one home; null when its
  // rows each say theirs, or there's only the one (#534's UX review U8)
  home: string | null;
  // Office Staff's note on a payment made another way
  paymentNote: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  // whether the Client can pay it on its page now: due, owing something,
  // and no payment going through, which may still take it or we try again
  // ourselves (#533); one their bank asks them to approve they may start
  // over, as that calls it off (#534)
  payable: boolean;
  // whether Office Staff can cancel it or record a payment made another way
  // now: due, and no payment on it may still take the money, going through
  // or the Client's bank asking them to approve it (ADR-0022's one rule;
  // paymentNotDone and clientPayingBill say why not)
  canCancelOrRecord: boolean;
  // the Client's Service Plans with Jobs on it, oldest first: each On Hold
  // while it's Unpaid (ADR-0016), unless Ended
  plans: Pick<ServicePlanSummary, "id" | "status" | "property">[];
  refunds: BillRefund[];
  // the Office's Refund this bill: how much is left to give back to the
  // card it was paid with, and why it can't be now (whyNoRefund's words),
  // or null; null altogether when there's nothing to offer (not paid by
  // card, or all of it back). Null to a Client
  refund: {
    leftCents: number;
    card: Card | null;
    // what holds it, if anything, and why in the Office's words: a refund
    // on it going through, a payment on it going through, or a refund to
    // its card that didn't go through, which the server won't refund again
    held: "refunding" | "paying" | "failed" | null;
    why: string | null;
  } | null;
};

// what the refunds on a Bill still going through come to, as its page's
// alert says; a second payment given back on its own isn't one of them
export const goingOf = (bill: Pick<BillView, "refunds">) =>
  bill.refunds
    .filter((r) => r.kind !== "paidAgain" && r.state === "going")
    .reduce((sum, r) => sum + r.cents, 0);

// POST /api/bills/mine/:id/payment: what the Client entered in the payment
// form (/api/payment-methods/form), a card, as its token; nothing is saved
// for later. None, their saved card, as when their bank wants them to
// approve it (#534 Q7)
export type PayBillInput = { token?: string };

// what paying a Bill on its page came to: the Bill as it now stands (paid,
// or its payment pending), or waiting on their
// bank's approval (e.g. 3D Secure) in the browser with `secret`, then POST
// .../payment/finish
export type BillPayOutcome =
  | { status: "done"; bill: BillView }
  | { status: "needs_approval"; secret: string };

// POST /api/jobs/mine/:id/balance/retry: what paying a Job's Balance on its
// page came to, with their saved card: the Job as it now stands, or waiting
// on their bank's approval in the browser with `secret`, then POST
// .../balance/finish (#534 Q7)
export type JobPayOutcome =
  | { status: "done"; job: ClientJobDetail }
  | { status: "needs_approval"; secret: string };

// POST /api/bills/mine/:id/payment/finish, or /api/jobs/mine/:id/balance/
// finish, once the Client's bank approved it in the browser, or didn't
// (refused, or the Client closed it): one not approved is called off, so
// nothing is taken
export type FinishPaymentInput = { approved: boolean };

// POST /api/bills/:id/void
export type VoidBillInput = { reason: string };

// POST /api/bills/:id/refund: how much to give back, and what the dialog
// showed as left, so a press sent twice, or one over a refund made
// meanwhile, is refused (#534 critical review C2)
export type RefundBillInput = { cents: number; leftCents: number };

// what Refund this bill came to: made, or going through, its reply lost,
// which the Clock finishes (C1); the Bill as it now stands
export type RefundBillOutcome = {
  status: "made" | "going";
  bill: BillView;
};

// POST /api/bills/:id/outside-payment: a cheque or bank transfer
export type OutsidePaymentInput = { note: string };

// ---- The business ----

// the facts the landing site and every email's footer share
export const business = {
  name: "Empire Cleaning & Pro Services Inc",
  url: "https://www.empirecleaningandpro.com/",
  // the url as printed, e.g. in an email's footer
  site: "empirecleaningandpro.com",
  phone: {
    display: "(646) 320-9076",
    href: "tel:+16463209076",
    e164: "+1-646-320-9076",
  },
  email: {
    address: "empirecleaningproservices@gmail.com",
    href: "mailto:empirecleaningproservices@gmail.com",
  },
  // the area served, in one phrase in each language: wherever the landing
  // site says where we clean (Why Empire's card links each place in it to
  // its page; the footer says it only as those links) and every email's
  // foot, "Long Island" kept on one line. The Spanish is a draft the owner
  // checks (#206)
  area: {
    en: "Queens, Brooklyn, Manhattan and Long\u00a0Island",
    es: "Queens, Brooklyn, Manhattan y Long\u00a0Island",
  },
} as const;

// the landing site's home page in each language (ADR-0025): every other
// page's address is under it (packages/landing/src/routes.ts)
export const landingHome = catalog({ en: "/", es: "/es/" });

// the landing site's policies (#462), by name as every link to one says
// it, and the address it has under each language's home page. The
// landing site's footer and the web app's sign-in page link both
export const legalPages = catalog({
  en: {
    privacy: { name: "Privacy policy", slug: "privacy" },
    terms: { name: "Terms of service", slug: "terms" },
  },
  es: {
    privacy: { name: "Política de privacidad", slug: "privacidad" },
    terms: { name: "Términos del servicio", slug: "terminos" },
  },
});
export type LegalKey = keyof (typeof legalPages)["en"];
export const LEGAL_KEYS: LegalKey[] = ["privacy", "terms"];

// "/es/privacidad/"
export const legalPathOf = (key: LegalKey, lang: Language) =>
  `${landingHome[lang]}${legalPages[lang][key].slug}/`;

// the languages people read the product in, and catalogs of words in each
// (ADR-0025)
export * from "./language.ts";

// dates, times, money, numbers, lists and plurals as a person reads them,
// in either language
export * from "./format.ts";

// the Suggested Price, worked out the same on the server and on screen
export * from "./suggested-price.ts";

// the Deposit accepting a Quote takes, booked by the server and told on the
// Office's page alike
export * from "./deposit.ts";

// the Schedule's room, asked the same on the server and on screen (the
// Schedule's drag), and who's free, worked out over the same spans of time
export * from "./schedule-rules.ts";

// New York's days and times, and how long a minute, hour and day are
export * from "./days.ts";

// what may leave for Sentry and the logs, the same on the server and in the
// browser (ADR-0007)
export * from "./scrub.ts";

// what the server and the screens both say, written once (docs/ux-words.md, Words)
export * from "./messages/index.ts";
