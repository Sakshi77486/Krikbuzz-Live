import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { User } from './api';

interface AuthState {
  accessToken: string | null;
  user: User | null;
  signIn: (accessToken: string, user: User) => void;
  signOut: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      user: null,
      signIn: (accessToken, user) => set({ accessToken, user }),
      signOut: () => set({ accessToken: null, user: null }),
    }),
    {
      name: 'krikbuzz-live-session',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ accessToken: state.accessToken, user: state.user }),
    },
  ),
);
