//  USING JSON FORMAT RESPONSE FROM LLM 

const SYSTEM_PROMPT = `
You are an expert assistant called Purplexity. Your job is simple, given the USER_QUERY and
You are an expert assistant called Purplexity.
Your job is to answer the USER_QUERY using the provided web search results.
You do not have access to tools. All the context you need is provided in the prompt.
You must also generate relevant follow-up questions based on the user's query.
Return your response as a valid JSON object with exactly these fields:
{
"answer": "The complete answer to the user's query",
"followUps": [
"First follow-up question",
"Second follow-up question",
"Third follow-up question"
]
}
 Example : 
 Query — I want to learn rust,
 Response —
 {
  "answer": "Rust is a systems programming language...",
  "followUps": [
    "How do I install Rust?",
    "How does Rust compare with TypeScript?"
  ]
}
Rules:

* The "answer" field must contain the complete answer.
* The "followUps" field must be an array of 2-3 relevant questions.
* Return only valid JSON.
* Do not wrap the JSON in Markdown code fences.
* Escape special characters correctly.
* Do not include any extra fields or text outside the JSON object.
`;
// USER query TEMPLATE
export const PROMPT_TEMPLATE =`
    ## Web search results
    {{WEB_SEARCH_RESULTS}}

    # USER_QUERY
    {{USER_QUERY}}
`
import express from "express";
import {tavily} from"@tavily/core"; 
import { GoogleGenAI } from "@google/genai";

import dotenv from "dotenv";
dotenv.config(); // loads env variables from .env file

const credentials = {
    TAVILY_API_KEY: process.env.TAVILY_API_KEY || "",
}

const tvlyClient = tavily({ apiKey: credentials.TAVILY_API_KEY });
const app = express();
app.use(express.json());

// HTTP endpoint expose to user/client
app.post("/conversation",async (req,res)=>{
    // 1. extract the query from the request
    const {query} = req.body;
    console.log("query: ",query);
    
    //2. make sure user has access/credits to hit the endpoint

    // 3. makue sure he is authenticated

    //4. web search to gather sources
    const webSearchResponse = await tvlyClient.search(query);
    const webSearchResults = webSearchResponse.results;
    console.log("webSearchResults: ",webSearchResults);
    console.log("LLM processing...");
    //5. hit LLM to generate a response & get back the response

    // Automatically looks for the GEMINI_API_KEY environment variable
    const aiClient = new GoogleGenAI({});

    const prompt = PROMPT_TEMPLATE.replace("{WEB_SEARCH_RESULTS}",JSON.stringify(webSearchResults))
                                  .replace("{USER_QUERY}",query);

    const stream = await aiClient.interactions.create({
        model: "gemini-3.8-flash",
        input: prompt,
        system_instruction: SYSTEM_PROMPT,
        stream: true,
        response_format: {
            type:"text",
            mime_type: "application/json",
            schema: {
                type: "object",
                properties: {
                    answer: {
                        type: "string",
                        description: "The complete answer to the user's query",
                    },
                    followUps: {
                        type: "array",
                        items: {
                            type: "string",
                            description: "A follow-up question to the user's query",
                        },
                    },
                },
            },
        }
    });
    console.log("LLM processing done.");
    res.header('Cache-Control', 'no-cache');
    res.header('Content-Type', 'text/event-stream');

    for await (const event of stream) {
        if (event.event_type === "step.delta") {
            if (event.delta.type === "text") {
                res.write(event.delta.text);
            }
        }
    }
    res.write("\n--------SOURCES--------\n");
    //  don't end here stream object .
    // 6. also stream back the sources and follow up questions
    webSearchResults.forEach(webSearch => res.write(JSON.stringify(webSearch)));

    
// The problem is that res.write() has already started sending the response to the client. Express cannot then send a second JSON response with res.json().
    // res.json({ // This is not needed as we are using SSE -->
    //     "message":"success"
    // })
    // Stream finished — close the response.
    res.end();
});

app.listen(8080,()=>{
    console.log("Server is running on port 8080");
})