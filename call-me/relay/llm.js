// The "brain" of CareCall. This is the ONE file the LLM work plugs into.
//
// The WebSocket plumbing in conversation-relay.js calls getLLMReply() every
// time the person on the phone finishes speaking, and speaks whatever comes back.
// Nothing in here knows about Twilio or WebSockets, so it can be rewritten freely
// (persona prompt, Claude API calls, check-in DB tool, ...) as long as the
// function names and arguments below stay the same.

/**
 * Work out what the agent says next.
 *
 * @param {object}   args
 * @param {string}   args.conversationId  Twilio's sessionId for this call. Stable for the whole call.
 * @param {string}   args.userText        What the person just said (speech-to-text result).
 * @param {Array<{role: "user"|"assistant", content: string}>} args.history
 *        The conversation so far, oldest first, NOT including userText.
 *        Shaped like Claude API messages, so it can be passed straight through.
 * @param {object}   args.call            Call details from Twilio's setup message
 *                                        (callSid, from, to, direction, customParameters).
 * @param {AbortSignal} args.signal       Aborted if the person interrupts. Pass it to the
 *                                        Anthropic SDK (`{ signal }`) so the request stops.
 *
 * @returns {Promise<string> | AsyncIterable<string>}
 *        Either the whole reply as one string, or an async iterable of text chunks
 *        (for example Claude streaming deltas). Chunks start being spoken sooner.
 */
async function getLLMReply({ conversationId, userText, history, call, signal }) {
  // Placeholder until the real Claude logic lands. Echoes the person back so the
  // whole phone loop (speech -> text -> reply -> speech) can be tested end to end.
  const turn = history.filter((m) => m.role === "user").length + 1;
  return `Thanks for telling me. I heard you say: "${userText}". This is placeholder reply number ${turn}.`;

  // Example of the real thing with Claude, streamed so the caller hears it sooner
  // (npm install @anthropic-ai/sdk, and set ANTHROPIC_API_KEY in .env):
  //
  //   const Anthropic = require("@anthropic-ai/sdk");
  //   const anthropic = new Anthropic();
  //   ...
  //   const stream = anthropic.messages.stream({
  //     model: "claude-haiku-5-5",            // fast model = shorter pauses on the call
  //     max_tokens: 300,
  //     system: PERSONA_PROMPT,
  //     messages: [...history, { role: "user", content: userText }],
  //   }, { signal });
  //   return (async function* () {
  //     for await (const event of stream) {
  //       if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
  //         yield event.delta.text;
  //       }
  //     }
  //   })();
}

/**
 * Called once when the call ends (hang-up or socket closed).
 * A good place to save the check-in to the database or trigger the SMS summary.
 *
 * @param {object} args
 * @param {string} args.conversationId
 * @param {Array<{role: "user"|"assistant", content: string}>} args.history  Full transcript.
 * @param {object} args.call  Same call details as above.
 */
async function onCallEnd({ conversationId, history, call }) {
  // Placeholder: nothing to save yet.
}

module.exports = { getLLMReply, onCallEnd };
