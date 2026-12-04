import "dotenv/config";
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HumanMessage } from "langchain";

import { initializeVectorDB } from "./rag.js";
import { getAgent } from "./agent.js";

// 1. Server Configuration
const app = express();
const port = Number(process.env.PORT) || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(express.json());

// Ensure API keys are synced
if (process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) {
  process.env.GOOGLE_API_KEY = process.env.GEMINI_API_KEY;
}
if (process.env.GOOGLE_API_KEY && !process.env.GEMINI_API_KEY) {
  process.env.GEMINI_API_KEY = process.env.GOOGLE_API_KEY;
}

// Initialize Vector Database on startup
await initializeVectorDB();

// 2. Uploads Directory Setup
const uploadsDir = path.resolve("./uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const allowedTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

// In-memory thread metadata store for UI conversation list
const memoryThreads = [];

function listThreads() {
  return memoryThreads;
}

function findThread(id) {
  return memoryThreads.find((t) => t._id === id) || null;
}

function createThread(title) {
  const thread = {
    _id: randomUUID(),
    title: title?.trim() || `Trip Chat ${memoryThreads.length + 1}`,
    createdAt: new Date(),
  };
  memoryThreads.push(thread);
  return thread;
}

function updateThreadTitleIfDefault(id, candidateText) {
  const existing = findThread(id);
  if (!existing) return undefined;

  const isDefault =
    existing.title === "New Trip" ||
    /^Trip Chat \d+$/.test(existing.title) ||
    /^محادثة \d+$/.test(existing.title);

  if (!isDefault) return existing.title;

  const cleaned = candidateText.replace(/\s+/g, " ").trim();
  if (!cleaned) return existing.title;

  const nextTitle =
    cleaned.length > 42 ? `${cleaned.slice(0, 42).trim()}…` : cleaned;
  existing.title = nextTitle;
  return nextTitle;
}

// 3. API Routes
app.get("/api/threads", (_req, res) => {
  res.json(listThreads());
});

app.post("/api/threads", (_req, res) => {
  const thread = createThread();
  res.status(201).json(thread);
});

app.get("/api/threads/:threadId/messages", async (req, res) => {
  const id = req.params.threadId;
  const thread = findThread(id);
  if (!thread) {
    return res.status(404).json({ error: "المحادثة غير موجودة" });
  }

  try {
    const agent = await getAgent();
    const state = await agent.getState({
      configurable: { thread_id: id },
    });
    const messages = state?.values?.messages || [];

    res.json(
      messages.map((m) => {
        const isHuman = m.getType() === "human";
        let textContent = "";
        if (typeof m.content === "string") {
          textContent = m.content;
        } else if (Array.isArray(m.content)) {
          textContent = m.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join(" ");
        }
        return {
          role: isHuman ? "user" : "assistant",
          text: textContent || JSON.stringify(m.content),
          fileName: m.additional_kwargs?.fileName,
          structuredResponse: m.additional_kwargs?.structuredResponse || null,
        };
      })
    );
  } catch (err) {
    res.json([]);
  }
});

app.post("/api/chat", upload.single("file"), async (req, res, next) => {
  try {
    const { thread_id, message = "" } = req.body || {};
    const file = req.file;

    if (!thread_id || typeof thread_id !== "string") {
      return res.status(400).json({ error: "معرف المحادثة مطلوب" });
    }

    let thread = findThread(thread_id);
    if (!thread) {
      thread = createThread(message);
    }

    if (!message.trim() && !file) {
      return res.status(400).json({ error: "اكتب رسالة أو ارفع ملفًا" });
    }

    if (file && (!allowedTypes.includes(file.mimetype) || !file.size)) {
      return res.status(400).json({ error: "ارفع صورة أو PDF صالح" });
    }

    const title = updateThreadTitleIfDefault(
      thread_id,
      message.trim() || file?.originalname || "Trip plan"
    );

    const contentBlocks = [
      {
        type: "text",
        text: message.trim() || "Plan a wonderful trip based on this attachment.",
      },
    ];

    if (file) {
      contentBlocks.push({
        type: file.mimetype === "application/pdf" ? "file" : "image",
        mimeType: file.mimetype,
        data: file.buffer.toString("base64"),
      });
    }

    const humanMessage = new HumanMessage({
      content: contentBlocks,
      additional_kwargs: {
        fileName: file?.originalname,
      },
    });

    const agent = await getAgent();
    const result = await agent.invoke(
      { messages: [humanMessage] },
      { configurable: { thread_id }, recursionLimit: 50 }
    );

    const lastMsg = result.messages?.at(-1);
    let replyText = "";
    let structuredData = null;

    if (result.structuredResponse) {
      structuredData = result.structuredResponse;
      replyText = JSON.stringify(structuredData, null, 2);
    } else if (lastMsg) {
      if (typeof lastMsg.content === "string") {
        replyText = lastMsg.content;
      } else if (Array.isArray(lastMsg.content)) {
        replyText = lastMsg.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join(" ");
      }
      try {
        const parsed = JSON.parse(replyText);
        if (parsed && typeof parsed === "object") {
          structuredData = parsed;
        }
      } catch {
        // Not JSON
      }
    }

    res.json({
      thread_id,
      title,
      reply: replyText,
      structuredResponse: structuredData,
    });
  } catch (error) {
    console.error("Chat error:", error);
    next(error);
  }
});

// 4. Serve Frontend
const distPath = path.resolve(__dirname, "../dist");
if (process.env.NODE_ENV === "production" && fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distPath, "index.html"));
  });
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "spa",
    root: path.resolve(__dirname, ".."),
  });
  app.use(vite.middlewares);
}

// 5. Error Handler
app.use((err, _req, res, _next) => {
  console.error(err.stack || err.message);
  res.status(500).json({ error: err.message || "حدث خطأ داخلي في الخادم" });
});

// 6. Start Server
app.listen(port, "0.0.0.0", () => {
  console.log(`Tripora Agent RAG Server running at http://localhost:${port}`);
});
