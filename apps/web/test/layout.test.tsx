import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { describe, expect, it } from 'vitest';
import { Navigation } from '../src/layout/Navigation.tsx';

describe('Navigation', () => {
  it('zeigt alle Bereiche und markiert den aktiven', () => {
    render(
      <MemoryRouter initialEntries={['/apps']}>
        <Navigation />
      </MemoryRouter>,
    );
    const nav = screen.getByRole('navigation', { name: 'Hauptnavigation' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Übersicht', 'Aktivität', 'Dienste', 'Apps', 'Minecraft', 'Dateien', 'Zuno', 'Einstellungen']);
    expect(within(nav).getByRole('link', { name: 'Apps' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Übersicht' })).not.toHaveAttribute('aria-current');
  });

  it('lässt „Übersicht“ in der Detailansicht markiert', () => {
    render(
      <MemoryRouter initialEntries={['/details/cpu']}>
        <Navigation />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Übersicht' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('Tab-Leiste am Handy: „Mehr“', () => {
  let navigate: NavigateFunction;
  function Probe() {
    navigate = useNavigate();
    return <output>{useLocation().pathname}</output>;
  }
  const renderAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={['/', path]}>
        <Navigation />
        <Probe />
      </MemoryRouter>,
    );
  const more = () => screen.getByRole('button', { name: 'Mehr' });

  it('zeigt höchstens vier Bereiche plus „Mehr“, der Rest steht im Menü', async () => {
    renderAt('/');
    // Was am Handy in der Leiste steht, entscheidet die Klasse (jsdom kennt keine Media-Queries).
    const slots = [...screen.getByRole('navigation').querySelectorAll('li:not(.nav-extra)')].map((li) => li.textContent);
    expect(slots).toEqual(['Übersicht', 'Dienste', 'Minecraft', 'Dateien', 'Mehr']);
    expect(more()).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more());
    expect(more()).toHaveAttribute('aria-expanded', 'true');
    const sheet = screen.getByRole('dialog', { name: 'Mehr' });
    expect(within(sheet).getAllByRole('link').map((l) => l.textContent)).toEqual(['Aktivität', 'Apps', 'Zuno', 'Einstellungen']);
    // Außerhalb der Leiste: deren Unschärfe würde das Menü sonst in der Leiste festhalten.
    expect(screen.getByRole('navigation')).not.toContainElement(sheet);
  });

  it.each([['/apps', true], ['/settings/general', true], ['/aktivitaet', true], ['/', false], ['/minecraft', false]])('%s: „Mehr“ markiert = %s', async (path, marked) => {
    renderAt(path);
    if (marked) expect(more()).toHaveAttribute('aria-current', 'true');
    else expect(more()).not.toHaveAttribute('aria-current');
    await userEvent.click(more());
    expect(screen.getByRole('dialog').querySelectorAll('[aria-current="page"]')).toHaveLength(marked ? 1 : 0);
  });

  it('wechselt den Bereich und schließt das Menü', async () => {
    renderAt('/minecraft');
    await userEvent.click(more());
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('link', { name: 'Apps' }));
    expect(screen.getByRole('status')).toHaveTextContent('/apps');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('schließt auch beim Tippen auf den offenen Bereich und beim Zurückgehen', async () => {
    renderAt('/apps');
    await userEvent.click(more());
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('link', { name: 'Apps' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(more());
    act(() => void navigate('/'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('geht mit der Tastatur: Enter öffnet, Esc schließt, der Fokus kehrt zurück', async () => {
    renderAt('/');
    more().focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(more()).toHaveFocus();
  });
});
