// The repo's own lint rules, one oxlint JS plugin (`empire/…`), registered
// in .oxlintrc.json's jsPlugins; each rule is in its own file
// (packages/lint/README.md)

import moneyMaths from "./money-maths.ts";
import reportUnexpected from "./report-unexpected.ts";
import screenLayout from "./screen-layout.ts";
import wordsFromCatalog from "./words-from-catalog.ts";

export default {
  meta: { name: "empire" },
  rules: {
    "money-maths": moneyMaths,
    "report-unexpected": reportUnexpected,
    "screen-layout": screenLayout,
    "words-from-catalog": wordsFromCatalog,
  },
};
