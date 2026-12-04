import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Compass,
  FileText,
  Loader2,
  MapPin,
  Menu,
  MessageSquare,
  Paperclip,
  Plus,
  Wallet,
  X,
  ExternalLink,
  Calendar,
  Globe,
} from "lucide-react";

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);
const MAX_FILE_SIZE = 5 * 1024 * 1024;

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function App() {
  const [threads, setThreads] = useState([]);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [input, setInput] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState(null);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [error, setError] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedMapPlace, setSelectedMapPlace] = useState(null);

  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);
  const messagesEndRef = useRef(null);

  const activeThread = threads.find((t) => t._id === activeThreadId) || null;
  const headerTitle = activeThread ? activeThread.title : "New Trip";

  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch("/api/threads");
      if (!res.ok) return;
      const data = await res.json();
      setThreads(data);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
    };
  }, [filePreviewUrl]);

  const clearSelectedFile = useCallback(() => {
    setSelectedFile(null);
    setFilePreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  const handleFilePick = useCallback((file) => {
    if (!file) return;
    setError(null);

    if (!ALLOWED_TYPES.has(file.type)) {
      setError("Please attach a JPEG, PNG, WebP image, or PDF document.");
      return;
    }

    if (file.size === 0 || file.size > MAX_FILE_SIZE) {
      setError("File must be non-empty and under 5 MB.");
      return;
    }

    setFilePreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
    });
    setSelectedFile(file);
  }, []);

  const handleNewChat = useCallback(async () => {
    if (isSending) return;
    setError(null);
    setSidebarOpen(false);
    try {
      const res = await fetch("/api/threads", { method: "POST" });
      if (!res.ok) throw new Error("Failed to create thread");
      const created = await res.json();
      setThreads((prev) => [...prev, created]);
      setActiveThreadId(created._id);
      setMessages([]);
    } catch {
      setActiveThreadId(null);
      setMessages([]);
    }
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 50);
  }, [isSending]);

  const handleSelectThread = useCallback(
    async (threadId) => {
      if (isSending) return;
      setSidebarOpen(false);
      setError(null);
      setActiveThreadId(threadId);
      setIsLoadingMessages(true);

      try {
        const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/messages`);
        if (!res.ok) throw new Error("Could not load conversation.");
        const data = await res.json();

        setMessages(
          data.map((m, idx) => ({
            id: `${threadId}-${idx}`,
            role: m.role,
            text: m.text,
            fileName: m.fileName,
            structuredResponse: m.structuredResponse,
          }))
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load messages.");
      } finally {
        setIsLoadingMessages(false);
      }
    },
    [isSending]
  );

  const handleSend = useCallback(async () => {
    const trimmed = input.trim();
    if ((!trimmed && !selectedFile) || isSending) return;

    setError(null);
    setIsSending(true);

    const fileToSend = selectedFile;
    const localImageUrl =
      fileToSend && fileToSend.type.startsWith("image/")
        ? URL.createObjectURL(fileToSend)
        : undefined;

    let targetThreadId = activeThreadId;
    if (!targetThreadId) {
      try {
        const createRes = await fetch("/api/threads", { method: "POST" });
        if (createRes.ok) {
          const created = await createRes.json();
          targetThreadId = created._id;
          setActiveThreadId(created._id);
          setThreads((prev) => [...prev, created]);
        }
      } catch {
        targetThreadId = `temp-${Date.now()}`;
      }
    }

    const userMsgId = `user-${Date.now()}`;
    const assistantMsgId = `assistant-${Date.now()}`;

    const userMessage = {
      id: userMsgId,
      role: "user",
      text: trimmed || (fileToSend ? "Plan a trip based on this attachment." : ""),
      fileName: fileToSend?.name,
      previewUrl: localImageUrl,
    };

    setMessages((prev) => [
      ...prev,
      userMessage,
      { id: assistantMsgId, role: "assistant", text: "Planning your journey with Tripora Agent..." },
    ]);

    setInput("");
    clearSelectedFile();
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }

    try {
      const formData = new FormData();
      formData.append("thread_id", targetThreadId || "default");
      formData.append("message", trimmed);
      if (fileToSend) {
        formData.append("file", fileToSend);
      }

      const res = await fetch("/api/chat", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        let errText = "Request failed.";
        try {
          const errJson = await res.json();
          if (errJson.error) errText = errJson.error;
        } catch {
          // Ignore
        }
        throw new Error(errText);
      }

      const data = await res.json();

      if (data.title && targetThreadId) {
        const updatedTitle = data.title;
        setThreads((prev) =>
          prev.map((t) => (t._id === targetThreadId ? { ...t, title: updatedTitle } : t))
        );
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: data.reply,
                structuredResponse: data.structuredResponse,
              }
            : m
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Something went wrong. Try again.";
      setError(msg);
      setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
    } finally {
      setIsSending(false);
    }
  }, [activeThreadId, clearSelectedFile, input, isSending, selectedFile]);

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleFilePick(file);
          break;
        }
      }
    }
  };

  return (
    <div
      className="relative flex h-full w-full flex-col bg-[#121212] text-[#E4E4E7]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleFilePick(file);
      }}
    >
      {/* Top Bar matching Tripora design */}
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-[#27272A] bg-[#121212] px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label="Toggle conversations"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#A1A1AA] transition-colors hover:bg-[#27272A] hover:text-[#FAFAFA] cursor-pointer"
          >
            <Menu className="h-5 w-5" strokeWidth={1.8} />
          </button>
          
          <div className="flex items-center gap-2 rounded-full bg-[#1A2E26] px-3 py-1 text-xs font-medium text-[#4ADE80] border border-[#234E3B]">
            <span className="h-2 w-2 rounded-full bg-[#4ADE80] animate-pulse" />
            <span>Online</span>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-lg font-bold tracking-tight text-[#FAFAFA]">
            Tripora
          </span>
          <button
            type="button"
            onClick={() => void handleNewChat()}
            disabled={isSending}
            aria-label="New chat"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A] transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 transition-opacity"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Slide-over Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[280px] flex-col border-r border-[#27272A] bg-[#18181B] transition-transform duration-200 ease-out ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        aria-label="Conversations"
      >
        <div className="flex h-16 items-center justify-between border-b border-[#27272A] px-4">
          <span className="text-[14px] font-semibold text-[#FAFAFA]">
            Tripora Itineraries
          </span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] transition-colors hover:bg-[#27272A] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-3">
          <button
            type="button"
            onClick={() => void handleNewChat()}
            className="flex w-full items-center gap-2 rounded-lg border border-[#27272A] bg-[#27272A]/50 px-3 py-2 text-[13.5px] font-medium text-[#FAFAFA] transition-colors hover:bg-[#27272A] cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#A1A1AA]" />
            <span>New trip plan</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
          {threads.length === 0 ? (
            <p className="px-2 py-4 text-[13px] text-[#A1A1AA]">
              No saved trips yet. Ask about any destination!
            </p>
          ) : (
            [...threads].reverse().map((thread) => {
              const isActive = thread._id === activeThreadId;
              return (
                <button
                  key={thread._id}
                  type="button"
                  onClick={() => void handleSelectThread(thread._id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[13.5px] transition-colors cursor-pointer ${
                    isActive
                      ? "bg-[#27272A] font-medium text-[#FAFAFA]"
                      : "text-[#A1A1AA] hover:bg-[#27272A]/50 hover:text-[#FAFAFA]"
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#71717A]" strokeWidth={1.8} />
                  <span dir="auto" className="truncate">
                    {thread.title}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Viewport */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        {isLoadingMessages ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#71717A]" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center max-w-lg mx-auto">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#1F1F23] text-[#4ADE80] border border-[#27272A]">
              <Compass className="h-8 w-8" />
            </div>
            <h2 className="text-3xl font-bold tracking-tight text-[#FAFAFA]">
              Where to next with Tripora?
            </h2>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-4xl space-y-6">
            {messages.map((msg) =>
              msg.role === "user" ? (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl bg-[#1F1F23] border border-[#27272A] px-4 py-3 text-[15px] leading-[1.6] text-[#FAFAFA]">
                    {msg.previewUrl && (
                      <img
                        src={msg.previewUrl}
                        alt={msg.fileName || "Attachment"}
                        className="mb-2.5 max-h-60 rounded-xl object-cover"
                      />
                    )}
                    {!msg.previewUrl && msg.fileName && (
                      <div className="mb-2 flex items-center gap-2 rounded-lg bg-[#27272A] px-2.5 py-1.5 text-[13px] text-[#E4E4E7]">
                        <FileText className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                        <span className="truncate">{msg.fileName}</span>
                      </div>
                    )}
                    <p dir="auto" className="whitespace-pre-wrap">{msg.text}</p>
                  </div>
                </div>
              ) : (
                <div key={msg.id} className="flex justify-start w-full">
                  <div className="w-full space-y-4">
                    {/* Render Structured Travel Card matching Tripora dark UI */}
                    {msg.structuredResponse ? (
                      <div className="rounded-2xl border border-[#27272A] bg-[#18181B] p-6 shadow-xl space-y-6">
                        {/* Header: City & Budget */}
                        <div className="space-y-3 border-b border-[#27272A] pb-5">
                          <div className="inline-flex items-center gap-2 rounded-lg bg-[#1F1F23] border border-[#27272A] px-3 py-1.5 text-sm font-medium text-[#FAFAFA]">
                            <Compass className="h-4 w-4 text-[#4ADE80]" />
                            <span>City: {msg.structuredResponse.city}</span>
                          </div>

                          <div className="flex items-start gap-2.5 rounded-xl bg-[#1F1F23] border border-[#27272A] p-4 text-[14px] text-[#D4D4D8] leading-relaxed">
                            <Wallet className="h-5 w-5 shrink-0 text-[#4ADE80] mt-0.5" />
                            <div>
                              <span className="font-semibold text-[#FAFAFA]">Budget: </span>
                              <span>{msg.structuredResponse.budget}</span>
                            </div>
                          </div>
                        </div>

                        {/* Suggested Places Section */}
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-[12px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                              SUGGESTED PLACES ({msg.structuredResponse.places.length})
                            </h4>
                          </div>

                          <div className="grid gap-4 sm:grid-cols-2">
                            {msg.structuredResponse.places.map((place, idx) => {
                              const hasCoords =
                                place.latitude !== null && place.longitude !== null;
                              
                              const mapsUrl = hasCoords
                                ? `https://www.google.com/maps/search/?api=1&query=${place.latitude},${place.longitude}`
                                : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                                    `${place.name} ${msg.structuredResponse?.city || ""}`
                                  )}`;

                              return (
                                <div
                                  key={idx}
                                  className="flex flex-col justify-between rounded-xl border border-[#27272A] bg-[#1F1F23] p-4 transition-all hover:border-[#3F3F46]"
                                >
                                  <div>
                                    <div className="flex items-start justify-between gap-2">
                                      <h5 className="font-semibold text-[#FAFAFA] text-[15px]">
                                        {place.name}
                                      </h5>
                                      <button
                                        type="button"
                                        onClick={() => setSelectedMapPlace(place)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#27272A] px-2.5 py-1 text-xs font-medium text-[#4ADE80] hover:bg-[#3F3F46] transition-colors cursor-pointer"
                                      >
                                        <span>Maps</span>
                                        <ExternalLink className="h-3 w-3" />
                                      </button>
                                    </div>
                                    <p className="mt-2 text-[13px] text-[#A1A1AA] leading-relaxed line-clamp-3">
                                      {place.description}
                                    </p>
                                  </div>

                                  <div className="mt-4 flex items-center justify-between border-t border-[#27272A] pt-3 text-[12px] text-[#71717A]">
                                    <div className="flex items-center gap-2 font-mono">
                                      <div className="flex items-center gap-1">
                                        <MapPin className="h-3.5 w-3.5 text-[#4ADE80]" />
                                        <span>
                                          {hasCoords
                                            ? `${place.latitude?.toFixed(4)}, ${place.longitude?.toFixed(4)}`
                                            : "Coordinates pending"}
                                        </span>
                                      </div>
                                      {place.source_page && (
                                        <span className="rounded bg-[#27272A] px-1.5 py-0.5 text-[11px] font-sans text-[#4ADE80]">
                                          PDF p. {place.source_page}
                                        </span>
                                      )}
                                    </div>
                                    <a
                                      href={mapsUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-xs text-[#4ADE80] hover:underline flex items-center gap-1"
                                    >
                                      <span>Open GPS</span>
                                      <Globe className="h-3 w-3" />
                                    </a>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Additional Info */}
                        {msg.structuredResponse.additional_info && (
                          <div className="rounded-xl bg-[#1F1F23] border border-[#27272A] p-4 text-[14px] text-[#D4D4D8] leading-relaxed">
                            <div className="mb-1.5 flex items-center gap-2 font-semibold text-[#FAFAFA]">
                              <Calendar className="h-4 w-4 text-[#4ADE80]" />
                              <span>Travel Tips & Additional Details</span>
                            </div>
                            <p>{msg.structuredResponse.additional_info}</p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl bg-[#18181B] p-5 border border-[#27272A] text-[15px] leading-relaxed text-[#FAFAFA] whitespace-pre-wrap">
                        {msg.text}
                      </div>
                    )}
                  </div>
                </div>
              )
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </main>

      {/* Interactive Map Modal */}
      {selectedMapPlace && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setSelectedMapPlace(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-[#27272A] bg-[#18181B] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
              <div className="flex items-center gap-2">
                <MapPin className="h-5 w-5 text-[#4ADE80]" />
                <h3 className="text-lg font-bold text-[#FAFAFA]">{selectedMapPlace.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMapPlace(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#27272A] hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="h-[360px] w-full overflow-hidden rounded-xl border border-[#27272A] bg-[#121212]">
              {selectedMapPlace.latitude !== null && selectedMapPlace.longitude !== null ? (
                <iframe
                  title={selectedMapPlace.name}
                  width="100%"
                  height="100%"
                  frameBorder="0"
                  style={{ border: 0 }}
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${
                    selectedMapPlace.longitude - 0.015
                  }%2C${selectedMapPlace.latitude - 0.015}%2C${
                    selectedMapPlace.longitude + 0.015
                  }%2C${selectedMapPlace.latitude + 0.015}&layer=mapnik&marker=${
                    selectedMapPlace.latitude
                  }%2C${selectedMapPlace.longitude}`}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-[#A1A1AA]">
                  Map coordinates not available for this location.
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-xs text-[#A1A1AA] pt-1">
              <span>Latitude: {selectedMapPlace.latitude}, Longitude: {selectedMapPlace.longitude}</span>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${selectedMapPlace.latitude},${selectedMapPlace.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#4ADE80] hover:underline flex items-center gap-1 font-medium"
              >
                <span>Open in Google Maps</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Drag & Drop Overlay */}
      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-[2px]">
          <div className="rounded-2xl border border-dashed border-[#4ADE80] bg-[#18181B] px-8 py-6 text-center shadow-sm">
            <p className="text-[15px] font-medium text-[#FAFAFA]">
              Drop your travel photo or PDF here
            </p>
            <p className="mt-1 text-[13px] text-[#A1A1AA]">JPEG, PNG, WebP, or PDF up to 5 MB</p>
          </div>
        </div>
      )}

      {/* Composer matching Tripora design */}
      <footer className="shrink-0 bg-[#121212] px-4 pb-6 pt-3">
        <div className="mx-auto w-full max-w-4xl">
          {error && (
            <div className="mb-2.5 flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/40 px-3.5 py-2 text-[13.5px] text-red-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="ml-3 rounded p-0.5 hover:bg-red-900/40 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-[#27272A] bg-[#18181B] shadow-lg transition-colors focus-within:border-[#3F3F46]">
            {selectedFile && (
              <div className="flex items-center justify-between border-b border-[#27272A] px-3.5 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  {filePreviewUrl ? (
                    <img
                      src={filePreviewUrl}
                      alt={selectedFile.name}
                      className="h-10 w-10 shrink-0 rounded-lg object-cover border border-[#27272A]"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#27272A] text-[#A1A1AA]">
                      <FileText className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-[#FAFAFA]">
                      {selectedFile.name}
                    </p>
                    <p className="text-[12px] text-[#A1A1AA]">{formatFileSize(selectedFile.size)}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearSelectedFile}
                  aria-label="Remove attachment"
                  className="ml-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#A1A1AA] transition-colors hover:bg-[#27272A] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-3 px-4 py-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0])}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isSending}
                aria-label="Attach travel photo or PDF"
                title="Attach photo or PDF (max 5 MB)"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#A1A1AA] transition-colors hover:bg-[#27272A] hover:text-[#FAFAFA] disabled:opacity-50 cursor-pointer"
              >
                <Paperclip className="h-5 w-5" strokeWidth={1.8} />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder="Message Tripora..."
                dir="auto"
                className="max-h-40 flex-1 resize-none bg-transparent py-1 text-[15px] leading-6 text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none"
              />

              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={(!input.trim() && !selectedFile) || isSending}
                aria-label="Send message"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                  (input.trim() || selectedFile) && !isSending
                    ? "bg-[#4ADE80] text-[#121212] hover:bg-[#22C55E] cursor-pointer font-semibold"
                    : "bg-[#27272A] text-[#71717A] cursor-default"
                }`}
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#121212]" />
                ) : (
                  <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.5} />
                )}
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
