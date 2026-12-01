// Run from MES with Playwright and Chromium installed: node tests/e2e/grid-ime.mjs
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const require = createRequire(import.meta.url);
const {chromium} = require("playwright");
const portal = new URL("../../apps/portal/", import.meta.url);
const {build} = createRequire(new URL("package.json", portal))("esbuild");
const fixture = await build({
  stdin: {
    contents: `
      import {createRoot} from "react-dom/client";
      import {Grid} from "./src/components/table/Grid";
      const rows = Array.from({length: 150}, (_, i) =>
        <tr key={i}><td>{"表 " + (i + 1)}</td></tr>);
      const result = document.getElementById("submissions");
      createRoot(document.getElementById("root")).render(
        <form onSubmit={event => {event.preventDefault(); result.value++;}}>
          <Grid headers={["Name"]} caption="Meters">{rows}</Grid>
          <button type="submit">Save document</button>
        </form>);
    `,
    resolveDir: fileURLToPath(portal), loader: "tsx",
  },
  bundle: true, write: false, jsx: "automatic", loader: {".css": "empty"},
  define: {"process.env.NODE_ENV": '"production"'},
});

const browser = await chromium.launch({headless: true, channel: process.env.MES_BROWSER_CHANNEL});
try {
  const page = await browser.newPage();
  await page.setContent('<div id="root"></div><output id="submissions">0</output>');
  await page.addScriptTag({content: fixture.outputFiles[0].text});
  const jump = page.locator(".grid-page-jump input");
  const searches = page.getByRole("searchbox");
  const firstRow = page.locator("tbody td").first();
  await page.locator(".mes-grid-tools button").first().click();
  const submits = () => page.locator("#submissions").textContent();

  // Real browser input exercises implicit form submission, unlike dispatchEvent().
  const cdp = await page.context().newCDPSession(page);
  async function confirmingEnter(input, text, afterCompositionEnd) {
    await input.fill("");
    await input.evaluate(el => el.addEventListener("keydown", event => {
      window.confirmingKey = event;
    }, {once: true}));
    await cdp.send("Input.imeSetComposition", {text, selectionStart: text.length, selectionEnd: text.length});
    if (afterCompositionEnd) await cdp.send("Input.insertText", {text});
    const keyCode = afterCompositionEnd ? 229 : 13;
    const key = {key: "Enter", code: "Enter", windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode};
    await cdp.send("Input.dispatchKeyEvent", {...key, type: "keyDown", text: "\r", unmodifiedText: "\r"});
    await cdp.send("Input.dispatchKeyEvent", {...key, type: "keyUp"});
    if (!afterCompositionEnd) await cdp.send("Input.insertText", {text});
    const event = await page.evaluate(() => {
      const e = window.confirmingKey;
      return {prevented: e.defaultPrevented, code: e.keyCode, composing: e.isComposing, trusted: e.isTrusted};
    });
    assert.equal(event.trusted, true);
    assert.equal(event.code, keyCode);
    assert.equal(event.composing, !afterCompositionEnd);
    return event;
  }

  const observations = [];
  for (const [control, input] of [["search", searches.nth(0)], ["filter", searches.nth(1)], ["page", jump]]) {
    for (const ended of [false, true]) {
      const text = control === "page" ? "3" : "表";
      const event = await confirmingEnter(input, text, ended);
      observations.push({control, ...event, text: await input.inputValue(), firstRow: await firstRow.textContent(), submits: await submits()});
      if (control === "page") {
        // Reset even when testing an implementation that jumped prematurely.
        await jump.fill("1");
        await jump.press("Enter");
      } else {
        await input.fill("149");
        await input.press("Enter");
        assert.equal(await firstRow.textContent(), "表 149");
        assert.equal(await submits(), "0", "plain search/filter Enter submitted the containing form");
        await input.fill("");
      }
    }
  }
  console.log(JSON.stringify({confirmingEnter: observations}));
  for (const o of observations) {
    assert.equal(o.prevented, false, o.control + " cancelled IME Enter " + o.code);
    assert.equal(o.text, o.control === "page" ? "3" : "表", o.control + " lost the composition result");
    assert.equal(o.firstRow, "表 1", o.control + " moved the page on IME Enter " + o.code);
    assert.equal(o.submits, "0", o.control + " submitted the containing form");
  }
  await jump.fill("3");
  await jump.press("Enter");
  assert.equal(await firstRow.textContent(), "表 51");
  assert.equal(await submits(), "0");
  await page.getByRole("button", {name: "Save document"}).click();
  assert.equal(await submits(), "1", "the containing form must still submit on its own button");
  console.log("PASS Grid composition Enter, ordinary search/filter Enter, page jump and document Save");
} finally {
  await browser.close();
}
