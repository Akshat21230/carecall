// Talk to the agent in your terminal, as if you were on the phone.
//
//   npm run try-agent
//
// No Twilio account, phone or ngrok needed. This starts the real Conversation
// Relay plumbing on a local port, connects to it pretending to be Twilio, and
// sends each line you type as if the caller had said it. Replies from
// relay/llm.js are printed as they stream in.
//
//   Type a line + Enter   say something
//   /interrupt            talk over the agent while it's replying
//   Ctrl+D or /hangup     end the call (runs onCallEnd)
require("dotenv").config();
const http = require("http");
const readline = require("readline");
const { WebSocket } = require("ws");
const { attachConversationRelay } = require("../relay/conversation-relay");
const { getLLMReply, onCallEnd } = require("../relay/llm");

const server = http.createServer();
attachConversationRelay(server, {
  path: "/ws",
  getLLMReply,
  onCallEnd: async (args) => {
    await onCallEnd(args);
    console.log("\n[call ended] Transcript passed to onCallEnd:");
    console.log(JSON.stringify(args.history, null, 2));
    process.exit(0);
  },
  quiet: true,
});

server.listen(0, () => {
  const ws = new WebSocket(`ws://localhost:${server.address().port}/ws`);
  let spoken = ""; // what the agent has "said" so far in the current reply
  let rl;

  ws.on("open", () => {
    ws.send(JSON.stringify({
      type: "setup",
      sessionId: "VX-local-test",
      callSid: "CA-local-test",
      from: "+15550000000",
      to: "+15551111111",
      direction: "outbound-api",
      customParameters: {},
    }));
    console.log("Connected. You're the person on the phone. Type and press Enter.\n");
    rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "you > " });
    rl.on("line", onLine);
    rl.on("close", () => ws.close());
    rl.prompt();
  });

  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === "text") {
      if (!spoken) process.stdout.write("\nagent > ");
      process.stdout.write(msg.token);
      spoken += msg.token;
      if (msg.last) {
        spoken = "";
        process.stdout.write("\n");
        rl.prompt();
      }
    } else if (msg.type === "end") {
      console.log("\n[agent ended the call]");
      ws.close();
    }
  });

  function onLine(line) {
    const text = line.trim();
    if (text === "/hangup") return ws.close();
    if (text === "/interrupt") {
      ws.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: spoken, durationUntilInterruptMs: 0 }));
      spoken = "";
      process.stdout.write("\n[you interrupted]\n");
      return rl.prompt();
    }
    if (text) ws.send(JSON.stringify({ type: "prompt", voicePrompt: text, lang: "en-US", last: true }));
  }
});
