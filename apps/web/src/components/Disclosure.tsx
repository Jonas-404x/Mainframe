import { ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

/** Auf- und zuklappbarer Bereich im Mainframe-Stil (statt <details>), mit weicher Höhenänderung. */
export function Disclosure({ summary, children, defaultOpen = false }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="disclosure" data-open={open || undefined}>
      <button type="button" className="disclosure-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <ChevronRight className="disclosure-chevron" aria-hidden="true" size={16} />
        {summary}
      </button>
      <div className="disclosure-body" id={id} role="region" aria-hidden={!open} inert={!open}>
        <div className="disclosure-inner">{children}</div>
      </div>
    </div>
  );
}
