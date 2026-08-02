import React, { createContext, useContext, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Session } from '../auth/session';

// Dependency channel for the navigator. The bridge (a live WebView RPC client) and
// the session are non-serializable class/objects, so they can't ride in route
// params — screens read them from here instead. Only mounted once signed-in and
// unlocked, so `session` is always present inside the navigator.
type AppContextValue = {
  bridge: MatrixBridge;
  session: Session;
  onLogout: () => void;
  // The room the user is currently viewing (set by ChatScreen on focus), or null.
  // Used to suppress a local notification for a chat that's already on screen.
  activeRoomId: string | null;
  setActiveRoomId: (roomId: string | null) => void;
};

type AppProviderProps = Pick<AppContextValue, 'bridge' | 'session' | 'onLogout'> & {
  children: React.ReactNode;
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ bridge, session, onLogout, children }: AppProviderProps) {
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  return (
    <AppContext.Provider value={{ bridge, session, onLogout, activeRoomId, setActiveRoomId }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within an AppProvider');
  return ctx;
}
