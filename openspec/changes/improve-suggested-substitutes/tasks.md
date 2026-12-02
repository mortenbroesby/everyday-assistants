## 1. Shopper journey

- [x] 1.1 Reproduce and correct the recorded oat-drink query and candidate failure.
- [x] 1.2 Preserve supported affirmative dietary qualifiers across normalization and suggestions, including compound and negative cases.
- [x] 1.3 Select a suggested alternative in the rendered card and read back the original draft and quantities.
- [x] 1.4 Verify focused regressions, combined smoke, and repository gates. Record the native acceptance boundary.

## Repository acceptance

On base `0780dc2`, the reported product-name case first returned the broad query `Drikkeprodukter`. With the correction it used `havredrik`, offered the cross-category oat drink, and excluded dairy, confectionery and a coffee mentioning oat drink as an ingredient. Positive, missing, negated and combined label cases exercise normalization through the review service. Explicit search retains provider order.

The four focused suites passed 125 tests. The combined local smoke exercised the provider adapter, HTTP MCP and the built widget in Chrome. The shopper increased the selected oat drink to two units, opened the suggested options, chose another oat drink and reopened the same draft with two units of the replacement and one unchanged milk. The fixture reported zero forbidden operations. Installed ChatGPT rendering, live catalogue relevance and historical inline timeout diagnosis remain open under #241 and #326.
