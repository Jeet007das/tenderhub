# UI agent: Playwright MCP in your own Chrome tab

When you chat with the UI agent, **Playwright MCP** carries out the steps in the Chrome tab you are chatting in. It
moves the page, types into fields, picks options and clicks buttons while you watch. The chat shows each Playwright
action with a **Playwright** badge.

Playwright MCP runs with the rest of TenderHub (`./dev.sh`, port 8931). It reaches your Chrome through Microsoft's
**Playwright Extension**.

## One-time setup

1. **Install the Playwright Extension** in the Chrome profile you use for TenderHub:
   [Chrome Web Store → Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm).
   Chrome, Edge and Chromium work. Playwright MCP looks for it in Chrome's **Default** profile. For another profile,
   add `PLAYWRIGHT_MCP_PROFILE_DIR_NAME="Profile 1"` (the profile's folder name) to `tools/playwright-mcp/.env`.
2. **Add the extension token** (recommended, see [Token mode](#token-mode)). Without it, you allow each connection on
   the extension's connect page.
3. **Start TenderHub** with `./dev.sh`. The first run installs Playwright MCP into `tools/playwright-mcp`, and the
   `playwright` process starts it: `--extension --port 8931 --session-name "TenderHub agent"`.
4. **Sign out of TenderHub and sign in again** once. Administrators now have the agent (permission `ai.ui_agent`), and
   the new permission arrives with a fresh sign-in. The feature **AI UI agent** must be on (Admin → Features).

Until a command needs the browser, the extension's *Manage clients* page says "No clients are connected". That is
expected: Playwright MCP connects at the agent's first browser step, not when it starts.

## Token mode

The extension's *Manage clients* page shows a token. With it, Playwright MCP connects without the connect page. It
lives in `tools/playwright-mcp/.env`, which git ignores and only your user can read:

```
PLAYWRIGHT_MCP_EXTENSION_TOKEN=<copied from the extension's Manage clients page>
PLAYWRIGHT_MCP_RESUME_SESSION=1
PLAYWRIGHT_MCP_BACKGROUND=1
```

The `playwright` process loads it (`node --env-file-if-exists=.env`). `RESUME_SESSION` picks up the agent's tab group
again after a restart; `BACKGROUND` keeps Playwright from switching tabs or focusing windows.

**The first command:**

1. Send a command, for example *open my tenders*.
2. Playwright connects without asking. Chrome gets a tab group **TenderHub agent** with one blank tab, opened in the
   background.
3. This time the page carries out the steps itself, and the chat says why: your tab isn't in the group yet.
4. **Drag your TenderHub tab into the *TenderHub agent* group** (or right-click the tab, then *Add tab to group*, then
   *TenderHub agent*). You can close the blank tab.
5. Send the command again. Playwright drives your tab.

After `./dev.sh` restarts, the group turns gray. The next command picks it up again with your tab still in it, so
there's nothing to drag. Keep only one gray group called *TenderHub agent*: with two, Playwright can't tell which is
its own and starts a new one.

**Rotate the token** (do this if it was ever shared, for example pasted into a chat): in the extension's *Manage
clients* page, click **Rotate token**, copy the new line, replace the `PLAYWRIGHT_MCP_EXTENSION_TOKEN=` line in
`tools/playwright-mcp/.env`, and restart `./dev.sh`. The old token stops working at once.

**Go back to approving each connection:** delete `tools/playwright-mcp/.env` and restart `./dev.sh`.

## Without a token

1. Send a command, for example *open my tenders*.
2. Chrome opens the Playwright Extension's **connect page**.
3. Choose **the TenderHub tab you are chatting in** and allow the connection within about 30 seconds (Playwright MCP's
   `--cdp-timeout`).
4. Go back to that tab. The agent goes on: the page moves, and the chat logs the Playwright actions.

The connection stays open for the next commands. You are asked again only after Playwright MCP or the AI service
restarts.

In both modes, when Playwright can't reach your tab, the page carries out the steps itself (in-page app actions) and
the chat says why. Nothing is lost: the same steps run, with the same approvals.

## What Playwright does

| Step | How |
|---|---|
| Open a page | TenderHub's own router, called through `browser_evaluate`. There is no reload, so the chat keeps streaming |
| Fill a form | `browser_fill_form` types text, numbers and dates. Clicks open a select or combobox and pick the option, flip a switch or choose a radio card. Clicks on the stepper move between wizard steps |
| Press a button | `browser_click` on the real button; the page runs its action and reports the result |
| Check | The form's own values and validation after each step |

If Playwright can't reach one control, that field is set through the form's own API and the chat names it. A button
that isn't on screen runs the page's action.

## Safety

- Publish, submit, award, delete, cancel and feature changes still wait for your **Approve**. Messages to other people
  stay blocked.
- The AI service lets the agent use only these tools: `browser_tabs` (list and select), `browser_evaluate`,
  `browser_click`, `browser_type`, `browser_fill_form`, `browser_press_key`, `browser_select_option`,
  `browser_wait_for`, `browser_find`, `browser_snapshot` and `browser_hover`. It refuses `browser_navigate` to other
  sites, script runners, file uploads, and opening or closing tabs.
- The agent acts only in a tab whose TenderHub page reports this chat's tab id, on TenderHub's own origins
  (`UI_AGENT_ALLOWED_ORIGINS`).
- Changes are recorded in the audit log as made *via UI agent*, with the run id, like before.
- The token skips your approval. Any program on this Mac that talks to Playwright MCP (127.0.0.1:8931) could use the
  tabs in the *TenderHub agent* group. Web pages can't: the server accepts only requests addressed to localhost. Keep
  the port local, and keep only TenderHub tabs in the group.
- The token is never logged. The AI service also blanks any `token=` it finds in a Playwright error before logging it.

## Settings (`backend/.env`, all optional)

| Setting | Default | Meaning |
|---|---|---|
| `UI_AGENT_EXECUTOR` | `playwright` | `app`: never use Playwright; the page always carries out the steps |
| `UI_AGENT_PLAYWRIGHT_URL` | `http://127.0.0.1:8931/mcp` | The Playwright MCP server |
| `UI_AGENT_BROWSER_CONNECT_SECONDS` | `90` | The longest the AI service waits for the first browser call. Playwright MCP gives up sooner, after about 30 s |
| `UI_AGENT_BROWSER_GROUP` | `TenderHub agent` | The tab group named in the chat's hints. Keep it equal to the Procfile's `--session-name` |

Playwright MCP's own settings (token, profile, resume) go in `tools/playwright-mcp/.env`, not `backend/.env`.

## Troubleshooting

| You see | Do this |
|---|---|
| "… can't find the Playwright Extension in this Chrome profile …" | Install the extension in the profile you use for TenderHub. If that isn't Chrome's *Default* profile, set `PLAYWRIGHT_MCP_PROFILE_DIR_NAME` (see setup) |
| "Playwright MCP couldn't connect to Chrome …" | Check that the `playwright` process is running (`./dev.sh` output, and the AI service log line `browser unavailable (…)`). Without a token, allow the connection on the connect page. With one, see the next row |
| The connect page says *Invalid token provided* | The token was rotated. Copy the current one into `tools/playwright-mcp/.env` and restart `./dev.sh` |
| "… this tab isn't one it may control …" | Drag this TenderHub tab into the *TenderHub agent* tab group (or right-click it, then *Add tab to group*), then ask again |
| The tab becomes unavailable to Playwright | Chrome can't control a page that another extension injects a frame into. Set that extension's site access to *On click*, or use a profile without it |
| `Port 8931 is already in use` | Another Playwright MCP is running. Stop it, or set `UI_AGENT_PLAYWRIGHT_URL` to that server |

## Testing without the extension

Playwright MCP can also attach to a Chromium started with `--remote-debugging-port`:

```
node tools/playwright-mcp/node_modules/@playwright/mcp/cli.js --cdp-endpoint http://127.0.0.1:9333 --port 8932
UI_AGENT_PLAYWRIGHT_URL=http://127.0.0.1:8932/mcp ./dev.sh
```

The live test of 24 December used this setup: a script signed in and chatted in a tab of that Chromium, and the agent
found that tab and drove it.
