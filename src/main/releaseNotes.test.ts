import { describe, it, expect } from 'vitest';
import { releaseNotesText } from './releaseNotes';

describe('releaseNotesText', () => {
  it('turns the HTML of a GitHub release into lines of text', () => {
    const html = '<h2>Nouveautés</h2>\n<ul>\n<li><strong>Menu</strong> d&#39;application &amp; aide</li>\n<li>Échap annule</li>\n</ul><p>Voir &lt;aide&gt;</p>';
    expect(releaseNotesText(html)).toBe("Nouveautés\n• Menu d'application & aide\n• Échap annule\nVoir <aide>");
  });

  it('joins the notes of several versions', () => {
    expect(releaseNotesText([{ version: '2.3.0', note: '<p>B</p>' }, { version: '2.2.0', note: null }, { version: '2.1.0', note: 'A' }]))
      .toBe('B\nA');
  });

  it('gives nothing for missing notes', () => {
    expect(releaseNotesText(null)).toBe('');
    expect(releaseNotesText(undefined)).toBe('');
    expect(releaseNotesText('')).toBe('');
  });
});
