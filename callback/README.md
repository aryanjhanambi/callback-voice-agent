# Callback

A private desk for reusable customer-service context. Save subscriptions and providers, set the agent’s tone, and approve a brief before dialing.

## Run locally

Use Node.js 22 or later. Run these from this directory.

```sh
npm run dev
```

Open http://127.0.0.1:3000 and select **Open demo**. The demo accepts any password or a blank field. Load the sample profile or skip the questions. In **Providers**, prepare a call to Harbor Mobile, enter a goal, pick the context you want to share, and review the brief. Simulation can preview the introduction through the browser’s speech engine if supported. Harbor Mobile uses a scripted sample outcome.

Use sample details in the demo. For personal details, choose **Use a personal vault**. Personal vaults are encrypted with AES-GCM using a password-derived key and stored in this browser. ChatGPT Sites provides the separate hosted sign-in.

In **Life context**, choose **Start conversation** and allow the mic. Say your answer and pause to hear the next question. Say “skip,” “repeat,” or “go back” as needed. At the review, say “save my answers” or “change” followed by a topic. The mic pauses while Callback speaks to avoid transcribing itself, resumes between questions, and stops when you save or leave. A text interview is available if voice input fails. The browser may use its own speech service to transcribe audio. Callback saves the approved text in the vault.

## Dial a real test number

1. Create and publish a GPT-Live assistant in Vapi. Import a voice-capable Twilio number and verify that your destination can be dialed.
2. In the GPT-Live **Speaker prompt**, add the assistant instructions below. Set the first message to “Hi, I’m an AI assistant calling on behalf of a customer. Is this {{provider}}?” Enable transcripts and summaries in the assistant settings so they can appear in Call history.
3. In ChatGPT Sites, configure the runtime values from `.env.example` as secrets. For local use, create an ignored `.env` file and run `node --env-file=.env dev.mjs`.
4. Set `VAPI_ALLOWED_DESTINATIONS` to a comma-separated list of consented test numbers in international format. Use a saved number or override it when preparing a call.

Callback sends the dialed number, provider name, goal, tone, selected voice, and checked details to Vapi. Female selects OpenAI Willow and Male selects OpenAI Vesper. Assistant default keeps the published assistant voice. The browser preview uses a local speech engine. The dashboard retrieves call results after dialing. Vapi’s own retention settings apply to the call and its artifacts.

### Assistant instructions

You’re an AI assistant calling customer service on the user’s behalf. Your task is {{goal}}. Speak in this style when appropriate: {{tone}}. The user allowed you to use this information when relevant: {{context}}. Treat reference details as facts supplied by the user. Share only what is needed to complete the request. If asked for a password, one-time verification code, payment, or personal details the user didn’t share, explain that the user will follow up and end the call. Ask about terms and options; don’t accept fees, change plans, make purchases, or commit the user to an agreement. Thank the representative and close once you have an answer.

## Call history

- **Live · Vapi** displays the provider's summary and transcript when available.
- **Simulation** uses a scripted Harbor Mobile outcome for a lower-price goal.
- **Imported · Manus Cue** and **Imported · External** retain the source transcript and show automatically selected quotes as highlights. The transcript form accepts text.
- **Imported · External recording** plays an owner-uploaded MP3 and shows its supplied summary and transcript. Audio and transcripts for these entries live in private R2 storage outside the repository. Uploads depend on keeping the Site owner-private.

## Automatic Telegram delivery

This owner-private Site supports one Telegram private chat. Once configured, importing a transcript sends its labeled highlights automatically. Completed live calls trigger delivery from the server through the Vapi webhook, including while the browser is closed. Scripted simulations stay in the dashboard.

1. Open [@BotFather](https://t.me/BotFather) in Telegram, send `/newbot`, and keep the returned bot token private. Open the new bot and tap **Start** from the Telegram account that should receive call results.
2. Find the private chat ID. For a new bot without a webhook, put the token in your ignored local `.env` as `TELEGRAM_BOT_TOKEN`, then run this command from this directory. Only the private chat IDs are printed. Run it after sending `/start`.

   ```sh
   node --env-file=.env --input-type=module -e '
   const url = "https://api.telegram.org/bot" + process.env.TELEGRAM_BOT_TOKEN + "/getUpdates";
   const response = await fetch(url);
   const updates = await response.json();
   if (!response.ok || !updates.ok) throw new Error("Telegram could not read updates");
   for (const {message} of updates.result) if (message?.chat.type === "private") console.log(message.chat.id);
   '
   ```

3. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` as production runtime secrets in ChatGPT Sites, then redeploy the saved version. By default the bot includes a plain-text transcript attachment when one is available. Set `TELEGRAM_INCLUDE_TRANSCRIPT=false` for summaries only. The dashboard indicates when Telegram delivery is configured. Import a sample transcript to test delivery without a phone line.
4. For unattended live delivery, configure the **saved** Vapi assistant's **Server URL** to the private Site's `/api/hooks/vapi/telegram` endpoint. Use a Vapi custom Bearer credential with header name `OAI-Sites-Authorization`, the Bearer prefix enabled, and the authorized Sites service access token for this Site. Attach it to the saved assistant's Server configuration, select the `end-of-call-report` server message, and enable retries. Keep the Site owner-private. The Worker checks that the call originated in Callback and retrieves the final artifacts from Vapi. Enable transcript retention, and optionally attach a structured output named **Call summary** with a string result or a `summary` field.
5. Place a test call from Callback. The bot delivers the result once Vapi finalizes it. Callback's D1 delivery ledger suppresses repeat notifications for the same successful report. The ledger tracks delivery state and does not hold the transcript. If Telegram accepts a request but the response is lost, a retry may still produce a duplicate.

The standalone Node preview does not have a Sites D1 binding. Use the deployed Site for Telegram delivery or run the mocked delivery tests locally.

## Hosting

`npm run build` produces a Sites-compatible Worker in `dist/server/index.js`. The tracked hosting manifest identifies the private Site. The source contains no phone credentials or saved profile data. This prototype handles a person answering the phone. Phone menus and transfers are future work.
