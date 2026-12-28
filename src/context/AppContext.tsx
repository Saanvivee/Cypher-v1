import { createContext, useContext, useReducer, useCallback, useEffect } from "react";
import type { ReactNode } from "react";
import type {
  Call, Transcript, StressMetric, SuggestedQuestion, QueueItem,
  NLPResult, StressResult, ScoringResult, AnalyticsSnapshot, Page,
} from "../types";
import { useAuth } from "./AuthContext";
import type { AgentClaimRecord } from "../lib/mlApi";

interface ActiveCallState {
  call: Call | null;
  transcripts: Transcript[];
  stressMetrics: StressMetric[];
  questions: SuggestedQuestion[];
  nlpResult: NLPResult | null;
  stressResult: StressResult | null;
  scoringResult: ScoringResult | null;
  agentGuidance: string[];
  interimTranscript: string;
  analysisEngine: "ml_api" | "supabase_edge" | "browser_dsp" | null;
  modelBackends: { speech: string; text: string; fusion: string } | null;
  isProcessing: boolean;
}

interface AppState {
  page: Page;
  activeCall: ActiveCallState;
  allCalls: Call[];
  agentClaims: AgentClaimRecord[];
  workspaceOwner: string | null;
  queueItems: QueueItem[];
  analytics: AnalyticsSnapshot;
  darkMode: boolean;
  sidebarOpen: boolean;
  isRecording: boolean;
  notification: { message: string; type: "info" | "warning" | "error" | "success" } | null;
}

type AppAction =
  | { type: "HYDRATE_WORKSPACE"; payload: { owner: string | null; claims: AgentClaimRecord[] } }
  | { type: "SET_RECORDING"; payload: boolean }
  | { type: "SET_PAGE"; payload: Page }
  | { type: "SET_ACTIVE_CALL"; payload: Call | null }
  | { type: "ADD_TRANSCRIPT"; payload: Transcript }
  | { type: "ADD_STRESS_METRIC"; payload: StressMetric }
  | { type: "MERGE_QUESTIONS"; payload: SuggestedQuestion[] }
  | { type: "SET_QUESTIONS"; payload: SuggestedQuestion[] }
  | { type: "MARK_QUESTION_ANSWERED"; payload: string | { id: string; answer_note?: string; agent_response?: string } }
  | { type: "SET_NLP_RESULT"; payload: NLPResult }
  | { type: "SET_STRESS_RESULT"; payload: StressResult }
  | { type: "SET_SCORING_RESULT"; payload: ScoringResult }
  | { type: "SET_AGENT_GUIDANCE"; payload: string[] }
  | { type: "SET_INTERIM_TRANSCRIPT"; payload: string }
  | { type: "SET_ANALYSIS_ENGINE"; payload: ActiveCallState["analysisEngine"] }
  | { type: "SET_MODEL_BACKENDS"; payload: ActiveCallState["modelBackends"] }
  | { type: "SET_PROCESSING"; payload: boolean }
  | { type: "UPDATE_CALL_METRICS"; payload: Partial<Call> }
  | { type: "SET_ALL_CALLS"; payload: Call[] }
  | { type: "UPSERT_AGENT_CLAIM"; payload: AgentClaimRecord }
  | { type: "SET_QUEUE"; payload: QueueItem[] }
  | { type: "TOGGLE_DARK_MODE" }
  | { type: "TOGGLE_SIDEBAR" }
  | { type: "SET_NOTIFICATION"; payload: AppState["notification"] }
  | { type: "END_CALL" };

const initialActiveCall: ActiveCallState = {
  call: null,
  transcripts: [],
  stressMetrics: [],
  questions: [],
  nlpResult: null,
  stressResult: null,
  scoringResult: null,
  agentGuidance: [],
  interimTranscript: "",
  analysisEngine: null,
  modelBackends: null,
  isProcessing: false,
};

const initialState: AppState = {
  page: "login",
  activeCall: initialActiveCall,
  allCalls: [],
  agentClaims: [],
  workspaceOwner: null,
  queueItems: [],
  analytics: {
    total_calls: 0, active_calls: 0, avg_stress: 0, avg_duration: 0,
    resolution_rate: 0, escalation_rate: 0, calls_by_hour: [],
    stress_trend: [], calls_by_type: [], sentiment_breakdown: [],
  },
  darkMode: false,
  sidebarOpen: true,
  isRecording: false,
  notification: null,
};

function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "HYDRATE_WORKSPACE":
      return { ...state, workspaceOwner: action.payload.owner, agentClaims: action.payload.claims,
        activeCall: initialActiveCall, isRecording: false };
    case "SET_RECORDING":
      return { ...state, isRecording: action.payload };
    case "SET_PAGE":
      return { ...state, page: action.payload };

    case "SET_ACTIVE_CALL":
      return {
        ...state,
        activeCall: {
          ...initialActiveCall,
          call: action.payload,
        },
      };

    case "ADD_TRANSCRIPT":
      return {
        ...state,
        activeCall: {
          ...state.activeCall,
          transcripts: [...state.activeCall.transcripts, action.payload],
        },
      };

    case "ADD_STRESS_METRIC":
      return {
        ...state,
        activeCall: {
          ...state.activeCall,
          stressMetrics: [...state.activeCall.stressMetrics.slice(-30), action.payload],
        },
      };

    case "MERGE_QUESTIONS": {
      const merged = [...state.activeCall.questions];
      for (const incoming of action.payload) {
        const index = merged.findIndex(q => q.question.trim().toLowerCase() === incoming.question.trim().toLowerCase());
        if (index < 0) merged.push(incoming);
        else merged[index] = { ...incoming, id: merged[index].id, is_answered: merged[index].is_answered, answer_note: merged[index].answer_note, agent_response: merged[index].agent_response };
      }
      return { ...state, activeCall: { ...state.activeCall, questions: merged.sort((a, b) => b.priority - a.priority) } };
    }
    case "SET_QUESTIONS":
      return {
        ...state,
        activeCall: { ...state.activeCall, questions: action.payload },
      };

    case "MARK_QUESTION_ANSWERED": {
      const targetId = typeof action.payload === "string" ? action.payload : action.payload.id;
      const note = typeof action.payload === "string" ? undefined : action.payload.answer_note;
      const response = typeof action.payload === "string" ? undefined : action.payload.agent_response;
      const activeCallId = state.activeCall.call?.id;
      const updatedQuestions = state.activeCall.questions.map(q =>
        q.id === targetId
          ? { ...q, is_answered: true, ...(note !== undefined ? { answer_note: note } : {}), ...(response !== undefined ? { agent_response: response } : {}) }
          : q
      );
      const updatedClaims = activeCallId
        ? state.agentClaims.map(c =>
            c.call_id === activeCallId
              ? {
                  ...c,
                  qa_notes: updatedQuestions.map(q => ({
                    id: q.id,
                    question: q.question,
                    category: q.category,
                    is_answered: q.is_answered,
                    answer_note: q.answer_note ?? "",
                    agent_response: q.agent_response ?? "",
                    policy_source: q.policy_source ?? null,
                  })),
                }
              : c
          )
        : state.agentClaims;
      return {
        ...state,
        agentClaims: updatedClaims,
        activeCall: {
          ...state.activeCall,
          questions: updatedQuestions,
        },
      };
    }

    case "SET_NLP_RESULT":
      return {
        ...state,
        activeCall: { ...state.activeCall, nlpResult: action.payload },
      };

    case "SET_STRESS_RESULT":
      return {
        ...state,
        activeCall: { ...state.activeCall, stressResult: action.payload },
      };

    case "SET_SCORING_RESULT":
      return {
        ...state,
        activeCall: { ...state.activeCall, scoringResult: action.payload },
      };

    case "SET_AGENT_GUIDANCE":
      return {
        ...state,
        activeCall: { ...state.activeCall, agentGuidance: action.payload },
      };

    case "SET_INTERIM_TRANSCRIPT":
      return {
        ...state,
        activeCall: { ...state.activeCall, interimTranscript: action.payload },
      };

    case "SET_ANALYSIS_ENGINE":
      return {
        ...state,
        activeCall: { ...state.activeCall, analysisEngine: action.payload },
      };

    case "SET_MODEL_BACKENDS":
      return { ...state, activeCall: { ...state.activeCall, modelBackends: action.payload } };

    case "SET_PROCESSING":
      return {
        ...state,
        activeCall: { ...state.activeCall, isProcessing: action.payload },
      };

    case "UPDATE_CALL_METRICS":
      if (!state.activeCall.call) return state;
      return {
        ...state,
        activeCall: {
          ...state.activeCall,
          call: { ...state.activeCall.call, ...action.payload },
        },
      };

    case "SET_ALL_CALLS":
      return { ...state, allCalls: action.payload };

    case "UPSERT_AGENT_CLAIM": {
      const exists = state.agentClaims.some(c => c.call_id === action.payload.call_id);
      return {
        ...state,
        agentClaims: exists
          ? state.agentClaims.map(c => (c.call_id === action.payload.call_id ? {
              ...action.payload,
              qa_notes: [...action.payload.qa_notes.map(n => {
                const saved = c.qa_notes.find(old => old.question === n.question && old.is_answered);
                return saved ? { ...n, is_answered: true, answer_note: saved.answer_note, agent_response: saved.agent_response } : n;
              }), ...c.qa_notes.filter(old => old.is_answered && !action.payload.qa_notes.some(n => n.question === old.question))]
            } : c))
          : [action.payload, ...state.agentClaims],
      };
    }

    case "SET_QUEUE":
      return { ...state, queueItems: action.payload };

    case "TOGGLE_DARK_MODE":
      return { ...state, darkMode: !state.darkMode };

    case "TOGGLE_SIDEBAR":
      return { ...state, sidebarOpen: !state.sidebarOpen };

    case "SET_NOTIFICATION":
      return { ...state, notification: action.payload };

    case "END_CALL":
      return {
        ...state,
        activeCall: initialActiveCall,
      };

    default:
      return state;
  }
}

interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  notify: (message: string, type?: AppState["notification"] extends null ? never : NonNullable<AppState["notification"]>["type"]) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(appReducer, initialState);
  const { agent } = useAuth();
  const owner = agent?.id ?? null;
  useEffect(() => {
    let claims: AgentClaimRecord[] = [];
    if (owner) {
      try { claims = JSON.parse(sessionStorage.getItem(`cypher_claims_${owner}`) ?? "[]"); }
      catch { /* Start with an empty workspace. */ }
    }
    dispatch({ type: "HYDRATE_WORKSPACE", payload: { owner, claims: Array.isArray(claims) ? claims : [] } });
  }, [owner]);
  useEffect(() => {
    if (owner && state.workspaceOwner === owner) {
      try { sessionStorage.setItem(`cypher_claims_${owner}`, JSON.stringify(state.agentClaims)); }
      catch { /* Browser storage may be full or disabled. */ }
    }
  }, [owner, state.workspaceOwner, state.agentClaims]);

  const notify = useCallback((
    message: string,
    type: NonNullable<AppState["notification"]>["type"] = "info"
  ) => {
    dispatch({ type: "SET_NOTIFICATION", payload: { message, type } });
    setTimeout(() => dispatch({ type: "SET_NOTIFICATION", payload: null }), 4000);
  }, []);

  return (
    <AppContext.Provider value={{ state, dispatch, notify }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
