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
- **Imported · Manus Cue** and **Imported · External** retain the source transcript and show automatically selected quotes as highlights. Import accepts transcript text. It does not transcribe an audio file.

## Hosting

`npm run build` produces a Sites-compatible Worker in `dist/server/index.js`. The tracked hosting manifest identifies the private Site. The source contains no phone credentials or saved profile data. This prototype handles a person answering the phone. Phone menus and transfers are future work.
