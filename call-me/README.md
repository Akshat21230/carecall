# CareCall server

This app does two things on one port:

- **"Call me" page**: a one-page site: type a phone number, press **Call me**, and Twilio phones that number and connects it to the CareCall voice agent.
- **Conversation Relay WebSocket** at `/ws`: Twilio turns the caller's speech into text, sends it here, and speaks whatever text we send back.

## How it works

1. `public/index.html` sends the number to `POST /api/call`.
2. `server.js` checks the number (and the access code, if set), then asks Twilio to place a call from `TWILIO_PHONE_NUMBER`.
3. The call carries TwiML `<Connect><ConversationRelay url="..."/></Connect>`, so as soon as the person answers, Twilio opens a WebSocket to `CONVERSATION_RELAY_WS_URL` (this server's `/ws`).
4. Each time the person finishes speaking, `relay/conversation-relay.js` calls `getLLMReply()` in `relay/llm.js` and sends the reply back for Twilio to speak.

## Where the agent's brain goes

`relay/llm.js` is the only file the LLM work needs to touch. Words in, words out: it gets what the caller said as text and returns what the agent should say as text. It exports:

- `getLLMReply({ conversationId, userText, history, call, signal })`: return the reply as a string, or as an async iterable of text chunks to stream it. `history` is already in Claude API `messages` shape. Pass `signal` to the Anthropic SDK so the request stops when the caller interrupts.
- `onCallEnd({ conversationId, history, call })`: runs once after hang-up, with the full transcript. Save the check-in or send the SMS summary from here.

Right now `getLLMReply` returns a placeholder that repeats what it heard, so the phone loop can be tested before the real prompt exists. The plumbing already handles interruptions (only the part the caller actually heard is kept in `history`), partial speech, and LLM errors (the caller hears a short "sorry, could you say that again?").

### Try the agent without a phone

```bash
npm install
npm run try-agent
```

You play the caller in the terminal: type a line and press Enter, and the reply from `llm.js` prints as it streams. Type `/interrupt` to talk over the agent and `/hangup` (or Ctrl+D) to end the call and see the transcript `onCallEnd` receives. It runs the same plumbing as a real call but needs no Twilio account, ngrok or `.env` (only `ANTHROPIC_API_KEY` once `llm.js` calls Claude).

## Run it locally

```bash
npm install
cp .env.example .env   # then fill in your Twilio details
npm start              # open http://localhost:3000
```

Twilio needs to reach this server from the internet, so run `ngrok http 3000` and set `CONVERSATION_RELAY_WS_URL=wss://<your-ngrok-host>/ws`, then restart.

`/ws` only accepts connections signed by Twilio with your `TWILIO_AUTH_TOKEN`, checked against `CONVERSATION_RELAY_WS_URL` exactly. If calls connect and then drop straight away, check the server log for "Rejected a WebSocket connection" and make sure that URL matches your current public host.

Twilio trial accounts can only call numbers you've verified in the Twilio console.

## Deploy (Render)

1. New → Web Service → pick this repo.
2. Build command `npm install`, start command `npm start`.
3. Add the variables from `.env.example` under Environment, with `CONVERSATION_RELAY_WS_URL=wss://<your-app>.onrender.com/ws`. Set `ACCESS_CODE` so strangers can't spend your Twilio credit.

Railway and Fly work the same way: Node app, `npm start`, same environment variables.
