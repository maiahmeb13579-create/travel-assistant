import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import * as lancedb from "@lancedb/lancedb";
import { tool } from "langchain";

const PDF_PATH = path.resolve("./egypt_travel_guide.pdf");
const DB_FOLDER = path.resolve("./lancedb");
const TABLE_NAME = "egypt_travel_guide";

let vectorDb = null;
let guideTable = null;
let embeddingsInstance = null;

export async function initializeVectorDB() {
  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || "";
  try {
    embeddingsInstance = new GoogleGenerativeAIEmbeddings({
      apiKey,
      model: "gemini-embedding-2",
    });

    if (!fs.existsSync(DB_FOLDER)) {
      fs.mkdirSync(DB_FOLDER, { recursive: true });
    }

    vectorDb = await lancedb.connect(DB_FOLDER);
    const tables = await vectorDb.tableNames();

    if (tables.includes(TABLE_NAME)) {
      guideTable = await vectorDb.openTable(TABLE_NAME);
    } else {
      if (!fs.existsSync(PDF_PATH)) {
        console.warn("Warning: Egypt travel guide PDF not found at", PDF_PATH);
        return;
      }

      const loader = new PDFLoader(PDF_PATH);
      const rawDocs = await loader.load();

      const splitter = new RecursiveCharacterTextSplitter({
        chunkSize: 400,
        chunkOverlap: 50,
      });

      const chunks = (await splitter.splitDocuments(rawDocs)).filter(
        (d) => d.pageContent && d.pageContent.trim().length > 0
      );

      const texts = chunks.map((d) => d.pageContent);
      const vectors = await embeddingsInstance.embedDocuments(texts);

      const rows = chunks
        .map((d, i) => ({
          text: d.pageContent,
          page: d.metadata?.loc?.pageNumber ?? d.metadata?.pageNumber ?? 1,
          vector: vectors[i],
        }))
        .filter((row) => Array.isArray(row.vector) && row.vector.length > 0);

      if (rows.length > 0) {
        guideTable = await vectorDb.createTable(TABLE_NAME, rows);
      }
    }
  } catch (err) {
    console.error("Error initializing LanceDB vector database:", err);
  }
}

export const searchTravelGuide = tool(
  async ({ query }) => {
    if (!guideTable || !embeddingsInstance) {
      return JSON.stringify({ error: "Vector database not initialized." });
    }
    try {
      const vec = await embeddingsInstance.embedQuery(query);
      const hits = await guideTable.vectorSearch(vec).limit(3).toArray();
      return JSON.stringify(
        hits.map((item) => ({
          text: item.text,
          page: item.page,
        }))
      );
    } catch (err) {
      return JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
    }
  },
  {
    name: "search_travel_guide",
    description: "Search the official Egypt Travel Guide PDF for places, itineraries, historical landmarks, coordinates, and local tips with page citations.",
    schema: z.object({
      query: z.string().describe("Search query for travel destinations, itineraries, or tips in Egypt"),
    }),
  }
);
