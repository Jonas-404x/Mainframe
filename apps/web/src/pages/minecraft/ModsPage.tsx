import { ModsCard } from '../../components/minecraft/ModsCard.tsx';
import { useMinecraft } from './context.ts';

export function ModsPage() {
  const { info, act } = useMinecraft();
  if (!info) return null;
  return <ModsCard modDir={info.modDir} onRestart={() => act('restart')} />;
}
