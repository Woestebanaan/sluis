/**
 * The agent's sidebar (PLAN.md section 15), on the right of every page, beside the details,
 * while AI is on (Settings, under AI; routes/_site.tsx leaves it out otherwise).
 * It talks to /agent/chat with TanStack AI's useChat, and runs the one client tool,
 * show_view, by opening the view. Tool calls show as short steps ("Searched 12 items",
 * "Drafted 3 changes" with a link to the item), and "Thinking…" while the model reasons;
 * its reasoning text is never shown.
 *
 * Conversations are stored through the api after each answer, so a reload or another
 * window picks up the last one, and earlier ones are a click away. Each question can
 * carry what's on screen (the page, its filters, the selected item), so the agent knows
 * what "this" is. That's off until the round eye before the message box turns it on.
 *
 * Built like the details' sidebar (resizable-sidebar.tsx): shadcn's Sidebar, in the layout
 * at every window size, collapsing in place to a strip and resized from its left edge.
 *
 * "/clear" in the message box starts a new conversation, as the button does; the model never
 * sees it (lib/agent-commands.ts). "/name" of a skill that's on sends the message with that
 * skill's instructions, as they are when it goes (PLAN.md M29). Both are offered over the box
 * while I type the first word (command-offers.tsx).
 *
 * A message sent while the agent still answers waits in a queue above the message box
 * (lib/agent-queue.ts, agent-queue.tsx), where I can change or discard it; the agent gets them
 * one at a time. A message I sent has a pencil: changed there and sent, the conversation starts
 * again from it, and what came after it goes.
 *
 * The agent drafts and never changes a work item: its drafts wait in each item's details for me.
 *
 * A conversation about a field's memory (PLAN.md M30) is one of its own: the + or the balloon at
 * a field, or Talk about it on the Memories page, starts a new conversation that opens with the
 * page's words on what that memory holds, under a line that says whose agent it's about
 * (memory-talk.tsx). Each question in it tells the agent what the memory holds as it's sent.
 * It waits for the agent to be free, as /clear does.
 *
 * A field's agent that can't do its task asks here too, in a conversation of its own (M30): it
 * opens with the question under a line that says which field of which item it's about
 * (field-question.tsx). What I answer goes to the chat agent with a note on the question, and
 * what it hands the field with suggest_field goes on to that field (lib/ask-agent.tsx), once,
 * as it comes in: a conversation opened again later hands nothing over.
 *
 * This file is the shell: the sidebar, its header and history, the conversation and the message
 * box. Stored conversations are in lib/agent-conversations.ts, a message in agent-messages.tsx,
 * the queue in agent-queue.tsx, and the steps a tool call shows as in agent-steps.tsx.
 */
import { errorText, isSettingId, KNOWLEDGE, knowledgeTalkOf, memoryTalkOf, QueryTextError, screenContextSchema, settingPlace, showSettingInputSchema, showSettingOutputSchema, type FieldQuestion, type SettingId, type ShowSettingInput, showViewInputSchema, showViewOutputSchema, viewOpened, viewSpecFromInput, type MemoryName, type MemoryTalk, type NamedSkill, type ScreenContext, type ShowViewInput, type ViewSpec, type SettingsView } from "@planner/core";
import { toolDefinition } from "@tanstack/ai";
import { clientTools, fetchServerSentEvents, useChat, type UIMessage } from "@tanstack/ai-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUp, Book, Bot, Check, Loader2, Square, SquarePen, Trash2, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { AssistantMessage, ShareScreenButton, UserMessage } from "@/components/agent-messages";
import { QueuedMessages } from "@/components/agent-queue";
import { CommandOffers, offerId } from "@/components/command-offers";
import { FieldQuestionLine, FieldQuestionOpening } from "@/components/field-question";
import { LookBackMessage } from "@/components/look-back";
import { MemoryOpeningMessage, MemoryTalkLine } from "@/components/memory-talk";
import { CollapseButton, CollapsedRail, ResizableSidebar, ResizableSidebarProvider, type SidebarWidths } from "@/components/resizable-sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarContent, SidebarFooter, SidebarHeader } from "@/components/ui/sidebar";
import { Textarea } from "@/components/ui/textarea";
import { agentCommand, isCommand, offersFor, skillNamedIn, type Offer } from "@/lib/agent-commands";
import { agentExamples } from "@/lib/agent-examples";
import { fresh, fromStored, startingConversation, THREAD_KEY, useSavedConversation, type Conversation } from "@/lib/agent-conversations";
import { messageContent, nextToSend, withText, without, type QueuedMessage } from "@/lib/agent-queue";
import { lookBackAt, stopAgentTurn } from "@/lib/agent-writing";
import { api, ApiError } from "@/lib/api";
import { useAskAgent, useHandToField } from "@/lib/ask-agent";
import { useChanges } from "@/lib/changes";
import { timeAgo } from "@/lib/format";
import { useFocusId } from "@/lib/details";
import { fieldQuestionIn, handedIn, questionOpening } from "@/lib/field-question";
import { takeFieldRunProgress } from "@/lib/field-run-progress";
import { lookBackMessage } from "@/lib/look-back";
import { knowledgeOpening, openingMessage, talkOf } from "@/lib/memory-talk";
import { queryKeys, useItem, useMemories, useMeta, useSetting, useSkills } from "@/lib/queries";
import { listOf } from "@/lib/setting-rows";
import { useQueryNames } from "@/lib/query-names";
import { remember, remembered } from "@/lib/remembered";
import { useScreenContext } from "@/lib/screen";
import { sectionOf, settingsSearch } from "@/lib/settings-sections";
import { toSearch } from "@/lib/view-spec";
import { cn } from "@/lib/utils";

/** The browser's half of the agent's show_setting tool (PLAN.md M33): the settings page at a setting's row. */
const showSettingDef = toolDefinition({
  name: "show_setting",
  description: "Opens the settings page at one setting's row.",
  inputSchema: showSettingInputSchema,
  outputSchema: showSettingOutputSchema,
});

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
/** How a queued message's id starts, which tells it from a message that was sent. */
const QUEUED = "queued-";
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
 * it's answering or there are words of mine in it that aren't sent (`onHold`: the message box,
 * the queue, a message open to change): it follows once they're done. Nor to what I left by
 * starting or opening another one here: a save from before that, or
 * one that was on its way (`onSaving`), is this window's to know already. Changes to the conversation on screen come in through ChatConversation.
 */
function useAgentConversation() {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [saving, setSaving] = useState(0);
  // The newest save of any conversation this window has seen, by the api's clock.
  const seen = useRef("");
  const queryClient = useQueryClient();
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

  // Another window saved a conversation after anything seen here: show it.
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

  /** A new conversation about a memory, a field's or what the agent knows: it opens with the page's words, from the memory as the api has it now. */
  const startTalk = async (field: MemoryName) => {
    try {
      const view = await queryClient.fetchQuery({ queryKey: queryKeys.memories, queryFn: api.memories });
      const agent = view.fields.find((one) => one.field === field);
      if (field !== KNOWLEDGE && !agent) return;
      const next = fresh();
      const id = `opening-${next.threadId}`;
      choose({ ...next, messages: [agent ? openingMessage(agent, id) : knowledgeOpening(view.knowledge, view.knowledgeOn, id)], focus: true });
    } catch (error) {
      setProblem(`Couldn't open the conversation about that memory. ${errorText(error)}`);
    }
  };

  /** A new conversation that opens with what a field's agent asked. */
  const startQuestion = (asked: FieldQuestion) => {
    const next = fresh();
    choose({ ...next, messages: [questionOpening(asked, `question-${next.threadId}`)], focus: true });
  };

  return {
    conversation,
    problem,
    startNew: (focus = false) => choose({ ...fresh(), focus }),
    startTalk: (field: MemoryName) => void startTalk(field),
    startQuestion,
    openStored: (id: string) => void openStored(id),
    onHold: setHolding,
    onSaving,
  };
}

export function AgentSidebar() {
  const [open, setOpenState] = useState(() => remembered(OPEN_KEY, (text) => text === "true", false));
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    remember(OPEN_KEY, String(next));
  }, []);
  const [busy, setBusy] = useState(false);
  const { conversation, problem, startNew, startTalk, startQuestion, openStored, onHold, onSaving } = useAgentConversation();
  const navigate = useNavigate();
  // A question from elsewhere on the page (the command menu) expands it; the conversation sends it.
  // So does a conversation about a memory, asked for at a field or on the Memories page.
  // And a question of a field's agent, whose button was pressed in the details.
  // Or an earlier conversation, the one a proposal is from.
  const { question, talk, talkTaken, fieldQuestion, fieldQuestionTaken, earlier, earlierTaken } = useAskAgent();
  useEffect(() => {
    if (question || talk || fieldQuestion || earlier) setOpen(true);
  }, [question, talk, fieldQuestion, earlier, setOpen]);
  // It starts once the last conversation has loaded and the agent is free, as /clear does: an answer
  // that's still coming would be lost with the conversation it's in.
  const free = conversation !== null && !busy;
  useEffect(() => {
    if (!talk || !free) return;
    talkTaken(talk.id);
    startTalk(talk.field);
    // `startTalk` is this render's: it reads which conversations there are now.
  }, [talk, free, talkTaken]);
  useEffect(() => {
    if (!fieldQuestion || !free) return;
    fieldQuestionTaken(fieldQuestion.id);
    startQuestion(fieldQuestion.asked);
    // `startQuestion` is this render's, as `startTalk` is.
  }, [fieldQuestion, free, fieldQuestionTaken]);
  const shownThread = conversation?.threadId;
  useEffect(() => {
    if (!earlier || !free) return;
    earlierTaken(earlier.id);
    if (earlier.threadId !== shownThread) openStored(earlier.threadId);
    // `openStored` is this render's too.
  }, [earlier, free, earlierTaken, shownThread]);
  const showView = useCallback((spec: ViewSpec) => void navigate({ to: "/views/$type", params: { type: spec.view }, search: toSearch(spec) }), [navigate]);
  const showSetting = useCallback((id: SettingId) => void navigate({ to: "/settings", search: settingsSearch(sectionOf(id), id) }), [navigate]);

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
            onShowSetting={showSetting}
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
      <CollapseButton />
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
          {/* Not the clock with an arrow: that's the activity's. Nor the balloon: that's a conversation about a memory (field-agent.tsx). */}
          <Book />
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
  onShowSetting,
  header,
}: {
  conversation: Conversation;
  problem: string | null;
  /** A new conversation; `focus` puts the cursor in its message box. */
  onNew: (focus?: boolean) => void;
  onOpen: (id: string) => void;
  /** Whether the agent is answering, for the collapsed strip. */
  onBusyChange: (busy: boolean) => void;
  /** Whether to stay on this conversation for now: it's answering, or there are words of mine in it that aren't sent (the message box, the queue, a message open to change). */
  onHold: (hold: boolean) => void;
  /** A save that's on its way: it ends with the stored copy's time, or null when it failed. It may outlive this conversation on screen. */
  onSaving: (save: Promise<string | null>) => void;
  /** The show_view tool: the sidebar opens the view. */
  onShowView: (spec: ViewSpec) => void;
  /** The show_setting tool: the settings page at that setting's row. */
  onShowSetting: (id: SettingId) => void;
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
  // What I sent while the agent was still answering, in order (lib/agent-queue.ts).
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const queued = useRef(0);
  // The message that's open to change: one of the queue's, or one I sent.
  const [editingId, setEditingId] = useState<string | null>(null);
  // Stop holds the queue, and so does an answer that failed (`error`), until I send something: `sentPast` is the failure I sent past.
  const [stopped, setStopped] = useState(false);
  const [sentPast, setSentPast] = useState<Error>();
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const [skillProblem, setSkillProblem] = useState<string | null>(null);
  // /learn: the agent is looking back at this conversation (PLAN.md M29).
  const [learning, setLearning] = useState(false);
  const [learnProblem, setLearnProblem] = useState<string | null>(null);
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
        showSettingDef.client(async ({ id }: ShowSettingInput) => {
          // Among the settings there are now: a connection's are there by the connections the api last said.
          const list = listOf(queryClient.getQueryData<SettingsView>(queryKeys.settings));
          const place = settingPlace(id.trim(), list);
          if (!place || !isSettingId(place.setting, list)) return { error: `There's no setting ${id}. Use an id as read_settings gives it.` };
          onShowSetting(place.setting);
          return { opened: true as const, section: place.section };
        }),
      ),
    [onShowView, onShowSetting, queryClient],
  );

  const { messages, setMessages, sendMessage, isLoading, error, stop: stopReading } = useChat({
    connection: fetchServerSentEvents("/agent/chat"),
    threadId,
    initialMessages: conversation.messages,
    tools,
    // How far a run of a field's agent at many items has got, for its step (lib/field-run-progress.ts).
    onCustomEvent: takeFieldRunProgress,
    // The api announces the agent's drafts too; this covers a page whose event stream dropped.
    onFinish: () => void refresh(),
  });
  // Stop tells the agent: a turn goes on when its page goes away, so closing the stream alone wouldn't stop it.
  // What's queued stays, and waits for me.
  const stop = useCallback(() => {
    stopAgentTurn(threadId);
    stopReading();
    setStopped(true);
  }, [threadId, stopReading]);
  // A conversation about a field's memory opened with the page's words (lib/memory-talk.ts). Each question
  // says what that memory holds as it's sent, so the numbers the agent reads are the ones `remember` takes
  // then: the memory as the api has it now, or until it said, as it was when the conversation opened.
  const talk = useMemo(() => talkOf(messages), [messages]);
  const { data: memories } = useMemories();
  const memory = useMemo((): MemoryTalk | null => {
    if (!talk) return null;
    if (talk.field === KNOWLEDGE) return memories ? knowledgeTalkOf(memories.knowledge, memories.knowledgeOn) : talk;
    const agent = memories?.fields.find((one) => one.field === talk.field);
    return agent ? memoryTalkOf(agent) : talk;
  }, [talk, memories]);
  const memoryNow = useRef(memory);
  memoryNow.current = memory;
  // A conversation a field's agent started with a question (lib/field-question.ts): each thing I say
  // there carries the question, as it was asked.
  const asked = useMemo(() => fieldQuestionIn(messages), [messages]);
  const askedNow = useRef(asked);
  askedNow.current = asked;
  // What the chat agent hands a field goes on to that field as it comes in. What the conversation
  // held when it opened is history: it was handed over then, or never will be.
  const handToField = useHandToField();
  const handedOver = useRef<Set<string> | null>(null);
  useEffect(() => {
    const handed = handedIn(messages);
    if (handedOver.current === null) {
      handedOver.current = new Set(handed.map((one) => one.id));
      return;
    }
    for (const { id, suggestion } of handed) {
      if (handedOver.current.has(id)) continue;
      handedOver.current.add(id);
      handToField(suggestion);
    }
  }, [messages, handToField]);
  // The skills a message can name (PLAN.md M29): those in the folder that can be used, while the agent uses skills at all.
  const useOfSkills = useSetting("ai.skills.enabled").value;
  const skillsOn = useSetting("ai.skills.on").value;
  const { data: skills } = useSkills();
  const usable = useMemo(() => (useOfSkills ? (skills?.skills ?? []).filter((skill) => !skill.problem) : []), [useOfSkills, skills]);
  const offered = useMemo((): Offer[] => usable.filter((skill) => skillsOn.includes(skill.name)).map((skill) => ({ name: skill.name, words: skill.description })), [usable, skillsOn]);
  const skillNames = useRef<string[]>([]);
  skillNames.current = usable.map((skill) => skill.name);
  // A message that names a skill is on its way to get its instructions.
  const [fetching, setFetching] = useState(false);
  /**
   * To the agent now. A message of mine that was open to change is closed: the conversation goes
   * on from here. One that names a skill gets its instructions first; when it can't have them
   * (it's off), it isn't sent, says why, and its words are back in the box. `before` runs as it goes.
   */
  const start = useCallback(
    (text: string, screen?: ScreenContext | null, before?: () => void) => {
      const send = (skill?: NamedSkill) => {
        before?.();
        setEditingId((id) => (id?.startsWith(QUEUED) ? id : null));
        void sendMessage(messageContent(text, screen, memoryNow.current, askedNow.current, skill));
      };
      setSkillProblem(null);
      const named = skillNamedIn(text, skillNames.current);
      if (!named) return send();
      setFetching(true);
      void api
        .useSkill(named)
        .then(send, (error: unknown) => {
          setSkillProblem(`Your message wasn't sent. ${errorText(error)}`);
          setInput((now) => now || text);
        })
        .finally(() => setFetching(false));
    },
    [sendMessage],
  );

  const editingQueued = queue.some((message) => message.id === editingId) ? editingId : null;
  const held = stopped || (error !== undefined && error !== sentPast);
  const next = nextToSend(queue, { answering: isLoading || fetching || learning, held, editing: editingQueued });
  // The queue goes on by itself: its first message, once the answer before it is done.
  useEffect(() => {
    if (!next) return;
    setQueue((queue) => without(queue, next.id));
    start(next.text, next.screen);
  }, [next, start]);
  /** Answering, or about to: a queued message is on its way. Or looking back. */
  const busy = isLoading || fetching || learning || next !== null;
  // A message I sent is open to change only while the agent is free.
  const editingSent = !busy && messages.some((message) => message.id === editingId) ? editingId : null;
  // The stored copy this conversation matches, by the api's clock: loaded, saved here, or taken from another window.
  const known = useRef(conversation.updatedAt ?? null);
  const onSaved = useCallback((updatedAt: string) => {
    if (!known.current || updatedAt > known.current) known.current = updatedAt;
  }, []);
  const { problem: saveProblem, adopted, pending, settled } = useSavedConversation(threadId, messages, isLoading, onSaved, onSaving);
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);
  const holding = busy || input.trim() !== "" || queue.length > 0 || editingSent !== null;
  useEffect(() => onHold(holding), [holding, onHold]);

  // Another window saved this conversation (the api announces it): show what it has, once this one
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

  // A block, not an expression: newer browsers return a Promise from scrollIntoView, and an effect may only return a function.
  // The queue too: it takes its height from the conversation's.
  useEffect(() => {
    void bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, isLoading, learning, queue.length]);

  const setSharing = (next: boolean) => {
    setSharingState(next);
    remember(SHARE_KEY, String(next));
  };

  /** Sending anything lets the queue go on after it waited for me. */
  const goOn = () => {
    setStopped(false);
    setSentPast(error);
  };

  /** Sends a message, or queues it behind the answer that's still coming and what waits already. It carries what's on screen now, while that's shared. */
  const deliver = (text: string) => {
    goOn();
    const now = shared ? screen : null;
    setLearnProblem(null);
    if (!isLoading && !fetching && !learning && queue.length === 0) return start(text, now);
    queued.current += 1;
    const message: QueuedMessage = { id: `${QUEUED}${queued.current}`, text, ...(now ? { screen: now } : {}) };
    setQueue((queue) => [...queue, message]);
  };

  const messagesNow = useRef(messages);
  messagesNow.current = messages;
  /**
   * The agent looks back at this conversation and proposes what to keep. It reads the stored copy, so the
   * last answer's save goes first. What it came to stays in the conversation, as words of the page's own.
   */
  const learn = async () => {
    setLearnProblem(null);
    if (!messages.some((message) => message.role === "user")) {
      setLearnProblem("There's nothing to look back at yet: ask something first.");
      return;
    }
    setLearning(true);
    try {
      await settled();
      const result = await lookBackAt(threadId);
      if (!result.stopped || result.proposals.length > 0) setMessages([...messagesNow.current, lookBackMessage(result, `learned-${Date.now().toString(36)}`)]);
    } catch (error) {
      setLearnProblem(`Couldn't look back at this conversation. ${errorText(error)}`);
    } finally {
      setLearning(false);
    }
  };

  /** From the message box, or an example. */
  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (agentCommand(trimmed) === "clear") {
      // While the agent answers it does nothing, like the button, and stays in the box.
      if (busy) return;
      setInput("");
      // An empty conversation is a new one already.
      if (messages.length > 0) onNew(true);
      return;
    }
    if (agentCommand(trimmed) === "learn") {
      if (busy) return;
      setInput("");
      void learn();
      return;
    }
    setInput("");
    deliver(trimmed);
  };

  // A question from elsewhere on the page (the command menu): sent, or queued while the agent answers.
  // Only /clear and /learn wait for the agent to be free, as they do in the message box.
  const { question, taken } = useAskAgent();
  useEffect(() => {
    if (!question) return;
    const command = agentCommand(question.text);
    if (command && busy) return;
    taken(question.id);
    if (!command) deliver(question.text);
    else if (command === "learn") void learn();
    else if (messages.length > 0) onNew();
    // `deliver` is this render's: it reads the queue and the screen as they are now.
  }, [question, busy, taken, messages.length, onNew]);

  /** Starts the conversation again from a message I sent, with new words: what came after it goes. */
  const resend = (id: string, text: string) => {
    const index = messages.findIndex((message) => message.id === id);
    if (index < 0 || busy) return;
    // What it said was on screen stays with it: the words changed, not what "this" was.
    const then = screenContextSchema.safeParse(messages[index]?.metadata?.screen);
    goOn();
    // What came after it goes as it's sent, not before: one that names a skill that's off isn't.
    start(text, then.success ? then.data : null, () => setMessages(messages.slice(0, index)));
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
  const notice = skillProblem ?? learnProblem ?? deleteProblem ?? saveProblem ?? problem;

  return (
    <>
      {header(
        <>
          <Button variant="ghost" size="icon" className="size-7" title="New conversation (/clear)" aria-label="New conversation" disabled={busy || messages.length === 0} onClick={() => onNew()}>
            <SquarePen />
          </Button>
          <HistoryMenu currentId={threadId} disabled={busy} onOpen={onOpen} onDelete={deleteOne} onDeleteAll={deleteAll} />
        </>,
      )}
      {talk && <MemoryTalkLine field={talk.field} />}
      {asked && <FieldQuestionLine asked={asked} />}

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
              <UserMessage
                key={message.id}
                message={message}
                editing={editingSent === message.id}
                onEdit={busy ? undefined : () => setEditingId(message.id)}
                onCancel={() => setEditingId(null)}
                onResend={(text) => resend(message.id, text)}
              />
            ) : message.role === "assistant" ? (
              <AssistantMessage key={message.id} message={message} thinking={thinking && index === messages.length - 1} />
            ) : message.role === "activity" ? (
              // The page's own words, which the model never gets: what a conversation about a memory opens with,
              // or one a field's agent started with a question, and what /learn came to. Each draws nothing for the others'.
              <Fragment key={message.id}>
                <MemoryOpeningMessage message={message} />
                <FieldQuestionOpening message={message} />
                <LookBackMessage message={message} />
              </Fragment>
            ) : null,
          )
        )}
        {thinking && last?.role !== "assistant" && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            Thinking…
          </p>
        )}
        {learning && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            Looking back at this conversation…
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
        <QueuedMessages
          queue={queue}
          held={held}
          editing={editingQueued}
          onEdit={setEditingId}
          onChange={(id, text) => {
            setQueue((queue) => withText(queue, id, text));
            setEditingId(null);
          }}
          onDiscard={(id) => setQueue((queue) => without(queue, id))}
          onSendNow={goOn}
        />
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            send(input);
          }}
        >
          {/* One box, ringed while the message has focus: the message, and under it, inside, the eye and Send or Stop. */}
          <div className="relative flex min-h-12 min-w-0 flex-1 flex-col rounded-xl border bg-background shadow-xs has-[:is(input,textarea):focus]:border-ring has-[:is(input,textarea):focus]:ring-[3px] has-[:is(input,textarea):focus]:ring-ring/50 dark:bg-input/30">
            <MessageBox
              value={input}
              onChange={setInput}
              onSend={() => send(input)}
              skills={offered}
              autoFocus={conversation.focus}
              placeholder={busy ? "Queue a message for when it's done" : talk ? "Say what should change" : asked ? "Answer its question" : "Ask, or have something drafted"}
              rows={2}
              className="max-h-40 min-h-12 rounded-none border-0 bg-transparent px-3 pt-2.5 pb-1 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
            <div className="flex items-center justify-between gap-2 px-1.5 pb-1.5">
              <ShareScreenButton sharing={sharing} screen={screen} onChange={setSharing} />
              {busy ? (
                <span className="flex items-center gap-1.5">
                  {/* With words in the box, Enter and this queue them. */}
                  {input.trim() !== "" && (
                    <Button type="submit" size="icon" className="size-8 rounded-full" aria-label="Queue" title="Queue: sent when the agent is done">
                      <ArrowUp />
                    </Button>
                  )}
                  <Button type="button" size="icon" variant="outline" className="size-8 rounded-full" aria-label="Stop" title="Stop" onClick={stop}>
                    <Square />
                  </Button>
                </span>
              ) : (
                <Button type="submit" size="icon" className="size-8 rounded-full" aria-label="Send" title="Send" disabled={!input.trim()}>
                  <ArrowUp />
                </Button>
              )}
            </div>
          </div>
        </form>
      </SidebarFooter>
    </>
  );
}

/**
 * What I write to the agent. Enter sends it, or queues it while the agent answers, and Shift+Enter
 * starts a new line. While it's a / and the start of a word, what that can become is offered over
 * the box: there the arrows pick, Enter and Tab take the one that's picked, and Escape closes it.
 */
function MessageBox({
  value,
  onChange,
  onSend,
  skills,
  autoFocus,
  placeholder,
  rows,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** The skills a message can name. */
  skills: readonly Offer[];
  autoFocus?: boolean;
  placeholder: string;
  rows: number;
  className: string;
}) {
  const list = useId();
  // Closed for the words it was closed at: typing on opens it again.
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const [pickedName, setPickedName] = useState<string | null>(null);
  const offers = value === closedAt ? [] : offersFor(value, skills);
  const picked = offers.find((offer) => offer.name === pickedName) ?? offers[0];
  const take = (name: string) => onChange(isCommand(name) ? `/${name}` : `/${name} `);
  const move = (by: number) => {
    const at = offers.findIndex((offer) => offer.name === picked?.name);
    setPickedName(offers[(at + by + offers.length) % offers.length]?.name ?? null);
  };
  return (
    <>
      {picked && (
        <div className="absolute inset-x-0 bottom-full z-10 mb-1">
          <CommandOffers id={list} offers={offers} picked={picked.name} onPick={take} />
        </div>
      )}
      <Textarea
        aria-label="Message the agent"
        aria-autocomplete="list"
        {...(picked ? { "aria-controls": list, "aria-activedescendant": offerId(list, picked.name) } : {})}
        placeholder={placeholder}
        value={value}
        rows={rows}
        autoFocus={autoFocus}
        enterKeyHint="send"
        className={cn("resize-none", className)}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (picked) {
            const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            // A whole name that's the start of another too is meant as it is: Enter sends it.
            const whole = value.toLowerCase() === `/${picked.name}`;
            if (by !== 0) move(by);
            else if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !whole)) take(picked.name);
            // Handled here: the sidebars leave a press alone that something else used (CollapseOnEscape).
            else if (event.key === "Escape") setClosedAt(value);
            if (by !== 0 || event.key === "Tab" || event.key === "Escape" || (event.key === "Enter" && !event.shiftKey && !whole)) {
              event.preventDefault();
              return;
            }
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onSend();
          }
        }}
      />
    </>
  );
}
