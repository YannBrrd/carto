import React, { useEffect, useState } from 'react';
import type { McpConfigView } from '../../main/mcp/clientConfig';

/**
 * Configuration of the AI clients (Fichier › Configuration MCP…): each element a client may
 * need (declaration, commands, address, token), with a button that copies it alone
 */
export const McpConfigModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [view, setView] = useState<McpConfigView | null>(null);
  const [error, setError] = useState('');
  // Label of the element copied last, shown on its button
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let current = true;
    window.electronAPI.mcp.config()
      .then(result => {
        if (!current) return;
        if (result) setView(result);
        else setError('Configuration indisponible.');
      })
      .catch(() => { if (current) setError('Configuration indisponible.'); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setError('');
    } catch {
      setError('La copie dans le presse-papiers a échoué.');
    }
  };
  const copyButton = (label: string, text: string, name: string) => (
    <button type="button" className="secondary" style={{ width: 'auto', marginTop: 0, flexShrink: 0 }}
      aria-label={`Copier : ${label}`} onClick={() => copy(label, text)}>
      {copied === label ? 'Copié' : name}
    </button>
  );

  return (
    <div className="modal-overlay">
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="mcp-config-title"
        style={{ width: '90vw', maxWidth: 720 }}>
        <h2 id="mcp-config-title">Configuration MCP</h2>
        <div className="modal-body">
          <p style={{ marginTop: 0 }}>Copiez l’élément que demande votre assistant IA.</p>
          {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
          {view?.items.map(item => (
            <div key={item.label} style={{ marginBottom: 16 }}>
              <h3>{item.label}</h3>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <pre style={{
                  flex: 1, minWidth: 0, margin: 0, padding: 8, background: '#f3f4f6', borderRadius: 6,
                  fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text',
                }}>{item.text}</pre>
                {copyButton(item.label, item.text, 'Copier')}
              </div>
            </div>
          ))}
          {view?.notes.map(note => <p key={note} style={{ fontSize: 13, color: '#555', margin: '4px 0' }}>{note}</p>)}
        </div>
        <div className="modal-footer">
          {view && copyButton('toute la configuration', view.all, 'Tout copier')}
          <button type="button" onClick={onClose} autoFocus>Fermer</button>
        </div>
      </div>
    </div>
  );
};
