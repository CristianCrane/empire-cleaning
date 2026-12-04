// The Deposit accepting an offer takes, as the server books it and the
// Office's page tells it: the offer's own, and none when it only changes the
// Client's cleaning plan, as their plan's Deposit was taken when it began
// (#534 review F10)
export const depositOnAccepting = (
  depositCents: number,
  changesPlan: boolean,
): number => (changesPlan ? 0 : depositCents);

// what a quote option still charges after its Deposit, when the clean is
// done or on its weekly Bill, as the Client's Quote and the booking email
// say
export const restAfterDeposit = (option: {
  totalCents: number;
  depositCents: number;
}) => option.totalCents - option.depositCents;
