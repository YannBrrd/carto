import React, { useEffect, useRef, useState } from 'react';
import type { CommuneEntry } from '../../main/communeInfo';
import { PlaceResult, searchCommunes } from '../utils/nominatim';
import { suggestCommunes } from '../utils/communeSearch';
import { communeOf, CommuneTarget, downloadCommune, initLocalCommunes, removeCommune, maxAgeDays, setMaxAgeDays } from '../utils/localCommunes';

interface CommunesModalProps {
  onClose: () => void;
}

const dateOf = (entry: CommuneEntry): string => new Date(entry.dataDate ?? entry.savedAt).toLocaleDateString('fr-FR');
const sizeOf = (entry: CommuneEntry): string => `${(entry.bytes / 1e6).toFixed(1).replace('.', ',')} Mo`;
// A server late by more than a month answered: its data misses recent changes
const STALE_MS = 30 * 24 * 3600 * 1000;
const isStale = (entry: CommuneEntry): boolean =>
  entry.dataDate !== null && Date.parse(entry.savedAt) - Date.parse(entry.dataDate) > STALE_MS;

const icon = (...paths: string[]) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths.map(d => <path key={d} d={d} />)}
  </svg>
);
const REFRESH_ICON = icon('M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7');
const TRASH_ICON = icon('M4 7h16', 'M10 11v6M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3');

const SUGGEST_DELAY_MS = 250;

const messageOf = (error: unknown): string => error instanceof Error ? error.message : 'Opération impossible.';

/**
 * Communes kept on disk: search by name or postal code, download, date of the data,
 * refresh and removal. The map uses them by itself where they cover the view
 */
export const CommunesModal: React.FC<CommunesModalProps> = ({ onClose }) => {
  const [entries, setEntries] = useState<CommuneEntry[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  // A search or a removal in progress
  const [busy, setBusy] = useState<string | null>(null);
  // Communes being downloaded or waiting for their turn: downloads run one after the other
  const [pending, setPending] = useState<CommuneTarget[]>([]);
  const isPending = (id: string | undefined) => pending.some(target => target.id === id);
  const [error, setError] = useState<string | null>(null);
  // Commune whose removal waits for a yes, asked in its row: after window.confirm, Electron on
  // Windows no longer lets the text fields take the keyboard until the window loses the focus
  const [confirming, setConfirming] = useState<string | null>(null);
  // Days after which the application warns at startup, as typed: only a whole number is saved
  const [maxAge, setMaxAge] = useState('');

  useEffect(() => {
    initLocalCommunes().then(setEntries, caught => setError(messageOf(caught)));
    maxAgeDays().then(days => setMaxAge(String(days)), () => {});
  }, []);

  const changeMaxAge = (text: string) => {
    setMaxAge(text);
    if (/^\d{1,4}$/.test(text)) setMaxAgeDays(Number(text)).catch(caught => setError(messageOf(caught)));
  };

  const run = async (label: string, operation: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await operation();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  // Suggestions while typing, after a pause; an answer that comes after a newer text or a search is dropped.
  // A failure shows nothing: the search button still works
  const typing = useRef({ timer: 0, turn: 0 });
  useEffect(() => () => window.clearTimeout(typing.current.timer), []);
  const changeQuery = (text: string) => {
    setQuery(text);
    window.clearTimeout(typing.current.timer);
    const turn = ++typing.current.turn;
    typing.current.timer = window.setTimeout(() => {
      suggestCommunes(text).then(found => {
        if (turn === typing.current.turn) setResults(found.length > 0 ? found : null);
      }, () => {});
    }, SUGGEST_DELAY_MS);
  };

  const search = (event: React.FormEvent) => {
    event.preventDefault();
    window.clearTimeout(typing.current.timer);
    typing.current.turn++;
    const text = query.trim();
    if (!text) return;
    void run('Recherche…', async () => {
      setResults(await searchCommunes(text));
    });
  };

  const download = (target: CommuneTarget) => {
    if (isPending(target.id)) return;
    setPending(waiting => [...waiting, target]);
    setError(null);
    downloadCommune(target)
      .then(setEntries, caught => setError(`${target.name} : ${messageOf(caught)}`))
      .finally(() => setPending(waiting => waiting.filter(other => other.id !== target.id)));
  };

  const downloadPlace = (place: PlaceResult) => {
    let target: CommuneTarget;
    try {
      target = communeOf(place);
    } catch (caught) {
      setError(messageOf(caught));
      return;
    }
    download(target);
  };

  // Row of the list the arrow keys are on (-1: none, Enter then searches)
  const [selected, setSelected] = useState(-1);
  useEffect(() => setSelected(-1), [results]);
  const pick = (place: PlaceResult) => {
    setResults(null);
    setQuery('');
    downloadPlace(place);
  };
  const onFieldKey = (event: React.KeyboardEvent) => {
    if (!results || results.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setSelected(current => (current + step + results.length + (current < 0 && step < 0 ? 1 : 0)) % results.length);
    } else if (event.key === 'Enter' && selected >= 0) {
      event.preventDefault();
      pick(results[selected]);
    } else if (event.key === 'Escape') {
      setResults(null);
    }
  };

  const remove = (entry: CommuneEntry) => {
    setConfirming(null);
    void run('Suppression…', async () => { setEntries(await removeCommune(entry.id)); });
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="communes-title" style={{ maxWidth: '640px' }}>
        <h2 id="communes-title">Communes hors-ligne</h2>
        <div className="modal-body" style={{ minHeight: '360px' }}>
          <p style={{ marginTop: 0, fontSize: '13px' }}>
            Les données d’une commune téléchargée restent sur cet ordinateur : la carte et l’export s’en servent
            sans attendre les serveurs, là où elles couvrent la vue.
          </p>
          {/* One field, its results in a list over the window (as the address search): nothing moves */}
          <form onSubmit={search} style={{ display: 'flex', gap: '8px', alignItems: 'stretch' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <input
                type="text" className="search-input" value={query} onChange={event => changeQuery(event.target.value)}
                onKeyDown={onFieldKey} onBlur={() => setResults(null)} autoFocus
                role="combobox" aria-expanded={results !== null} aria-controls="communes-found" aria-autocomplete="list"
                placeholder="Commune ou code postal" aria-label="Commune ou code postal à chercher"
                style={{ padding: '10px 12px' }}
              />
              {results && (
                <ul id="communes-found" className="suggestions-list" role="listbox" aria-label="Lieux trouvés" style={{ maxHeight: '230px' }}>
                  {results.length === 0 && <li className="suggestion-item" style={{ cursor: 'default', color: '#777' }}>Aucun lieu trouvé.</li>}
                  {results.map((place, index) => {
                    const [name, ...rest] = place.displayName.split(',');
                    const known = entries.some(entry => entry.id === place.osmRef);
                    return (
                      // The mouse press must not take the focus from the field: its blur closes the list before the click
                      <li key={place.id} role="option" aria-selected={index === selected} aria-label={place.displayName}
                        className={`suggestion-item ${index === selected ? 'selected' : ''}`}
                        style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}
                        onMouseDown={event => event.preventDefault()} onMouseEnter={() => setSelected(index)} onClick={() => pick(place)}>
                        <strong style={{ fontWeight: 600 }}>{name}</strong>
                        <span style={{ flex: 1, color: '#777', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rest.join(',').trim()}</span>
                        <span style={{ color: known || isPending(place.osmRef) ? '#777' : '#0066cc', whiteSpace: 'nowrap' }}>
                          {isPending(place.osmRef) ? 'En cours…' : known ? 'Actualiser' : 'Télécharger'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <button type="submit" disabled={busy !== null || !query.trim()} style={{ width: 'auto' }}>Chercher</button>
          </form>

          <div style={{ minHeight: '34px' }}>
          {(busy || pending.length > 0) && (
            <p role="status" style={{ fontSize: '13px', margin: '8px 0 0' }}>
              {busy ?? `Téléchargement de ${pending[0].name}… (quelques minutes si les serveurs sont occupés)${pending.length > 1 ? `, puis ${pending.length - 1} en attente` : ''}`}
            </p>
          )}
          {error && <p role="alert" style={{ fontSize: '13px', color: '#b00020' }}>{error}</p>}
          </div>

          <h3>Communes téléchargées</h3>
          {entries.length === 0
            ? <p style={{ fontSize: '13px' }}>Aucune pour l’instant.</p>
            : <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left' }}>
                  <th scope="col">Commune</th><th scope="col">Données du</th><th scope="col">Taille</th><th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {entries.map(entry => (
                  <tr key={entry.id} style={{ borderTop: '1px solid #eee' }}>
                    <td>{entry.name}</td>
                    <td>
                      {dateOf(entry)}
                      {isStale(entry) && <span title="Aucun serveur à jour n'a répondu : actualisez plus tard" style={{ color: '#b45309' }}> (serveur en retard)</span>}
                    </td>
                    <td>{sizeOf(entry)}</td>
                    {confirming === entry.id ? (
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      Supprimer ?{' '}
                      <button type="button" autoFocus aria-label={`Confirmer la suppression de ${entry.name}`} style={{ width: 'auto', padding: '4px 10px', background: '#b00020' }}
                        onClick={() => remove(entry)}>Oui</button>{' '}
                      <button type="button" className="secondary" aria-label={`Garder ${entry.name}`} style={{ width: 'auto', padding: '4px 10px', marginTop: 0 }}
                        onClick={() => setConfirming(null)}>Non</button>
                    </td>
                    ) : (
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" className="icon-button" disabled={isPending(entry.id)} aria-label={`Actualiser ${entry.name}`} title="Actualiser"
                        onClick={() => download(entry)}>{REFRESH_ICON}</button>
                      <button type="button" className="icon-button danger" disabled={busy !== null || isPending(entry.id)} aria-label={`Supprimer ${entry.name}`} title="Supprimer"
                        onClick={() => setConfirming(entry.id)}>{TRASH_ICON}</button>
                    </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>}
        </div>
        <div className="modal-footer" style={{ alignItems: 'center' }}>
          <label style={{ marginRight: 'auto', fontSize: '13px' }}>
            Avertir au lancement après{' '}
            <input type="number" min={0} max={9999} value={maxAge} onChange={event => changeMaxAge(event.target.value)}
              aria-label="Nombre de jours avant l'avertissement au lancement (0 : jamais)"
              style={{ width: '64px', padding: '6px 8px', border: '2px solid #ddd', borderRadius: '6px' }} />
            {' '}jours (0 : jamais)
          </label>
          <button type="button" onClick={onClose}>Fermer</button>
        </div>
      </div>
    </div>
  );
};
