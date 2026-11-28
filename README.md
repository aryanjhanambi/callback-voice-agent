# Callback

**A voice-first dashboard for the subscriptions you pay for and the support calls you put off.**

Customer-service calls start with the same work every time. Find the number, explain the account, and decide what outcome to ask for. Callback lets you speak your list of services once, then reuse it to prepare a focused call while keeping control over what the agent shares.

## Try the hackathon demo

1. Open the [private Callback Site](https://callback-context-desk.astral-crumb-5770.chatgpt.site) with an authorized ChatGPT account, or run it locally using the steps below.
2. Choose **Open demo → Start conversation**. Say, “I use Singtel for broadband, Netflix, and Spotify.” Say **review answers** to finish early, then **save my answers**. The approved subscriptions become cards on the dashboard. You can also load the fictional sample profile.
3. Open a card and add a support hotline. Choose **Prepare call** and try “Negotiate a lower monthly bill.” Callback suggests a firm, respectful tone. Switch to Polite or enter your own tone, pick a voice, and approve the details the agent can use.
4. Load the sample profile and simulate the Harbor Mobile negotiation to see a scripted summary and transcript. To show a recorded Manus Cue call, paste its transcript using **Import transcript**. The dashboard labels the source and extracts highlights directly from the supplied text.

## What runs where

| Feature | Implementation |
| --- | --- |
| Voice onboarding | Browser speech recognition and synthesis, with spoken skip, repeat, review, edit, and save |
| Subscription dashboard | Browser-side extraction of explicitly listed names, review before saving, editable hotlines and per-provider defaults |
| Call briefing | Goal-based tone suggestion, manual overrides, voice selection, and explicit selection of the context sent to the caller |
| Live calling | Optional Vapi integration for OpenAI GPT-Live over an imported Twilio number |
| Call results | Vapi summaries and transcripts when enabled, labeled scripted results, and private playback of imported recordings |
| Telegram delivery | Optional automatic notification to a configured private chat, with transcript attachment and server-side Vapi completion webhook |
| Storage | Browser-local data, with password-derived AES-GCM encryption for the personal vault. The password-free demo is for sample data. |

**Demo provenance.** The voice intake, dashboard, call briefing, and recording playback run in Callback. Harbor Mobile is a scripted simulation. The Singtel workload shown in the demo uses an imported external recording. The outbound Vapi request and result retrieval are tested with mocks. A real Vapi/Twilio call remains unverified. The Singtel transcript was delivered directly through the Telegram Bot API after the hosted automatic send failed. Original recordings and customer data are stored privately outside this repo.

## Run locally

Requires Node.js 22 or later. No dependencies or API keys are needed to try the demo.

```sh
cd callback
npm run dev
```

Open [the local app](http://127.0.0.1:3000). Run `npm test` from the same directory for the subscription, call-style, transcript, and mocked Vapi checks. Use a browser with microphone and speech-recognition support for the voice interview. The text fallback works in other browsers.

For the Vapi assistant prompt, runtime secrets, and automatic Telegram setup, see [Callback setup](callback/README.md).
