# CareCall "Call me" page

A one-page site: type a phone number, press **Call me**, and Twilio phones that number and connects it to the CareCall voice agent (Conversation Relay).

## How it works

1. `public/index.html` sends the number to `POST /api/call`.
2. `server.js` checks the number (and the access code, if set), then asks Twilio to place a call from `TWILIO_PHONE_NUMBER`.
3. The call carries TwiML `<Connect><ConversationRelay url="..."/></Connect>`, so as soon as the person answers, Twilio streams the call to the agent at `CONVERSATION_RELAY_WS_URL`.

## Run it locally

```bash
npm install
cp .env.example .env   # then fill in your Twilio details
npm start              # open http://localhost:3000
```

The voice agent (starter kit server) must be running and reachable at a public `wss://` URL, for example through ngrok.

Twilio trial accounts can only call numbers you've verified in the Twilio console.

## Deploy (Render)

1. New → Web Service → pick this repo.
2. Build command `npm install`, start command `npm start`.
3. Add the variables from `.env.example` under Environment. Set `ACCESS_CODE` so strangers can't spend your Twilio credit.

Railway and Fly work the same way: Node app, `npm start`, same environment variables.
