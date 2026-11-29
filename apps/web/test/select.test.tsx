import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Disclosure } from '../src/components/Disclosure.tsx';
import { Select } from '../src/components/Select.tsx';

const OPTIONS = [
  { value: 'easy', label: 'Leicht' },
  { value: 'normal', label: 'Normal' },
  { value: 'hard', label: 'Schwer' },
];

function Harness({ onChange = () => {}, searchable = false }: { onChange?: (v: string) => void; searchable?: boolean }) {
  const [v, setV] = useState('easy');
  return (
    <>
      <Select ariaLabel="Schwierigkeit" value={v} options={OPTIONS} searchable={searchable} onChange={(x) => { setV(x); onChange(x); }} />
      <button type="button">draußen</button>
    </>
  );
}

describe('Select', () => {
  it('zeigt den Wert und öffnet eine Liste im eigenen Stil', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Schwierigkeit' });
    expect(trigger).toHaveTextContent('Leicht');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('option', { name: 'Leicht' })).toHaveAttribute('aria-selected', 'true');
  });

  it('wählt per Klick und schließt die Liste', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Schwierigkeit' }));
    await user.click(screen.getByRole('option', { name: 'Schwer' }));
    expect(onChange).toHaveBeenCalledWith('hard');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schwierigkeit' })).toHaveTextContent('Schwer');
  });

  it('geht mit Pfeiltasten, Enter und Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    screen.getByRole('button', { name: 'Schwierigkeit' }).focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('normal');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schwierigkeit' })).toHaveFocus();
  });

  it('schließt beim Klick daneben', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Schwierigkeit' }));
    await user.click(screen.getByRole('button', { name: 'draußen' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('filtert mit dem Suchfeld', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness searchable onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Schwierigkeit' }));
    await user.type(screen.getByRole('searchbox', { name: 'Liste durchsuchen' }), 'sch');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('hard');
  });
});

describe('Disclosure', () => {
  it('klappt auf und zu', async () => {
    const user = userEvent.setup();
    render(<Disclosure summary="Mehr erfahren"><p>Inhalt</p></Disclosure>);
    const toggle = screen.getByRole('button', { name: 'Mehr erfahren' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region')).toHaveTextContent('Inhalt');
  });
});
