import { createContext, useContext } from 'react';
import type { InstalledApp, MinecraftInfo, MinecraftStatus } from '@mainframe/shared';

export interface MinecraftCtx {
  app: InstalledApp;
  info: MinecraftInfo | null;
  status: MinecraftStatus | null;
  /** Bild-URL des Server-Icons (mit Zeitstempel gegen den Cache) oder null. */
  icon: string | null;
  busy: boolean;
  /** Zählt bei jedem neuen Container-Lauf hoch, damit die Konsole den neuen Log-Strom abonniert. */
  logEpoch: number;
  act(action: 'start' | 'stop' | 'restart'): Promise<void>;
  reload(): Promise<void>;
  reloadInfo(): void;
  reloadStatus(): void;
  reloadIcon(): void;
  bumpEpoch(): void;
}

export const MinecraftContext = createContext<MinecraftCtx | null>(null);

export function useMinecraft(): MinecraftCtx {
  const ctx = useContext(MinecraftContext);
  if (!ctx) throw new Error('useMinecraft ohne MinecraftContext');
  return ctx;
}
