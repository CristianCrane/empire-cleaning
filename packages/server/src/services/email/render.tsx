import type { Language } from "@empire-cleaning/models";
import { render } from "react-email";
import { greetingText, type Block, type Email, type Row } from "./blocks.ts";
import { EmailLayout, footerLine } from "./layout.tsx";

const lines = (rows: Row[]) =>
  rows.map((row) => `${row.label}: ${row.value}`).join("\n");

const textOf = (block: Block, lang: Language) => {
  switch (block.kind) {
    case "greeting":
      return greetingText(lang, block.name);
    case "paragraph":
      return block.text;
    case "details":
      return lines(block.rows);
    case "amounts":
      return lines([...block.rows, block.total]);
    // a phone number's button says the number: its tel: link is no page
    // to open (#534 part 2b's design review U4)
    case "button":
      return block.href.startsWith("tel:") ? block.label : block.href;
  }
};

// the text part: one paragraph per block, a page's button as its raw URL, and the
// footer after the usual "-- " signature line
const emailText = (email: Email) =>
  [
    ...email.blocks.map((block) => textOf(block, email.lang)),
    `-- \n${footerLine(email.lang)}`,
  ].join("\n\n");

// logoUrl: where the logo PNG is served (logoUrlOn the landing site)
export const renderEmail = async (email: Email, logoUrl: string) => ({
  subject: email.subject,
  html: await render(<EmailLayout email={email} logoUrl={logoUrl} />),
  text: emailText(email),
});
