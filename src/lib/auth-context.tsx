import { createContext, useContext } from "react";

export type LoopUser = {
  id: string;
  email: string | null;
};

export type LoopAuthState = {
  user: LoopUser | null;
  ready: boolean;
};

export const LoopAuthContext = createContext<LoopAuthState>({ user: null, ready: false });

export function useLoopAuth(): LoopAuthState {
  return useContext(LoopAuthContext);
}