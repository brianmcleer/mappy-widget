# Esri's developer guidance, and how Mappy meets it

Esri publishes guidance for building with the ArcGIS Maps SDK for JavaScript, Calcite and ArcGIS
authentication as a set of developer agent skills
([Esri/esri-developer-agent-skills](https://github.com/Esri/esri-developer-agent-skills), plugin
version 1.0.0). This page goes down that guidance and says what Mappy does about each point.
"Checked" means it was read in the source or covered by a test; "in an app" means it was seen
working in a running Experience Builder app.

## ArcGIS Maps SDK for JavaScript

| Esri's guidance | What Mappy does | How it was checked |
| --- | --- | --- |
| Use components, not the deprecated Core API widgets (deprecated as of SDK 5.0) | Uses no `esri/widgets` at all. His interface is his own, inside Experience Builder's widget frame. | Checked: no import of `esri/widgets` in `src` |
| Pass an `AbortSignal`, and cancel old work before starting new work | Every layer query made while a question is being answered carries that question's signal. A new question that arrives before the last one finished cancels it, and closing the widget cancels whatever is running. A cancelled request is not mistaken for a layer that refuses to count. | `runtime/sturdy.ts`; test in `tests/sturdy.cjs` |
| Build `where` clauses safely, never by pasting in what someone typed | A value is only ever placed inside quoted text with its quotes doubled, `%` and `_` are taken out of words used with `LIKE`, numbers are checked to be numbers, and field names must be plain names. A test types quotes, `OR 1=1`, `--` and `DROP` into every kind of question and checks that none of it leaves its quotes. | Checked at all 16 places a value enters a query; test in `tests/real-map.cjs` |
| `createQuery()` already carries the layer's `definitionExpression` | Queries start from `createQuery()`, and his own conditions are added with `AND` around it, so a layer's filter is never dropped. | Checked |
| Decide the display field, do not assume one: popup title, then the table's first column, then a labeling field, then `displayField`, then the object id | That order exactly (`runtime/label.ts`), with one more step: a number chosen for a popup title gives way to words chosen for the labels. Lists, search results and "closest" answers all use it. | Tests in `tests/real-map.cjs`; the need for it was seen on real services whose display field was a street number, an id, or a field the service left out |
| Query by a field's name and show its alias | Always. Aliases are for reading; names go in the query. | Checked |
| A layer saved not visible still loads and queries, and draws nothing | He says a layer is off, searches layers that are off, and turns on the one that had the answer. | In an app |
| Use geometry operators for calculations, not for getting features | Features come from layer queries. The projection operator is used for coordinates; sizes and lengths are worked out from the shapes that were fetched. | Checked |
| Import from modules, not the deprecated `__esri` types | Modules are loaded through Experience Builder's own loader; no `__esri` types in the widget's code. | Checked |
| Localization: translated strings, right to left, numbers and dates by locale | Interface strings in 39 languages; numbers and dates are written through the browser's locale. Right-to-left layout of the chat has not been tested. | Checked, except right to left |
| Accessibility: keyboard, focus, assistive technology, reduced motion, contrast, language | See [accessibility.md](accessibility.md). Motion stops under reduced motion; every control has a name; answers are announced. | Checked |
| Read item and layer details from the loaded app, not from titles or source | He reads fields, code lists, filters and visibility from the loaded layers each time, and the deep scan reads the web maps and items in the builder. | In an app |
| Run the app and test real workflows; a running server alone proves nothing | Each release is asked several hundred questions against real public map services and in a running app, and what is found becomes a test on a made-up town. | `tests/real-map.cjs`, `tools/ask-rest.cjs` |

## Authentication

| Esri's guidance | What Mappy does |
| --- | --- |
| Never put app secrets in browser code; treat anything sent to the browser as exposed | The AI helper's key lives only on the server (see [claude.md](claude.md)); the widget never holds it. |
| For keys used in the browser: least privilege, restricted to the app's address | The only places a key can be saved in the app say so in the settings, in a warning beside the box: a server header value, and the US Census key (used only in the builder, when facts are built). |
| Use the signed-in person's identity when access must reflect it | Layer queries run as the person signed in to the app, so they see only what the portal lets them see. A GIS server connection can use the same sign-in, sent in a header, never in the address unless the builder turns that on. |
| Do not make protected content public as a workaround | He adds no sharing and stores no data outside the browser. |

## Calcite Design System

Mappy is an Experience Builder widget, so his settings use Experience Builder's own components
(`jimu-ui`), which follow the app's theme. His chat is a small custom interface, because nothing in
Calcite is a folded-map character. What carries over from Calcite's guidance is covered in
[accessibility.md](accessibility.md): accessible names on every control, visible focus, and the same
rules passing in light, dark and high-contrast colors. His chat keeps its own colors; it does not
take them from the app's theme.

## Not checked here

- Whether Experience Builder 1.22's copy of the SDK includes the `@arcgis/core/core/sql.js` helpers
  (`sqlLiteral`, `sqlAnd`) that Esri now recommends for building `where` clauses. Mappy does the same
  job with his own tested code, which also works on older Experience Builder versions. If the helpers
  are there, switching to them is a small change in one place.
- Esri's documentation server (`https://developers-mcp.arcgis.com/mcp`) could not be reached from
  where this check was run, so the points above come from the skills themselves and the public
  documentation pages they link to.
