// CareCall server.
// - Serves the "Call me" page (public/index.html) and POST /api/call, which asks
//   Twilio to phone the given number and connect the call to the voice agent.
// - Hosts the Conversation Relay WebSocket at /ws (see relay/), where Twilio sends
//   what the caller says and we send back what the agent should say.
require("dotenv").config();
const express = require("express");
const twilio = require("twilio");
const { attachConversationRelay } = require("./relay/conversation-relay");
const { getLLMReply, onCallEnd } = require("./relay/llm");

const {
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_PHONE_NUMBER,
  CONVERSATION_RELAY_WS_URL,
  WELCOME_GREETING = "Hi! This is CareCall, calling for your daily check-in. How are you feeling today?",
  ACCESS_CODE,
  PORT = 3000,
} = process.env;

const missing = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER", "CONVERSATION_RELAY_WS_URL"]
  .filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}. See .env.example.`);
  process.exit(1);
}

const client = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
const app = express();
app.set("trust proxy", 1); // Render/Railway/Fly sit behind a proxy; use the real visitor IP
app.use(express.json());
app.use(express.static("public"));

// E.164: a plus sign, then 8 to 15 digits, not starting with 0.
const E164 = /^\+[1-9]\d{7,14}$/;

// Very small rate limit so one visitor can't start dozens of calls.
const recentCalls = new Map(); // ip -> timestamp of last call
const COOLDOWN_MS = 30 * 1000;

// TwiML that tells Twilio to hand the call to the voice agent.
function buildTwiml() {
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect();
  connect.conversationRelay({
    url: CONVERSATION_RELAY_WS_URL,
    welcomeGreeting: WELCOME_GREETING,
    // Make the agent harder to cut off by accident: a cough, a TV in the
    // background, or the agent's own voice on speakerphone shouldn't stop it.
    interruptSensitivity: "low", // only clear, sustained speech interrupts
    ignoreBackchannel: true, // "yeah", "mm-hmm" don't count as interrupting
    echoPromptFiltering: true, // drop the agent's own words picked up as echo
  });
  return response.toString();
}

app.get("/api/config", (req, res) => {
  res.json({ accessCodeRequired: Boolean(ACCESS_CODE) });
});

app.post("/api/call", async (req, res) => {
  const phone = String(req.body?.phone || "").replace(/[\s()-]/g, "");
  const code = String(req.body?.accessCode || "");

  if (ACCESS_CODE && code !== ACCESS_CODE) {
    return res.status(401).json({ error: "That access code isn't right." });
  }
  if (!E164.test(phone)) {
    return res.status(400).json({ error: "Enter the number with country code, like +15551234567." });
  }

  const last = recentCalls.get(req.ip) || 0;
  if (Date.now() - last < COOLDOWN_MS) {
    return res.status(429).json({ error: "Please wait 30 seconds before starting another call." });
  }
  recentCalls.set(req.ip, Date.now());

  try {
    const call = await client.calls.create({
      to: phone,
      from: TWILIO_PHONE_NUMBER,
      twiml: buildTwiml(),
    });
    console.log(`Started call ${call.sid} to ${phone.slice(0, -4)}****`);
    res.json({ ok: true, callSid: call.sid });
  } catch (err) {
    recentCalls.delete(req.ip);
    console.error("Twilio error:", err.code, err.message);
    // Trial accounts can only call verified numbers (Twilio error 21219).
    const message = err.code === 21219
      ? "This Twilio trial account can only call verified numbers. Verify it in the Twilio console first."
      : "Couldn't start the call. Check the server logs.";
    res.status(502).json({ error: message });
  }
});

const server = app.listen(PORT, () => {
  console.log(`CareCall "Call me" page running on http://localhost:${PORT}`);
});

// Same server, same port: Twilio connects to wss://<your-host>/ws
attachConversationRelay(server, {
  // Print what the caller said and what the agent replied. Handy while testing;
  // set LOG_TRANSCRIPTS=false once deployed so health chats don't sit in logs.
  logTranscripts: process.env.LOG_TRANSCRIPTS !== "false",
  path: new URL(CONVERSATION_RELAY_WS_URL).pathname,
  getLLMReply,
  onCallEnd,
  // Only accept connections Twilio signed with our auth token, so strangers who
  // find the URL can't talk to the agent (and spend LLM credit). Twilio signs the
  // exact wss:// URL from the TwiML, with no extra parameters.
  verifyRequest: (req) => twilio.validateRequest(
    TWILIO_AUTH_TOKEN,
    req.headers["x-twilio-signature"] || "",
    CONVERSATION_RELAY_WS_URL,
    {},
  ),
});
