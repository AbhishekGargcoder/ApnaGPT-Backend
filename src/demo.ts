// import { GoogleGenAI } from "@google/genai";
// import dotenv from "dotenv";
// dotenv.config(); // loads env variables from .env file

// const client = new GoogleGenAI({});

// // When creating an Interaction, you can set stream: true to incrementally stream the response using server-sent events (SSE).
// console.log("Before:");

// const stream = await client.interactions.create({
//     model: "gemini-3.8-flash",
//     input: "Count from 1 to 10.",
//     stream: true,
// });
// console.log("Streaming response from the model:");
// for await (const event of stream) {
//     if (event.event_type === "step.delta") {
//         if (event.delta.type === "text") {
//             process.stdout.write(event.delta.text);
//             console.log(`[${event.delta.text}]`);
//         }
//     }
// }


import Groq from "groq-sdk";
import dotenv from "dotenv";
dotenv.config(); // loads env variables from .env file

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

async function main() {
  const chatCompletion = await getGroqChatCompletion();
  // Print the completion returned by the LLM.
  console.log(chatCompletion.choices[0]?.message?.content || "");
}

async function getGroqChatCompletion() {
  return groq.chat.completions.create({
    messages: [
      {
        role: "user",
        content: "What is AI in 1 sentence?",
      },
    ],
    model: "openai/gpt-oss-20b",
  });
}
main();
