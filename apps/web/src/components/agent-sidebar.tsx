/**
 * The agent's sidebar (PLAN.md section 15), on the right of every page, beside the details,
 * while AI is on (Settings, under AI; routes/_site.tsx leaves it out otherwise).
 * It talks to /agent/chat with TanStack AI's useChat, and runs the one client tool,
 * show_view, by opening the view. Tool calls show as short steps ("Searched 12 items",
 * "Drafted 3 changes" with a link to the item), and "Thinking…" while the model reasons;
 * its reasoning text is never shown.
 *
 * Conversations are stored through the api after each answer, so a reload or another
 * device picks up the last one, and earlier ones are a click away. Each question can
 * carry what's on screen (the page, its filters, the selected item), so the agent knows
 * what "this" is. That's off until the round eye before the message box turns it on.
 *
 * Built like the details' sidebar (resizable-sidebar.tsx): shadcn's Sidebar, in the layout
 * at every window size, collapsing in place to a strip and resized from its left edge.
 *
 * "/clear" in the message box starts a new conversation, as the button does; the model never
 * sees it (lib/agent-commands.ts).
 *
 * The agent drafts and never writes: its drafts wait in each item's details for me.
 *
 * This file is the shell: the sidebar, its header and history, the conversation and the message
 * box. Stored conversations are in lib/agent-conversations.ts, a message in agent-messages.tsx,
 * and the steps a tool call shows as in agent-steps.tsx.
 */
import { QueryTextError, showViewInputSchema, showViewOutputSchema, viewOpened, viewSpecFromInput, type ShowViewInput, type ViewSpec } from "@planner/core";
import { toolDefinition } from "@tanstack/ai";
import { clientTools, fetchServerSentEvents, useChat, type UIMessage } from "@tanstack/ai-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUp, Bot, Check, Loader2, MessageSquareMore, Square, SquarePen, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { AssistantMessage, ShareScreenButton, UserMessage } from "@/components/agent-messages";
import { FieldPill } from "@/components/pill";
import { CollapseButton, CollapsedRail, ResizableSidebar, ResizableSidebarProvider, type SidebarWidths } from "@/components/resizable-sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarContent, SidebarFooter, SidebarHeader } from "@/components/ui/sidebar";
import { Textarea } from "@/components/ui/textarea";
import { agentCommand } from "@/lib/agent-commands";
import { agentExamples } from "@/lib/agent-examples";
import { errorText, fresh, fromStored, startingConversation, THREAD_KEY, useSavedConversation, type Conversation } from "@/lib/agent-conversations";
import { stopAgentTurn } from "@/lib/agent-writing";
import { api, ApiError } from "@/lib/api";
import { useAskAgent } from "@/lib/ask-agent";
import { useChanges } from "@/lib/changes";
import { timeAgo } from "@/lib/format";
import { useFocusId } from "@/lib/details";
import { queryKeys, useItem, useMeta } from "@/lib/queries";
import { useQueryNames } from "@/lib/query-names";
import { remember, remembered } from "@/lib/remembered";
import { useScreenContext } from "@/lib/screen";
import { toSearch } from "@/lib/view-spec";
import { cn } from "@/lib/utils";

/** The browser's half of the agent's show_view tool. Its name and input match the agent's definition. */
const showViewDef = toolDefinition({
  name: "show_view",
  description: "Opens a view for the person.",
  inputSchema: showViewInputSchema,
  outputSchema: z.union([showViewOutputSchema, z.object({ error: z.string() })]),
});

// ---------------------------------------------------------------------------
// Whether it's open, how wide, the conversation and sharing, remembered in this browser
// ---------------------------------------------------------------------------

const OPEN_KEY = "planner.chat.open";
const SHARE_KEY = "planner.chat.shareScreen";
const WIDTHS: SidebarWidths = { key: "planner.chat.width", usual: 400, min: 320, max: 720 };

// ---------------------------------------------------------------------------
// The sidebar
// ---------------------------------------------------------------------------

/**
 * Collapsed, the agent is a strip on the window's right edge, beside the details' strip,
 * and expands from there. The conversation stays mounted either way, so an answer keeps
 * coming in while it's collapsed. It has its own provider, inside the details': `contents`,
 * so the sidebar sits in the layout's row like the details. Ctrl/⌘+B is the details'.
 */
/**
 * The conversation on screen, the same in every window: the one used last in any of them, a new
 * one, or one picked from the history.
 *
 * When another window saves a conversation after anything this one has seen, this one
 * follows it there (the api announces each save, and the history list refreshes). Not while
 * it's answering or there are words in its message box (`onHold`): it follows once they're
 * done. Nor to what I left by starting or opening another one here: a save from before that, or
 * one that was on its way (`onSaving`), is this window's to know already. Changes to the conversation on screen come in through ChatConversation.
 */
function useAgentConversation() {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [saving, setSaving] = useState(0);
  // The newest save of any conversation this device has seen, by the api's clock.
  const seen = useRef("");
  const chats = useQuery({ queryKey: queryKeys.chats, queryFn: api.chats, enabled: conversation !== null });

  useEffect(() => {
    let cancelled = false;
    void startingConversation().then((start) => {
      if (cancelled) return;
      seen.current = start.seen;
      setConversation(start.conversation);
      setProblem(start.problem ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const show = useCallback((next: Conversation) => {
    remember(THREAD_KEY, JSON.stringify({ id: next.threadId, seen: seen.current }));
    setConversation(next);
    setProblem(null);
  }, []);

  const newest = chats.data?.[0];
  const sawUpTo = useCallback((updatedAt: string) => {
    if (updatedAt > seen.current) seen.current = updatedAt;
  }, []);
  /** One I start or open myself: whatever was saved before it, I chose not to follow. */
  const choose = (next: Conversation) => {
    if (newest) sawUpTo(newest.updatedAt);
    show(next);
  };
  const onSaving = useCallback(
    (save: Promise<string | null>) => {
      setSaving((count) => count + 1);
      void save.then((updatedAt) => {
        if (updatedAt) sawUpTo(updatedAt);
        setSaving((count) => count - 1);
      });
    },
    [sawUpTo],
  );

  // Another device saved a conversation after anything seen here: show it.
  const threadId = conversation?.threadId;
  useEffect(() => {
    if (!newest || !threadId || holding || saving > 0 || newest.updatedAt <= seen.current) return;
    seen.current = newest.updatedAt;
    if (newest.id === threadId) {
      remember(THREAD_KEY, JSON.stringify({ id: threadId, seen: seen.current }));
      return;
    }
    let cancelled = false;
    void api.chat(newest.id).then(
      (thread) => !cancelled && show(fromStored(thread)),
      () => {}, // Gone again already: the next save says where to go.
    );
    return () => {
      cancelled = true;
    };
  }, [newest, threadId, holding, saving, show]);

  const openStored = async (id: string) => {
    try {
      choose(fromStored(await api.chat(id)));
    } catch (error) {
      setProblem(`Couldn't open that conversation. ${errorText(error)}`);
    }
  };

  return { conversation, problem, startNew: (focus = false) => choose({ ...fresh(), focus }), openStored: (id: string) => void openStored(id), onHold: setHolding, onSaving };
}

export function AgentSidebar() {
  const [open, setOpenState] = useState(() => remembered(OPEN_KEY, (text) => text === "true", false));
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    remember(OPEN_KEY, String(next));
  }, []);
  const [busy, setBusy] = useState(false);
  const { conversation, problem, startNew, openStored, onHold, onSaving } = useAgentConversation();
  const navigate = useNavigate();
  // A question from elsewhere on the page (the command menu) expands it; the conversation sends it.
  const { question } = useAskAgent();
  useEffect(() => {
    if (question) setOpen(true);
  }, [question, setOpen]);
  const showView = useCallback((spec: ViewSpec) => void navigate({ to: "/views/$type", params: { type: spec.view }, search: toSearch(spec) }), [navigate]);

  return (
    <ResizableSidebarProvider name="agent" open={open} onOpenChange={setOpen} widths={WIDTHS} className="contents">
      <ResizableSidebar
        label="Agent"
        rail={
          // A spinner says an answer is still coming.
          <CollapsedRail
            label={busy ? "Agent, answering…" : "Agent"}
            icon={busy ? <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" /> : <Bot className="size-4 shrink-0" />}
            note={busy ? "It's still answering." : undefined}
          />
        }
      >
        {conversation ? (
          <ChatConversation
            // A new client for each conversation: useChat starts from the messages it's given.
            key={conversation.threadId}
            conversation={conversation}
            problem={problem}
            onNew={startNew}
            onOpen={openStored}
            onBusyChange={setBusy}
            onHold={onHold}
            onSaving={onSaving}
            onShowView={showView}
            header={(actions) => <AgentHeader>{actions}</AgentHeader>}
          />
        ) : (
          <>
            <AgentHeader />
            <p role="status" className="flex items-center gap-1.5 px-3 py-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
              Loading your conversation…
            </p>
          </>
        )}
      </ResizableSidebar>
    </ResizableSidebarProvider>
  );
}

/** Collapse, the agent's name, and `children` (the conversation's buttons) at the right. */
function AgentHeader({ children }: { children?: ReactNode }) {
  return (
    <SidebarHeader className="flex-row items-center gap-1.5 border-b px-3 py-2">
      <CollapseButton className="-ml-1" />
      <Bot className="size-4 text-muted-foreground" />
      <h2 className="text-sm font-medium">Agent</h2>
      <span className="truncate text-xs text-muted-foreground">drafts, you apply</span>
      <span className="ml-auto flex items-center">{children}</span>
    </SidebarHeader>
  );
}

/**
 * Earlier conversations: open one, delete one with its ×, or delete them all, which asks once
 * more in the menu before it does. The menu stays open after a delete, for the next.
 */
function HistoryMenu({
  currentId,
  disabled,
  onOpen,
  onDelete,
  onDeleteAll,
}: {
  currentId: string;
  disabled: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onDeleteAll: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const chats = useQuery({ queryKey: queryKeys.chats, queryFn: api.chats, enabled: open });
  const now = Date.now();
  const count = chats.data?.length ?? 0;
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setConfirming(false);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7" title="Earlier conversations" aria-label="Earlier conversations" disabled={disabled}>
          {/* Not the clock with an arrow: that's the activity's. */}
          <MessageSquareMore />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Earlier conversations</DropdownMenuLabel>
        {chats.isPending ? (
          <DropdownMenuItem disabled>Loading…</DropdownMenuItem>
        ) : chats.isError ? (
          <DropdownMenuItem disabled>Couldn't load them. {chats.error.message}</DropdownMenuItem>
        ) : chats.data.length === 0 ? (
          <DropdownMenuItem disabled>None yet. Each conversation is kept once you ask something.</DropdownMenuItem>
        ) : (
          chats.data.map((chat) => (
            <div key={chat.id} className="flex items-center gap-0.5">
              <DropdownMenuItem className="min-w-0 flex-1" onSelect={() => chat.id !== currentId && onOpen(chat.id)} aria-current={chat.id === currentId ? "true" : undefined}>
                <Check className={cn("size-3.5", chat.id !== currentId && "invisible")} />
                <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(chat.updatedAt, now)}</span>
              </DropdownMenuItem>
              {/* A menu item too, so the arrow keys reach it. */}
              <DropdownMenuItem
                aria-label={`Delete “${chat.title}”`}
                title="Delete this conversation"
                className="size-7 shrink-0 justify-center p-0 text-muted-foreground"
                onSelect={(event) => {
                  event.preventDefault();
                  void onDelete(chat.id);
                }}
              >
                <X />
              </DropdownMenuItem>
            </div>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={count === 0}
          onSelect={(event) => {
            if (!confirming) {
              // Once more to be sure: it can't be undone.
              event.preventDefault();
              setConfirming(true);
              return;
            }
            setConfirming(false);
            void onDeleteAll();
          }}
        >
          <Trash2 />
          {confirming ? `Delete ${count === 1 ? "the one conversation" : `all ${count}`}? Click again` : "Delete all conversations"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ChatConversation({
  conversation,
  problem,
  onNew,
  onOpen,
  onBusyChange,
  onHold,
  onSaving,
  onShowView,
  header,
}: {
  conversation: Conversation;
  problem: string | null;
  /** A new conversation; `focus` puts the cursor in its message box. */
  onNew: (focus?: boolean) => void;
  onOpen: (id: string) => void;
  /** Whether the agent is answering, for the collapsed strip. */
  onBusyChange: (busy: boolean) => void;
  /** Whether to stay on this conversation for now: it's answering, or there are words in the message box. */
  onHold: (hold: boolean) => void;
  /** A save that's on its way: it ends with the stored copy's time, or null when it failed. It may outlive this conversation on screen. */
  onSaving: (save: Promise<string | null>) => void;
  /** The show_view tool: the sidebar opens the view. */
  onShowView: (spec: ViewSpec) => void;
  /** The header, around the conversation's own buttons (new, earlier conversations). */
  header: (actions: ReactNode) => ReactNode;
}) {
  const { threadId } = conversation;
  const queryClient = useQueryClient();
  const { refresh } = useChanges();
  const { data: meta } = useMeta();
  const screen = useScreenContext();
  // Off until I turn it on: every note stays in the conversation, and so in the model's context.
  const [sharing, setSharingState] = useState(() => remembered(SHARE_KEY, (text) => text === "true", false));
  const shared = sharing;
  // The examples an empty conversation offers follow the item in the details (the cached copy the details read),
  // but only while the screen is shared: they show what the eye lets the agent see.
  const selectedId = useFocusId();
  const aboutId = shared ? selectedId : null;
  const { data: about } = useItem(aboutId ?? "", { enabled: aboutId !== null });
  const examples = useMemo(() => {
    const item = about?.item.id === aboutId && about?.item.status !== "removed" ? about?.item : undefined;
    return agentExamples(shared ? { item, page: screen?.page, duplicates: meta?.duplicates } : {});
  }, [shared, about, aboutId, screen?.page, meta?.duplicates]);
  const [input, setInput] = useState("");
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  // The names a view's conditions may use, as the query line knows them. Kept in a ref: the tools are made once.
  const names = useQueryNames();
  const namesNow = useRef(names);
  namesNow.current = names;
  const tools = useMemo(
    () =>
      clientTools(
        showViewDef.client(async (input: ShowViewInput) => {
          let spec;
          try {
            spec = viewSpecFromInput(input, namesNow.current);
          } catch (error) {
            // A where that isn't conditions goes back to the model in words, to fix and try again.
            if (!(error instanceof QueryTextError)) throw error;
            return { error: `That where isn't right: ${error.message}` };
          }
          onShowView(spec);
          // How many items it shows, so the model can tell a view that came out wrong before it says
          // what's on screen. The view is open whether or not the count could be read.
          const count = await api.count(spec.query).catch(() => undefined);
          return { opened: true, ...viewOpened(input, count) };
        }),
      ),
    [onShowView],
  );

  const { messages, setMessages, sendMessage, isLoading, error, stop: stopReading } = useChat({
    connection: fetchServerSentEvents("/agent/chat"),
    threadId,
    initialMessages: conversation.messages,
    tools,
    // The api announces the agent's drafts too; this covers a page whose event stream dropped.
    onFinish: () => void refresh(),
  });
  // Stop tells the agent: a turn goes on when its page goes away, so closing the stream alone wouldn't stop it.
  const stop = useCallback(() => {
    stopAgentTurn(threadId);
    stopReading();
  }, [threadId, stopReading]);
  // The stored copy this conversation matches, by the api's clock: loaded, saved here, or taken from another device.
  const known = useRef(conversation.updatedAt ?? null);
  const onSaved = useCallback((updatedAt: string) => {
    if (!known.current || updatedAt > known.current) known.current = updatedAt;
  }, []);
  const { problem: saveProblem, adopted, pending } = useSavedConversation(threadId, messages, isLoading, onSaved, onSaving);
  useEffect(() => onBusyChange(isLoading), [isLoading, onBusyChange]);
  const holding = isLoading || input.trim() !== "";
  useEffect(() => onHold(holding), [holding, onHold]);

  // Another device saved this conversation (the api announces it): show what it has, once this one
  // isn't answering or saving. Deleted there: a new conversation here too.
  const stored = useQuery({ queryKey: [...queryKeys.chats, threadId], queryFn: () => api.chat(threadId), retry: false });
  useEffect(() => {
    if (isLoading || pending()) return;
    if (stored.error instanceof ApiError && stored.error.status === 404) {
      // Never stored is a new conversation, not a deleted one.
      if (known.current) onNew();
      return;
    }
    const thread = stored.data;
    if (!thread || (known.current && thread.updatedAt <= known.current)) return;
    known.current = thread.updatedAt;
    const next = thread.messages as unknown as UIMessage[];
    if (JSON.stringify(next) === JSON.stringify(messages)) return;
    adopted(next);
    setMessages(next);
  }, [stored.data, stored.error, isLoading, pending, messages, adopted, setMessages, onNew]);

  // A question from elsewhere on the page (the command menu), once the agent is free.
  const { question, taken } = useAskAgent();
  useEffect(() => {
    if (!question || isLoading) return;
    taken(question.id);
    if (agentCommand(question.text) === "clear") {
      if (messages.length > 0) onNew();
      return;
    }
    void sendMessage(shared && screen ? { content: question.text, metadata: { screen } } : question.text);
  }, [question, isLoading, taken, sendMessage, shared, screen, messages.length, onNew]);

  // A block, not an expression: newer browsers return a Promise from scrollIntoView, and an effect may only return a function.
  useEffect(() => {
    void bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, isLoading]);

  const setSharing = (next: boolean) => {
    setSharingState(next);
    remember(SHARE_KEY, String(next));
  };

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;
    setInput("");
    if (agentCommand(trimmed) === "clear") {
      // An empty conversation is a new one already.
      if (messages.length > 0) onNew(true);
      return;
    }
    void sendMessage(shared && screen ? { content: trimmed, metadata: { screen } } : trimmed);
  };

  const deleteOne = async (id: string) => {
    try {
      await api.deleteChat(id);
    } catch (error) {
      // Never saved, or already gone: there's nothing left to delete.
      if (!(error instanceof ApiError && error.status === 404)) {
        setDeleteProblem(`Couldn't delete that conversation. ${errorText(error)}`);
        return;
      }
    }
    setDeleteProblem(null);
    void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
    if (id === threadId) onNew();
  };

  const deleteAll = async () => {
    try {
      await api.deleteChats();
    } catch (error) {
      setDeleteProblem(`Couldn't delete the conversations. ${errorText(error)}`);
      return;
    }
    setDeleteProblem(null);
    void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
    onNew();
  };

  const last = messages.at(-1);
  // Reasoning shows as "Thinking…": while waiting for the first words, and while the last part is thinking.
  const thinking = isLoading && (!last || last.role === "user" || last.parts.at(-1)?.type === "thinking" || last.parts.every((part) => part.type !== "text" || !part.content));
  const notice = deleteProblem ?? saveProblem ?? problem;

  return (
    <>
      {header(
        <>
          <Button variant="ghost" size="icon" className="size-7" title="New conversation (/clear)" aria-label="New conversation" disabled={isLoading || messages.length === 0} onClick={() => onNew()}>
            <SquarePen />
          </Button>
          <HistoryMenu currentId={threadId} disabled={isLoading} onOpen={onOpen} onDelete={deleteOne} onDeleteAll={deleteAll} />
        </>,
      )}

      {/* Up and down only: nothing in it is wider than it (index.css), and it never moves sideways. */}
      <SidebarContent className="gap-4 overflow-x-hidden px-3 py-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex flex-col gap-3 text-sm text-muted-foreground">
            <p>Ask about your work items, open views, or have changes drafted. Drafts wait in each item's details until you apply them.</p>
            {/* With the screen shared they follow what's on it: the item in the details, or else the page that's open (lib/agent-examples.ts). */}
            {examples.about && <p className="text-xs font-medium text-foreground">{examples.about}</p>}
            <ul className="flex flex-col gap-1.5" aria-label={examples.about ?? "Examples"}>
              {examples.questions.map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    className="rounded-md border px-2 py-1 text-left text-xs hover:bg-accent"
                    onClick={() => send(question)}
                  >
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          messages.map((message, index) =>
            message.role === "user" ? (
              <UserMessage key={message.id} message={message} />
            ) : message.role === "assistant" ? (
              <AssistantMessage key={message.id} message={message} thinking={thinking && index === messages.length - 1} />
            ) : null,
          )
        )}
        {thinking && last?.role !== "assistant" && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            Thinking…
          </p>
        )}
        {/* The sidebar is there only while AI is on, with a chat model (Settings, under AI): turned off meanwhile, the agent says so here. */}
        {error && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            The agent didn't answer: {error.message}. Try again in a moment.
          </p>
        )}
        {notice && (
          <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            {notice}
          </p>
        )}
        <div ref={bottom} />
      </SidebarContent>

      <SidebarFooter className="border-t p-3">
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            send(input);
          }}
        >
          {/* One box: the message, and under it, inside, the eye and Send or Stop. */}
          <FieldPill className="min-w-0 flex-1 flex-col rounded-xl pr-0">
            <MessageBox
              value={input}
              onChange={setInput}
              onSend={() => send(input)}
              autoFocus={conversation.focus}
              rows={2}
              className="max-h-40 min-h-12 rounded-none border-0 bg-transparent px-3 pt-2.5 pb-1 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
            <div className="flex items-center justify-between gap-2 px-1.5 pb-1.5">
              <ShareScreenButton sharing={sharing} screen={screen} onChange={setSharing} />
              {isLoading ? (
                <Button type="button" size="icon" variant="outline" className="size-8 rounded-full" aria-label="Stop" title="Stop" onClick={stop}>
                  <Square />
                </Button>
              ) : (
                <Button type="submit" size="icon" className="size-8 rounded-full" aria-label="Send" title="Send" disabled={!input.trim()}>
                  <ArrowUp />
                </Button>
              )}
            </div>
          </FieldPill>
        </form>
      </SidebarFooter>
    </>
  );
}

/** What I write to the agent. Enter sends it and Shift+Enter starts a new line. */
function MessageBox({
  value,
  onChange,
  onSend,
  autoFocus,
  rows,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  autoFocus?: boolean;
  rows: number;
  className: string;
}) {
  return (
    <Textarea
      aria-label="Message the agent"
      placeholder="Ask, or have something drafted"
      value={value}
      rows={rows}
      autoFocus={autoFocus}
      enterKeyHint="send"
      className={cn("resize-none", className)}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          onSend();
        }
      }}
    />
  );
}
