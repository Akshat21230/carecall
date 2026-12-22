// Twilio Conversation Relay WebSocket plumbing.
//
// Twilio does the speech-to-text and text-to-speech. Over this WebSocket it sends
// us what the caller said, and we send back the text it should speak.
// Message reference: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
//
// This file only moves messages around. Deciding WHAT to say lives in llm.js.
const { WebSocketServer, WebSocket } = require("ws");

const FALLBACK_REPLY = "Sorry, I had a little trouble there. Could you say that again?";

/**
 * Attach a Conversation Relay WebSocket endpoint to an existing HTTP server.
 *
 * @param {import("http").Server} server  The server returned by app.listen().
 * @param {object} options
 * @param {string} [options.path="/ws"]   Must match the path in CONVERSATION_RELAY_WS_URL.
 * @param {Function} options.getLLMReply  See llm.js.
 * @param {Function} [options.onCallEnd]  See llm.js.
 * @param {Function} [options.verifyRequest]  (req) => boolean. Called on each new
 *        connection; return false to reject it (used to check Twilio's signature).
 * @param {boolean} [options.quiet=false]  Hide the [relay] log lines.
 * @param {boolean} [options.logTranscripts=false]  Also log the caller's words and the agent's replies.
 */
function attachConversationRelay(server, {
  path = "/ws",
  getLLMReply,
  onCallEnd = async () => {},
  verifyRequest = () => true,
  quiet = false,
  logTranscripts = false,
}) {
  const log = quiet ? () => {} : console.log;
  const logTalk = logTranscripts && !quiet ? console.log : () => {};
  const wss = new WebSocketServer({
    server,
    path,
    verifyClient: ({ req }) => {
      const ok = verifyRequest(req);
      if (!ok) console.warn("[relay] Rejected a WebSocket connection that wasn't signed by Twilio");
      return ok;
    },
  });

  wss.on("connection", (ws) => {
    const session = {
      conversationId: null,
      call: {},
      history: [], // [{ role: "user" | "assistant", content }]
      partialPrompt: "", // speech pieces received before `last: true`
      currentTurn: null, // { controller } while a reply is being generated
    };

    const send = (message) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };

    ws.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        console.warn("[relay] Ignoring non-JSON message");
        return;
      }

      switch (message.type) {
        case "setup":
          session.conversationId = message.sessionId;
          session.call = {
            callSid: message.callSid,
            from: message.from,
            to: message.to,
            direction: message.direction,
            customParameters: message.customParameters || {},
          };
          log(`[relay] Call connected: ${message.callSid} (session ${message.sessionId})`);
          break;

        case "prompt": {
          // With partial prompts turned on, Twilio sends speech in pieces and marks
          // the final piece with last: true. Without them, every prompt is final.
          session.partialPrompt += message.voicePrompt || "";
          if (message.last === false) break;
          const userText = session.partialPrompt.trim();
          session.partialPrompt = "";
          if (!userText) break;
          logTalk(`[relay] Caller said: "${userText}"`);
          await handleTurn(session, userText, send, getLLMReply);
          if (session.lastReply) logTalk(`[relay] Agent replied: "${session.lastReply}"`);
          break;
        }

        case "interrupt":
          // The caller talked over the agent. Stop generating, and remember only
          // the part of the reply they actually heard.
          session.currentTurn?.controller.abort();
          trimLastReply(session.history, message.utteranceUntilInterrupt);
          log(`[relay] Interrupted after: "${message.utteranceUntilInterrupt || ""}"`);
          break;

        case "dtmf":
          log(`[relay] Keypad digit pressed: ${message.digit}`);
          break;

        case "error":
          console.error(`[relay] Twilio reported an error: ${message.description}`);
          break;

        default:
          // "info" and any future message types: nothing to do yet.
          break;
      }
    });

    ws.on("close", async () => {
      session.currentTurn?.controller.abort();
      log(`[relay] Call ended: ${session.call.callSid || "unknown call"}`);
      try {
        await onCallEnd({ conversationId: session.conversationId, history: session.history, call: session.call });
      } catch (err) {
        console.error("[relay] onCallEnd failed:", err);
      }
    });

    ws.on("error", (err) => console.error("[relay] WebSocket error:", err.message));
  });

  log(`Conversation Relay WebSocket listening on path ${path}`);
  return wss;
}

// One back-and-forth: the caller said something, get a reply and speak it.
async function handleTurn(session, userText, send, getLLMReply) {
  // If the previous reply is somehow still being generated, drop it.
  session.currentTurn?.controller.abort();
  const turn = { controller: new AbortController() };
  session.currentTurn = turn;
  const { signal } = turn.controller;

  const history = session.history.slice(); // what came before this message
  session.history.push({ role: "user", content: userText });
  const reply = { role: "assistant", content: "" };
  session.lastReply = "";

  try {
    const result = await getLLMReply({
      conversationId: session.conversationId,
      userText,
      history,
      call: session.call,
      signal,
    });

    if (typeof result === "string") {
      if (signal.aborted) return;
      reply.content = result;
      session.history.push(reply);
      send({ type: "text", token: result, last: true });
    } else {
      // Streaming: speak each chunk as soon as it arrives.
      session.history.push(reply);
      for await (const chunk of result) {
        if (signal.aborted) return;
        if (!chunk) continue;
        reply.content += chunk;
        send({ type: "text", token: chunk, last: false });
      }
      if (!signal.aborted) send({ type: "text", token: "", last: true });
    }
  } catch (err) {
    if (signal.aborted) return; // aborting because of an interrupt is expected
    console.error("[relay] getLLMReply failed:", err);
    send({ type: "text", token: FALLBACK_REPLY, last: true });
  } finally {
    if (!signal.aborted) session.lastReply = reply.content || "";
    if (session.currentTurn === turn) session.currentTurn = null;
  }
}

// After an interrupt, keep only what the caller heard in the transcript.
function trimLastReply(history, heard) {
  const last = history[history.length - 1];
  if (!last || last.role !== "assistant") return;
  if (heard && heard.trim()) last.content = heard.trim();
  else history.pop();
}

module.exports = { attachConversationRelay };
