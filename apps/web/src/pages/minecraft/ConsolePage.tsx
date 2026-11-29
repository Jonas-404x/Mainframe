import { Console } from '../../components/minecraft/Console.tsx';
import { useMinecraft } from './context.ts';

export function ConsolePage() {
  const { app, logEpoch } = useMinecraft();
  return <Console state={app.state} epoch={logEpoch} />;
}
