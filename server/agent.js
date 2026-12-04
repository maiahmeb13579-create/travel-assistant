import "dotenv/config";
import { z } from "zod";
import { tavily } from "@tavily/core";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { ChatGoogle } from "@langchain/google";
import {
  createAgent,
  providerStrategy,
  tool,
  summarizationMiddleware,
  modelCallLimitMiddleware,
  toolCallLimitMiddleware,
  toolRetryMiddleware,
  modelFallbackMiddleware,
} from "langchain";
import { searchTravelGuide } from "./rag.js";

const tavilyApiKey = process.env.TAVILY_API_KEY || "tvly-placeholder";
const tvly = tavily({ apiKey: tavilyApiKey });

export const checkpointer = SqliteSaver.fromConnString("./mydata.db");

export const searchRestaurant = tool(
  async ({ query, city }) => {
    const search = `${query} restaurant in ${city}`;
    try {
      const response = await tvly.search(search, {
        maxResults: 3,
        includeAnswer: true,
      });
      return JSON.stringify({
        answer: response.answer,
        results: (response.results || []).map((item) => ({
          url: item.url,
          title: item.title,
          content: item.content,
        })),
      });
    } catch (err) {
      return JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
    }
  },
  {
    name: "search_restaurant",
    description: "Find restaurant information based on query and city using web search.",
    schema: z.object({
      query: z.string().describe("Query for restaurant search"),
      city: z.string().describe("City to search restaurant in"),
    }),
  }
);

export const outputFormat = z.object({
  city: z.string().describe("Name of the target travel city (e.g., Aswan, Luxor, Alexandria)"),
  budget: z.string().describe("Suggested total budget / cost needed for this trip"),
  places: z.array(
    z.object({
      name: z.string().describe("Name of the tourist attraction or place"),
      description: z.string().describe("Short description of the place"),
      latitude: z.number().nullable().describe("Latitude coordinate if available"),
      longitude: z.number().nullable().describe("Longitude coordinate if available"),
      source_page: z.number().optional().nullable().describe("Cited PDF page number from travel guide"),
    })
  ).describe("Suggested places and tourist attractions to visit"),
  additional_info: z.string().describe("Best time to visit, duration, local tips, or intercity transit guidance"),
});

export const systemPrompt = `
You are an expert Egypt travel and tourism assistant and tour planner.
You have access to the official Egypt Travel Guide PDF via the search_travel_guide tool.
When asked about travel destinations or itineraries in Egypt (Aswan, Luxor, Alexandria), call search_travel_guide ONCE, then immediately synthesize the final structured answer. Do not loop or make repetitive tool calls.
Return your response conforming strictly to the requested structured output format containing:
- city: Target travel city
- budget: Suggested budget or cost
- places: List of attractions with name, description, latitude, longitude, and source_page
- additional_info: Travel tips, best season, transit, and page citations
`;

let cachedAgent = null;

export async function getAgent() {
  if (cachedAgent) return cachedAgent;

  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || "";
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY or GOOGLE_API_KEY");
  }

  const llm = new ChatGoogle({
    apiKey,
    model: "gemini-3.5-flash-lite",
    temperature: 0.5,
    maxRetries: 2,
  });

  cachedAgent = createAgent({
    model: llm,
    checkpointer: checkpointer,
    systemPrompt: systemPrompt,
    responseFormat: providerStrategy(outputFormat),
    tools: [searchTravelGuide, searchRestaurant],
    middleware: [
      toolCallLimitMiddleware({
        toolName: "search_travel_guide",
        runLimit: 2,
        exitBehavior: "continue",
      }),
      modelCallLimitMiddleware({
        runLimit: 4,
        exitBehavior: "end",
      }),
      summarizationMiddleware({
        model: llm,
        trigger: { tokens: 2500 },
        keep: { messages: 4 },
      }),
      toolRetryMiddleware({
        maxRetries: 1,
        backoffFactor: 1.5,
        initialDelayMs: 300,
      }),
      modelFallbackMiddleware("google:gemini-3.1-flash-lite"),
    ],
  });

  return cachedAgent;
}
