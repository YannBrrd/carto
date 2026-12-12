/**
 * Release notes given by electron-updater (the HTML of the GitHub release, or one note per
 * version) as plain text: the renderer shows them as text, never as HTML
 */
export function releaseNotesText(notes: unknown): string {
  const html = Array.isArray(notes)
    ? notes.map(entry => (typeof entry?.note === 'string' ? entry.note : '')).join('\n')
    : typeof notes === 'string' ? notes : '';
  return html
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<br\s*\/?>|<\/(p|li|h[1-6]|ul|ol|div)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .split('\n').map(line => line.trim()).filter(Boolean).join('\n');
}
