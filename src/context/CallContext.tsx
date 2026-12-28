import { createContext, useContext, type ReactNode } from "react";
import { useCallController } from "../hooks/useCallController";

type CallController = ReturnType<typeof useCallController>;
const CallContext = createContext<CallController | null>(null);

export function CallProvider({ children }: { children: ReactNode }) {
  const controller = useCallController();
  return <CallContext.Provider value={controller}>{children}</CallContext.Provider>;
}

export function useCallSimulator() {
  const controller = useContext(CallContext);
  if (!controller) throw new Error("CallProvider is required");
  return controller;
}
