import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ExportPreviewModal } from './ExportPreviewModal';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';

describe('ExportPreviewModal', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(cleanup);

  it('shows the SVG of the export itself, and releases it when closed', () => {
    const { unmount } = render(<ExportPreviewModal svg={SVG} onClose={() => {}} />);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.size).toBe(SVG.length);
    expect(blob.type).toContain('image/svg+xml');
    expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview');
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it('never shows a released image in strict mode, where React runs the effects twice', () => {
    let count = 0;
    URL.createObjectURL = vi.fn(() => `blob:preview-${++count}`);
    render(<React.StrictMode><ExportPreviewModal svg={SVG} onClose={() => {}} /></React.StrictMode>);
    const shown = screen.getByRole('img').getAttribute('src');
    expect(vi.mocked(URL.revokeObjectURL).mock.calls.map(call => call[0])).not.toContain(shown);
  });

  it('switches between the window size and the real size, by the button or a click on the image', () => {
    render(<ExportPreviewModal svg={SVG} onClose={() => {}} />);
    const image = screen.getByRole('img');
    expect(image.style.maxWidth).toBe('100%');
    fireEvent.click(screen.getByText('Taille réelle'));
    expect(image.style.maxWidth).toBe('');
    fireEvent.click(image);
    expect(image.style.maxWidth).toBe('100%');
    expect(screen.getByText('Taille réelle')).toBeTruthy();
  });

  it('closes with Escape and with its button', () => {
    const onClose = vi.fn();
    render(<ExportPreviewModal svg={SVG} onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByText('Fermer'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
