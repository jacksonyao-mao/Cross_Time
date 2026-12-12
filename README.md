# CrossTime

**WOC 224 · AI for Intercultural Communication** · Sihan Yao and Jiale Yang

[Open the Writing Desk](https://crosstime-woc224.jacksonmaomao.chatgpt.site/) · [Try the Rivergate demo](https://crosstime-woc224.jacksonmaomao.chatgpt.site/?demo=live)

CrossTime helps international students write to professors, research supervisors and university offices across time zones. Choose a contact, paste an email or describe your request, then review the greeting, time and relevant correspondence before generating a draft. Visitors can use the hosted app without a GitHub account, installation or personal API key.

## Try three scenarios

| Example | What to check |
| --- | --- |
| [Reply to Professor Avery](https://crosstime-woc224.jacksonmaomao.chatgpt.site/?demo=reply) | Review saves the incoming email. Draft in English and check the confirmed greeting, December 18 deadline and limit of fewer than 250 words. |
| [Follow up in Chinese](https://crosstime-woc224.jacksonmaomao.chatgpt.site/?demo=followup) | Check the retrieved Rivergate email. December 26 at 09:00 in Shanghai falls at 20:00 on Christmas Day in New York. Try the December 28 alternative and check both participants’ hours before drafting. |
| [Confirm a professor’s greeting](https://crosstime-woc224.jacksonmaomao.chatgpt.site/?demo=greeting) | Set and confirm Professor Chen’s preferred greeting. Review a brief with a different greeting to see the warning before generation. |

For a new case, choose **New message**. Under **My profile**, set your time zone, workweek, hours and holiday calendar. In **Contacts**, add a recipient and use **Email history** to import a fictional message from text or an email file. Click **Review context** to see the selected excerpts. Edit the generated draft and choose **Save to history** or **Prepare in email app**. Your mail client handles delivery.

## How it works

1. The Writing Desk checks the confirmed greeting, converts meeting times with IANA time zones, and checks working hours and the selected calendars. A routine email can be read later. Meetings require a shared time.
2. Retrieval ranks a contact’s prior messages by subject and text overlap. Up to three excerpts and relevant entries from 80 project writing guides appear in **Context review**. The Chinese example supplies the fictional incoming email when opened directly.
3. The server sends the reviewed context to the DeepSeek Chat Completions API. The app inserts the confirmed greeting and verified meeting time and flags unsupported outputs for review. The professor meeting example is an editable sample and is labeled accordingly.

The hosted version uses a JavaScript Worker and a D1 database. It adapts the team's local Python prototype for the browser. US federal and mainland China public holiday coverage is limited to 2026. Verify campus closures, recipient preferences and any high-stakes decisions with the person or office concerned.

## Guest data

Use fictional or anonymized messages. The first visit automatically creates a guest workspace. Reloading the page or returning with the same browser cookie restores that workspace. A different browser profile, a cleared cookie or seven days of inactivity starts a fresh one. There is no registration or cross-device sign-in.

The sender profile stays in browser storage and is matched to the current guest. Contacts, imported emails and saved drafts are stored in the guest database. Review snapshots expire after one hour. On a shared computer, choose **Settings → Reset guest workspace** before handing it to another person. Reset permanently deletes that guest's saved work and opens a fresh workspace.

Generating a draft sends the brief and selected context to DeepSeek. The hosted key stays on the server. Requests are limited to 15 per guest and 150 across the site per UTC day. Each attempt counts, including provider errors. You can still review context when the model is unavailable.

## Source layout

```text
Cross_Time/
├── web/         Writing Desk, profile editor, history import and local assets
├── server/      Guest workspaces, scheduling, retrieval, DeepSeek and API routes
├── data/        Team writing guides, time zones and holiday calendars
├── db/          Database schema
├── drizzle/     Versioned SQLite migrations
├── scripts/     Worker build and local preview
└── tests/       Guest isolation, scheduling, drafting and retrieval checks
```

## Local verification

Use Node.js 24 and pnpm 11. For live drafts, configure `DEEPSEEK_API_KEY` in the server environment. The default model is `deepseek-flash`. Set `DEEPSEEK_MODEL` to override it. Automated tests use synthetic data and simulated provider responses.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm start
```

Open `http://127.0.0.1:7889`. The local preview uses an in-memory database that resets on restart. The hosted build runs independently of this checkout. The Worker entry point is `dist/server/index.js` and requires the `DB` binding with the migrations in `drizzle/`.

## Hosting on Cloudflare

The Worker serves both the interface and the API. Its D1 binding is named `DB`. For a local Cloudflare preview, use the following commands after installing dependencies.

```sh
pnpm dlx wrangler@4 d1 migrations apply DB --local
pnpm dlx wrangler@4 dev --local
```

For a new Cloudflare account, sign in with `pnpm dlx wrangler@4 login`, create a D1 database with `pnpm dlx wrangler@4 d1 create crosstime-woc224-guests`, and set `database_id` in `wrangler.jsonc` to the returned ID. Choose a Workers subdomain in the Cloudflare dashboard if prompted. Then apply the schema, publish the Worker and enter the key at the secret prompt.

```sh
pnpm dlx wrangler@4 d1 migrations apply DB --remote
pnpm dlx wrangler@4 deploy
pnpm dlx wrangler@4 secret put DEEPSEEK_API_KEY
```

The build runs on each deployment. Keep credentials out of the repository. Separate deployments have independent guest databases and usage counters.

## Sources and tools

The [DeepSeek API](https://api-docs.deepseek.com/) generates drafts. Time-zone data comes from [IANA](https://www.iana.org/time-zones). Each [holiday entry](data/holidays_2026.json) links to its official source. The [writing guides](data/email_scenarios.json) and sample correspondence are project examples. The interface uses DM Sans, Instrument Serif and Tabler icons with licenses under [web/assets](web/assets/). OpenAI Codex assisted with implementation and testing.
