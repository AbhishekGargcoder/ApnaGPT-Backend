// USING XML FORMAT RESPONSE FROM LLM: The best approach
import express from "express"; // creating an HTTP server
import { tavily } from "@tavily/core"; // web search outsource
import Groq from "groq-sdk"; // talk to LLM 
import { PROMPT_TEMPLATE, SYSTEM_PROMPT } from "./prompt.js"; // prompt engineering
import dotenv from "dotenv"; // loading .env file variables
import middleware from "./middleware.js";
import cors from "cors"; // cross-origin-resource-sharing
import { prisma } from "./db.js";   // getting prisma client instance
import { MessageRole } from "./generated/prisma/enums.js"; // getting MessageRole enum
dotenv.config(); // loads env variables from .env file
const credentials = {
    TAVILY_API_KEY: process.env.TAVILY_API_KEY || "",
}
const tvlyClient = tavily({ apiKey: credentials.TAVILY_API_KEY });
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY }); // instance of the LLM client

const app = express();
app.use(express.json());
app.use(cors({
    origin:[
        "http://localhost:5173",
        "http://192.168.29.240:5173"
    ],}));

// Auth endpoints : handled by supabase itself
// app.post("/signup",async (req,res)=>{ });
// app.post("/signin",async (req,res)=>{ });

function slugify(title: string): string {
    return title
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9\s-]/g, "")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}
// HTTP endpoints expose to user/client

// Past conversations get
app.get("/conversations", middleware, (req:any, res) => {

    console.log("GET: /conversations ");
    try {
        prisma.conversation.findMany({
            where: {
                userId: req.userId
            },
            select: {
                id: true,
                title: true,
                slug: true
            }
        }).then((conversations) => {
            res.json({ conversations })
        })
    } catch (err) {
        console.error("GET /conversations failed:", err);
        res.status(500).json({ message: "Internal server error" });
    }

});

// Past conversation get
app.get<{ conversationId: string }>("/conversation/:conversationId", middleware, async (req:any, res) => {
    const { conversationId } = req.params;
    console.log("GET: /conversation/:conversationId ", conversationId);
    try {
        const conversation = await prisma.conversation.findFirst({
            where: {
                id: conversationId,
                userId: req.userId
            },
            include: { // populate the messages for the conversation
                messages: { orderBy: { createdAt: "asc" } }
            }
        });

        if (!conversation) {
            console.log("conversation not found");
            res.status(404).json({ message: "conversation not found" });
        }
        res.json({ conversation: conversation });
    } catch (err) {
        console.error("GET /conversation/:id failed:", err);
        res.status(500).json({ message: "Something went wrong" });
    }
});

app.delete("/conversation/:conversationId",  async (req:any, res) => {
    const { conversationId } = req.params;
    const userId = req.userId;
    console.log("DELETE: /conversation/:conversationId ", conversationId);
    try {
        // 1. onDelete Cascade : auto delete all messages associated with the conversation
        // 2. Alternative: Delete messages manually using a transaction
        await prisma.$transaction(async (tx) => {
            await tx.message.deleteMany({
                where: {
                    conversationId: conversationId
                }
            });
            await tx.conversation.delete({
                where: {
                    id: conversationId,
                    userId: userId
                }
            });
        });
        res.json({ message: "conversation deleted successfully" });
    } catch (err) {
        console.error("DELETE /conversation/:id failed:", err);
        res.status(500).json({ message: "Something went wrong" });
    }
});

// when user hit new conversation endpoint
// create new converstaion in db
// add new converstaion to state in FE
// extract user's query from the request
// generate LLM response
// stream the response back to the client

app.post("/apnaGPT_ask",middleware, async (req:any, res) => {
    // 1. extract the query from the request
    const { query} = req.body;
    if(!query || typeof query !== "string" || !query.trim()){
        res.status(400).json({ message: "Missing query" });
        return;
    }


    console.log("POST: /apnaGPT_ask ");
    console.log("query: ", query);

    //2. make sure user has access/credits to hit the endpoint
    // 3. making sure he is authenticated
    //4. web search to gather sources
    console.log("Starting web search...");
    const webSearchResponse = await tvlyClient.search(query);
    const webSearchResults = webSearchResponse.results;
    console.log("WebSearchResults Found ");

    //  Note: it's a fresh conversation.
    // 1st store user's message in the db 
    const conversation = await prisma.conversation.create({
        data: {
            title: query.slice(0, 50),
            slug: slugify(query.slice(0, 50)),
            userId: req.userId,
            messages: {
                create: {
                    content: query,
                    role: "User",
                    userId: req.userId,
                },
            },
        },
    });
    //5. hit LLM to generate a response & get back the response
    // Automatically looks for the GEMINI_API_KEY environment variable
    
    const prompt = PROMPT_TEMPLATE.replace("{WEB_SEARCH_RESULTS}", JSON.stringify(webSearchResults))
    .replace("{USER_QUERY}", query);
    console.log("LLM start processing...");

    let stream;
    console.log("Before Groq API request:", new Date().toISOString());

    try{
        stream = await groq.chat.completions.create({messages: [
            {
                role: "user",
                content: prompt
            },{
                role: "system",
                content: SYSTEM_PROMPT,
            }],
            model: "openai/gpt-oss-20b",
            stream: true
        });
        console.log("Groq API request returned successfully.");
    }catch(err){
        console.log("LLM processing failed");
        return res.status(500).json({ message: "LLM processing failed. Please try again." });
    }
    
    console.log("LLM processing done.");
    // required headers
    res.header('Cache-Control', 'no-cache');
    res.header('Content-Type', 'text/event-stream');
    res.header('X-Conversation-Id', conversation.id);
    // Stream the response back to the client
    let assistantText = ""; // this is the LLM response for storing result into db
     // Note: assistantText will contain 2 things: 1. actual answer 2. follow up questions
    console.log("Streaming response from the model:");
    try {
        for await (const chunk of stream) { // stream is asynchronously sending data
            const content = chunk.choices[0]?.delta?.content; // Extract generated text
            if (content) {
                res.write(content); // Send text to frontend
                assistantText += content; // Store text for database
            }
        }
    } catch (err) {
        console.error("Streaming failed:", err);
        if (!res.writableEnded) {
            res.end();
        }
    }
    console.log("Groq streaming completed.");
    //  don't end here stream object .
    // 6. also stream back the sources and follow up questions
    // 6. Stream sources to client and prepare them for DB

    const sources = `<SOURCES>
    ${webSearchResults.map(result => JSON.stringify({
        title: result.title,
        url: result.url,
    })).join("\n")}
    </SOURCES>`;

    res.write(sources);

    console.log("Sources prepared:", sources);
    // The problem is that res.write() has already started sending the response to the client. 
    // Express cannot then send a second JSON response with res.json().
    // res.json({ // This is not needed as we are using SSE -->
    //     "message":"success"
    // });   
   
    //  store LLM's response back to db
    const message = await prisma.message.create({
        data: {
            content: assistantText + sources,
            role: "Model",
            conversationId: conversation.id,
            userId: req.userId,
        }
    }); 
     // 7. close the event stream.
    // Stream finished — close the response.
    res.end();
    console.log("message sent: ", message);
});

// when user does a follow up question, we need to send the follow up question to the LLM
app.post("/apnaGPT_ask/follow_up", middleware, async (req:any, res) => {

    const query = req.body.query;
    const conversationId = req.body.conversationId;
    console.log("POST: /apnaGPT_ask/follow_up ");
    console.log("query: ", query);
    console.log("conversationId: ", conversationId);
    if (typeof query !== "string" || !query.trim() || typeof conversationId !== "string" || !conversationId.trim()) {
        res.status(400).json({ message: "Missing query or conversationId" });
        return;
    }
    // 1. get the existing chat from db and scoped to the user
    const conversation = await prisma.conversation.findFirst({
        where: {
            id: conversationId,
            userId: req?.userId // only currently logged in user can access his own conversation
        },
        include: {
            messages: { orderBy: { createdAt: "asc" } }
        }
    });
    if(!conversation){
        console.log("conversation not found for follow-up questions: \n");
        res.status(404).json({ message: "conversation not found" });
        return;
    }
    console.log("conversation FOUND for follow-up questions: \n");
    // store the user's query message to the db
    const message = await prisma.message.create({
        data: {
            content: query,
            role: "User",
            conversationId: conversation.id,
            userId: req.userId,
        }
    });

    // Fresh web search for the follow up queries :-
    const webSearchResponse = await tvlyClient.search(query);
    const webSearchResults = webSearchResponse.results;
    console.log("webSearchResults: ", webSearchResults);

    // 2. forward the full history(full context) to the LLM
    const history = conversation.messages.map(m => ({
        role: m.role === "User" ? "user" : "model",
        content: m.content
    }));
    
    const userPrompt = PROMPT_TEMPLATE.replace("{WEB_SEARCH_RESULTS}", JSON.stringify(webSearchResults))
        .replace("{USER_QUERY}", query);
    const historySteps = conversation.messages.map((message) => ({
        type: message.role === "User" ? "user_input" : "model_output",
        content: [
            {
                type: "text",
                text: message.content,
            },
        ],
    }));    

const input = [
    ...historySteps,
    {
        type: "user_input",
        content: [
            {
                type: "text",
                text: userPrompt,
            },
        ],
    },
];
    // ye puri history LLM ko dedo so that usko context samjh aa jaye 
    // isliye dusra input prompt banana padega ab:
    // new web search results with same query 
    

    // 2.5 : TODO : context enginerring : compressing long history and give it to the LLM

    console.log("history: ",history);
    let stream;
    try{
        stream = await groq.chat.completions.create({messages: [
            {
                role: "user",
                content: input.map(step => step.content.map(c => c.text).join("\n")).join("\n")
            },{
                role: "system",
                content: SYSTEM_PROMPT,
            }],
            model: "openai/gpt-oss-20b",
            stream: true
        });
        console.log("Groq API request returned successfully.");
    }catch(err){
        console.log("LLM processing failed");
        return res.status(500).json({ message: "LLM processing failed. Please try again." });
    }
    // required headers
    res.header('Cache-Control', 'no-cache');
    res.header('Content-Type', 'text/event-stream');
    res.header('X-Conversation-Id', conversation.id);

    // // 3.  Stream back the response to the client
    let assistantText = "";
    try {
        for await (const chunk of stream) { // stream is asynchronously sending data
            const content = chunk.choices[0]?.delta?.content; // Extract generated text
            if (content) {
                res.write(content); // Send text to frontend
                assistantText += content; // Store text for database
            }
        }
    } catch (err) {
        console.error("Streaming failed:", err);
        if (!res.writableEnded) {
            res.end();
        }
    }
    //  don't end here stream object .
    // 6. also stream back the sources and follow up questions
    // 6. Stream sources to client and prepare them for DB
    const sources = `<SOURCES>
    ${webSearchResults.map(result => JSON.stringify({
        title: result.title,
        url: result.url,
    })).join("\n")}
    </SOURCES>`;

    res.write(sources);

    console.log("Sources prepared:", sources);
    // // message to the db 
    await prisma.message.create({
        data: {
            content: assistantText + sources,
            role: "Model",
            conversationId: conversation.id,
            userId: req.userId,
        }
    });
    console.log("FOLLOW_UP RESPONSE sent: ", message);
    res.end();
});  

app.listen(8080, "0.0.0.0",() => {
    console.log("Server is running on port 8080");
}); 