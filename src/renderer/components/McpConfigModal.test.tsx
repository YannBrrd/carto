import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { McpConfigModal } from './McpConfigModal';

const view = {
  items: [
    { label: 'Claude Code : commande à lancer dans un terminal', text: 'claude mcp add carto -- carto --mcp' },
    { label: 'Jeton', text: 'the-token' },
  ],
  all: 'everything',
  notes: ['Le jeton donne le contrôle de Carto : ne le partagez pas.'],
};
const writeText = vi.fn();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  (window as unknown as { electronAPI: unknown }).electronAPI = { mcp: { config: vi.fn().mockResolvedValue(view) } };
});

afterEach(cleanup);

describe('McpConfigModal', () => {
  it('shows each element and copies the one chosen', async () => {
    render(<McpConfigModal onClose={() => {}} />);
    expect(await screen.findByText('claude mcp add carto -- carto --mcp')).toBeTruthy();
    expect(screen.getByText(view.notes[0])).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Copier : Jeton' });
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledWith('the-token');
    expect((await screen.findByText('Copié')) === button).toBe(true);
  });

  it('copies the whole configuration', async () => {
    render(<McpConfigModal onClose={() => {}} />);
    fireEvent.click(await screen.findByText('Tout copier'));
    expect(writeText).toHaveBeenCalledWith('everything');
  });

  it('says so when the copy fails or the configuration is refused', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(<McpConfigModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copier : Jeton' }));
    expect((await screen.findByRole('alert')).textContent).toContain('presse-papiers');
    cleanup();

    (window as unknown as { electronAPI: unknown }).electronAPI = { mcp: { config: vi.fn().mockResolvedValue(null) } };
    render(<McpConfigModal onClose={() => {}} />);
    expect(await screen.findByText('Configuration indisponible.')).toBeTruthy();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<McpConfigModal onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
